/**
 * Reconciling local storage with the account, in one pass.
 *
 * ## This file is deliberately small, because the hard part was already written
 *
 * `backup.ts` merges a snapshot into storage by matching ids and letting the
 * newer `updatedAt` win, and its own comment says that rule is "the same rule
 * sync will use". It was not aspirational: `importBackup` **is** the pull half
 * of sync, and `exportSnapshot` is the push half. So this module wires two
 * tested functions together rather than introducing a second, subtly different
 * reconciliation.
 *
 * Reusing it buys one thing that matters more than the saved lines: **every
 * fill-up arriving from the network passes the `makeFuelEntryDraft` gate**,
 * because `importBackup` validates each row it writes. Remote data is untrusted
 * input in exactly the way an imported file is — it may have been written by an
 * older build, corrupted in transit, or edited by hand in a console — and a row
 * claiming `NaN` gallons is rejected and counted rather than quietly poisoning
 * every statistic derived from it.
 *
 * ## Pull before push
 *
 * Pulling first means the local store ends up at least as new as the remote for
 * every row, so the subsequent push can only move rows forward. Pushing first
 * would upload a stale row over a newer remote one whenever two devices had
 * both changed, and last-write-wins would then settle on the wrong winner — the
 * one that happened to sync second, not the one edited later.
 *
 * @trap #42 — A refused sync is not an unreachable one. `refused` (the rules
 * refused the pull; it never fixes itself) closes the app, so never widen it to
 * ordinary failures; `rejected` (an upload refused after the pull worked)
 * refuses the data, not the person (#50); `unreachable` means try later.
 * Detected structurally (`cause.code`), because `instanceof FirestoreError`
 * would pull the SDK in here (#40).
 *
 * @trap #91 — A failure carries a `problem` code and the cause's `detail`,
 * never a sentence: the words are in `ui/syncMessages.ts`, and a refusal never
 * shows the SDK's detail. Nothing in `src/data` touches the DOM or a canvas;
 * `importCycles.test.ts` refuses a browser API here.
 */

import type { ImportSummary } from './backup';
import type { Snapshot } from './records';
import { SCHEMA_VERSION } from './records';
import { validateSnapshot } from './recordValidation';
import type { Collection, PullCursor, PushSummary, RawSnapshot, RemoteStore } from './remote';
import { sendableRows } from './remote';
import type { SyncTarget } from './replica';
import { LocalView } from './localView';
import {
  SYNC_CURSOR_VERSION,
  collectionOf,
  type KnownUpdate,
  usableCursor,
  type SyncCursor,
  type SyncStateStore,
} from './syncState';

export interface SyncOutcome {
  readonly pulled: ImportSummary;
  readonly pushed: PushSummary;
  /** Rows the remote held in a newer schema than this build understands. */
  readonly skippedNewerSchema: number;
  /**
   * Documents in the account that were not the shape they claimed, and were
   * refused before anything downstream could treat them as records.
   */
  readonly invalid: readonly string[];
  /**
   * Rows dated so far in the future that this device will not raise its clock
   * to match them — so they keep winning every merge, and edits made here to
   * those rows will not stick. Surfaced because losing to a row we cannot
   * outbid is bad, and losing to it silently is worse.
   */
  readonly unbeatable: number;
  /**
   * Ids of local rows the account cannot address, so they were left out of the
   * push rather than taking it down with them (#26).
   *
   * Reported because the consequence is specific and was otherwise invisible:
   * those rows stay on this device only, and the failure used to present as
   * the ordinary "not uploaded yet" — forever, for every row, not just the
   * broken one.
   */
  readonly unsendable: readonly string[];
  /** The remote read everything because the index an incremental read needs is missing (#89). */
  readonly indexMissing: boolean;
  /**
   * Local rows whose text was longer than the account accepts, shortened
   * before this push (#50). Saved before text was bounded at every door; each
   * one used to fail the whole upload batch on every sync.
   */
  readonly repaired: number;
  readonly at: number;
}

/**
 * Why a sync failed, which decides what the reader should do about it.
 *
 * - `unreachable` — offline, a flaky network, the service down. The ordinary
 *   condition of an offline-first app; it fixes itself and there is nothing to
 *   do.
 * - `refused` — the security rules said no. It will **never** fix itself, and
 *   since the allowlist in #27 it is routine rather than a bug: it is what a
 *   signed-in account that is not on the list sees.
 *
 * - `rejected` — the rules refused an *upload*, after the pull worked (#50).
 *   A pull succeeding proves the account is allowed, so this is about the
 *   data, not the person, and the app stays open. Before this it was reported
 *   as `refused`: one over-long field put an allowed owner on the no-access
 *   screen, which hides the very row they would need to fix.
 *
 * Reporting both as "could not reach your account" named the wrong one and
 * sent the one person who could act on it to check their wifi (#40).
 */
export type SyncFailureKind = 'unreachable' | 'refused' | 'rejected';

export type SyncResult =
  | { readonly ok: true; readonly outcome: SyncOutcome }
  | {
      readonly ok: false;
      readonly kind: SyncFailureKind;
      /** What went wrong, as a code: the words are the screens' (`ui/syncMessages.ts`, #91). */
      readonly problem: SyncProblem;
      /** The cause's own message, where there was one. Never shown for a refusal. */
      readonly detail?: string;
    };

/**
 * What went wrong with a sync (#91). `kind` says whether to retry; this says
 * which step failed, so the screens can say it in their own words.
 */
export type SyncProblem =
  | 'refused'
  | 'rejected'
  | 'pull-failed'
  | 'push-failed'
  | 'ledger-unreadable'
  /** The erasure marker could not be settled (#185): unreadable here, or not a marker. */
  | 'erasure-unsettled';

/**
 * Drops rows this build cannot read.
 *
 * A row whose `schemaVersion` exceeds what we know about was written by a newer
 * version of the app, possibly with fields this one would discard. Skipping it
 * leaves it intact in the account for the newer build to keep using; reading it
 * optimistically and pushing it back is how a downgrade silently strips data.
 */
export function partitionBySchema<T extends { readonly schemaVersion: number }>(
  rows: readonly T[],
): { readonly readable: T[]; readonly tooNew: T[] } {
  const readable: T[] = [];
  const tooNew: T[] = [];
  for (const row of rows) {
    if (row.schemaVersion > SCHEMA_VERSION) tooNew.push(row);
    else readable.push(row);
  }
  return { readable, tooNew };
}

/**
 * Carries a local receipt photo onto an incoming row that has none.
 *
 * This closes a narrow but real way to lose a photo. A receipt too large for
 * one document is pushed with its bytes omitted, so the account holds that row
 * *without* the image. If a second device then edits the fill-up, its row
 * becomes newer and syncs back — and a plain merge would overwrite the original
 * device's copy with the photoless version, destroying the only remaining copy
 * of the image.
 *
 * The rule: an incoming row never *removes* a receipt, it only adds one —
 * **except for a tombstone**, which is the one case where losing the photo is
 * the entire intention. A tombstone now carries no receipt by design
 * (`tombstone.ts`, #25), and the local copy of that row still has one until it
 * is scrubbed, so without this exception a deletion arriving from another
 * device would put the photograph straight back onto the row that was deleted
 * to be rid of it.
 *
 * It lives in sync rather than in `importBackup` because the file-import path
 * has its own tested behaviour, and widening that behaviour to serve this case
 * would change what a restore does.
 */
export function preserveLocalReceipts<
  T extends { readonly id: string; readonly deletedAt: number | null; readonly receiptImageData: Uint8Array | null },
>(incoming: readonly T[], local: readonly T[]): T[] {
  const localById = new Map(local.map((row) => [row.id, row]));
  return incoming.map((row) => {
    if (row.deletedAt !== null) return row;
    if (row.receiptImageData !== null) return row;
    const existing = localById.get(row.id);
    if (existing === undefined || existing.receiptImageData === null) return row;
    return { ...row, receiptImageData: existing.receiptImageData };
  });
}

/**
 * Whether the account refused us, as opposed to being out of reach.
 *
 * Checked **structurally** rather than with `instanceof FirestoreError`:
 * importing that would pull the Firebase SDK into this file and break
 * invariant 6, which is what keeps the suite runnable with no SDK and no
 * emulator. The cost is that a future remote has to use the same code; the
 * benefit is that every test of this behaviour runs offline.
 *
 * `unauthenticated` is deliberately *not* treated as a refusal. The SDK
 * refreshes tokens on its own, and a session that is genuinely gone arrives
 * through `onAuthStateChanged`, which puts the app on the sign-in screen — so
 * it is not a thing a sync message has to explain.
 */
export function isRefusal(cause: unknown): boolean {
  if (typeof cause !== 'object' || cause === null) return false;
  return (cause as { code?: unknown }).code === 'permission-denied';
}

export function failure(cause: unknown, problem: 'pull-failed' | 'push-failed'): SyncResult {
  if (isRefusal(cause)) return { ok: false, kind: 'refused', problem: 'refused' };
  const detail = cause instanceof Error && cause.message !== '' ? cause.message : undefined;
  return { ok: false, kind: 'unreachable', problem, ...(detail === undefined ? {} : { detail }) };
}

/**
 * Which local rows belong to the remote being synced (#66). An account's own
 * sync must not push a car that was shared *with* it — that would copy the
 * owner's car into the member's own account — and a shared car's sync must
 * push only that car's fill-ups. `true` means "this remote's row". Without a
 * scope, every row is, as before sharing existed.
 */
export type RowScope = (collection: Collection, row: { readonly id: string; readonly vehicleId?: string }) => boolean;

export interface SyncOptions {
  readonly scope?: RowScope;
  /**
   * This device's rows, read once and shared by every remote of one `syncAll`
   * (#87). Omitted, `syncOnce` makes its own — still one read per table.
   */
  readonly local?: LocalView;
  /**
   * Whether to repair over-long text first (#50). `syncAll` repairs once, in
   * the account's own sync, over every row; the shared cars' syncs then skip it.
   */
  readonly repair?: boolean;
}

/**
 * One full reconciliation: pull, merge, then push what is newer locally.
 *
 * Never throws. A failure to reach the account is an ordinary condition for an
 * offline-first app, and the caller's job is to show "not synced yet", not to
 * crash the screen someone is typing into. A failed **pull** leaves local
 * storage untouched; a failed **push** leaves the pulled merge in place, which
 * is correct — the data arrived, only the upload did not.
 */
export async function syncOnce(
  store: SyncTarget,
  remote: RemoteStore,
  /**
   * Where this remote's sync left off. Required (#91): defaulted, a caller
   * that forgot it got a fresh one — and a full read — on every sync.
   */
  state: SyncStateStore,
  options: SyncOptions = {},
): Promise<SyncResult> {
  // The store's own clock, never a second one (#91). Merges are last-write-
  // wins, and only a clock that has observed the account's stamps issues
  // local ones that beat them.
  const replica = store.replica;
  const clock = replica.clock;
  const inScope: RowScope = options.scope ?? ((): boolean => true);
  // Read the first time it is needed — after the pull, so a sync that cannot
  // reach the account reads nothing — and only by id after that (#87).
  const local = options.local ?? new LocalView(store.replica);
  // Where the last sync left off (#52). No usable cursor — a first sync, a
  // different build, a damaged record, or a week since the last full read —
  // means reading everything, which is what every sync did before.
  let saved: SyncCursor | null = null;
  try {
    saved = await state.load();
  } catch {
    saved = null;
  }
  // Wall time, not the merge clock: that one jumps ahead after observing a
  // fast device's rows, so a full read stamped with it would look like it
  // happened in the future to the fresh clock after a reload, and every reload
  // would fall back to a full read. Mutation testing caught exactly that.
  let cursor = usableCursor(saved, clock.wall()) ? saved : null;
  // What the account holds, as far as earlier syncs learned (#91: kept beside
  // the cursor now). Unreadable, the cursor is not trusted either: a sync that
  // knew nothing would re-send everything and, worse, rebuild the clock's
  // floor from nothing. A full read rebuilds both.
  let stored: Record<string, number> = {};
  if (cursor !== null) {
    try {
      stored = await state.loadKnown();
    } catch {
      cursor = null;
    }
  }

  let raw: RawSnapshot;
  try {
    raw = await remote.pull(cursor === null ? null : cursor.highWater);
  } catch (cause) {
    return failure(cause, 'pull-failed');
  }

  // **Shape first, before anything else looks at it.** The account's contents
  // are untrusted input in exactly the way an imported file is, and the one
  // guarantee that mattered — that a fill-up's numbers are finite and positive
  // — only covered numbers. A document with a string `date` or an object
  // `vehicleId` used to flow straight into the statistics layer.
  const { snapshot: remoteSnapshot, rejected: invalid } = validateSnapshot(raw);

  // **Observed before anything is written.** Merges are last-write-wins on
  // `updatedAt`, so a device whose clock is ahead would otherwise beat every
  // edit made here — silently, because losing a merge is not an error. Raising
  // this device's floor above everything it has seen makes the next local write
  // strictly newer, which is what turns "last write" back into "last edit".
  // What the account holds, as far as this device knows: the versions from
  // earlier syncs, overlaid with what this pull just returned. After a full
  // read it is exactly the account's contents, which is what every sync used
  // to compare against.
  // A collection read in full replaces what was known about it, so a document
  // that has disappeared from the account stops being "known" and is sent again.
  const readInFull = ALL_COLLECTIONS.filter(
    (name) => cursor === null || cursor.highWater[name] === null || cursor.highWater[name] === undefined,
  );
  const known: Record<string, number> = {};
  for (const [key, at] of Object.entries(stored)) {
    if (!readInFull.includes(collectionOf(key))) known[key] = at;
  }
  // What this pull taught: the only versions this sync writes (#91).
  const learned: Record<string, number> = {};
  for (const [name, rows] of [
    ['vehicles', remoteSnapshot.vehicles],
    ['fillUps', remoteSnapshot.fillUps],
    ['pendingFillUps', remoteSnapshot.pendingFillUps],
    ['services', remoteSnapshot.services],
  ] as const) {
    for (const row of rows) {
      known[keyOf(name, row.id)] = row.updatedAt;
      learned[keyOf(name, row.id)] = row.updatedAt;
    }
  }

  // Observed from **everything known**, not only from what was just pulled.
  // An incremental pull returns only changes, and the clock's floor is not
  // kept across reloads: without the known versions a reloaded device would
  // forget a fast device's timestamps, and its next edit would lose to them.
  clock.clearRefusals();
  for (const at of Object.values(known)) clock.observe(at);
  const unbeatable = clock.refusedCount;

  const vehicles = partitionBySchema(remoteSnapshot.vehicles);
  const fillUps = partitionBySchema(remoteSnapshot.fillUps);
  const pending = partitionBySchema(remoteSnapshot.pendingFillUps);
  const services = partitionBySchema(remoteSnapshot.services);
  const skippedNewerSchema =
    vehicles.tooNew.length + fillUps.tooNew.length + pending.tooNew.length + services.tooNew.length;

  const localBefore = await local.snapshot();
  // Ties: this device and the account hold different versions of a row with
  // the same `updatedAt` — two devices wrote it in the same millisecond. Both
  // sides pick the same winner (`tieWinner`). Where the account's wins, the
  // merge takes it; where this device's wins, it is re-stamped below so it is
  // sent and every other device takes it. Without this, each kept its own
  // version and neither ever sent it.
  const localWins = tiesWonLocally(
    {
      vehicles: vehicles.readable,
      fillUps: fillUps.readable,
      pendingFillUps: pending.readable,
      services: services.readable,
    },
    localBefore,
  );
  const pulled = await replica.merge(
    {
      vehicles: vehicles.readable,
      fillUps: preserveLocalReceipts(fillUps.readable, localBefore.fillUps),
      pendingFillUps: pending.readable,
      // A service's receipt is kept the same way as a fill-up's (#6).
      services: preserveLocalReceipts(services.readable, localBefore.services),
    },
    (incoming, existing) => tieWinner(incoming, existing) === 'first',
  );
  // What the merge may have written, re-read by id.
  await local.refresh(
    'vehicles',
    vehicles.readable.map((row) => row.id),
  );
  await local.refresh(
    'fillUps',
    fillUps.readable.map((row) => row.id),
  );
  await local.refresh(
    'pendingFillUps',
    pending.readable.map((row) => row.id),
  );
  await local.refresh(
    'services',
    services.readable.map((row) => row.id),
  );
  for (const [collection, ids] of Object.entries(localWins) as [Collection, string[]][]) {
    if (ids.length === 0) continue;
    await replica.restamp(collection, ids);
    await local.refresh(collection, ids);
  }

  // Rows an older build stored with text longer than the account accepts are
  // shortened before the push is built, or each one fails the whole batch on
  // every sync (#50). After the clock has observed the account, so the repair
  // is stamped newer than anything there.
  let repaired = 0;
  if (options.repair !== false) {
    const rewritten = await replica.repairOversizedTextIn(await local.snapshot());
    for (const [collection, ids] of Object.entries(rewritten) as [Collection, string[]][]) {
      repaired += ids.length;
      await local.refresh(collection, ids);
    }
  }

  // The pull is in: remember how far it got, even if the push below fails.
  // Only versions the account confirmed are recorded, so an unsent change
  // stays newer than what is known and is retried next time.
  const highWater = advance(cursor, raw.highWater);
  const fullPulledAt = cursor === null ? clock.wall() : cursor.fullPulledAt;
  await persist(state, { highWater, known: { replace: readInFull, set: learned }, fullPulledAt });

  const localAfter = await local.snapshot();
  // Anything with an id the account cannot address is held back here, by name,
  // rather than being handed to a batch it would abort.
  const unsendable: string[] = [];
  // Only this remote's rows (#66): see `RowScope`.
  const outgoing: Snapshot = {
    vehicles: sendableRows(
      newerThanKnown('vehicles', localAfter.vehicles, known).filter((row) => inScope('vehicles', row)),
      unsendable,
    ),
    fillUps: sendableRows(
      newerThanKnown('fillUps', localAfter.fillUps, known).filter((row) => inScope('fillUps', row)),
      unsendable,
    ),
    pendingFillUps: sendableRows(
      newerThanKnown('pendingFillUps', localAfter.pendingFillUps, known).filter((row) =>
        inScope('pendingFillUps', row),
      ),
      unsendable,
    ),
    services: sendableRows(
      newerThanKnown('services', localAfter.services, known).filter((row) => inScope('services', row)),
      unsendable,
    ),
  };

  let pushed: PushSummary;
  try {
    pushed = await remote.push(outgoing);
  } catch (cause) {
    // The pull worked, so a refusal here is about the data, not the account.
    if (isRefusal(cause)) return { ok: false, kind: 'rejected', problem: 'rejected' };
    return failure(cause, 'push-failed');
  }

  // Nothing is recorded about what was just sent: the server stamped it, so
  // the next pull returns it, and that is when its version becomes known. A
  // push that half-failed (one batch of several) is therefore never mistaken
  // for one that landed.

  return {
    ok: true,
    outcome: {
      pulled,
      pushed,
      skippedNewerSchema,
      invalid,
      unbeatable,
      unsendable,
      repaired,
      indexMissing: raw.indexMissing === true,
      at: clock.now(),
    },
  };
}

function keyOf(collection: Collection, id: string): string {
  return `${collection}/${id}`;
}

/** Local rows newer than the version the account is known to hold. */
export function newerThanKnown<T extends { readonly id: string; readonly updatedAt: number }>(
  collection: Collection,
  rows: readonly T[],
  known: Readonly<Record<string, number>>,
): T[] {
  return rows.filter((row) => {
    const held = known[keyOf(collection, row.id)];
    return held === undefined || row.updatedAt > held;
  });
}

/**
 * The cursor after a pull: each collection moves to the newest stamp just
 * read, and never backwards. After a full read, a collection whose documents
 * carried no stamp at all goes to 0 — "everything unstamped has been seen" —
 * because every write since the rules change is stamped, so anything newer
 * will be.
 */
function advance(previous: SyncCursor | null, read: PullCursor | undefined): PullCursor {
  const next = (name: Collection): number | null => {
    const before = previous?.highWater[name] ?? null;
    const seen = read?.[name] ?? null;
    // A remote that does not stamp at all keeps every read a full one.
    if (read === undefined) return null;
    if (seen === null) return before ?? 0;
    return before === null ? seen : Math.max(before, seen);
  };
  return {
    vehicles: next('vehicles'),
    fillUps: next('fillUps'),
    pendingFillUps: next('pendingFillUps'),
    services: next('services'),
  };
}

/**
 * Saves what this sync learned, then the cursor. A failure to save costs a
 * re-read next time, never data, so it is not allowed to fail the sync — and
 * the cursor is saved only once the versions are (#91): a cursor moved past
 * versions it never kept would leave the next sync knowing less than it read.
 */
async function persist(
  state: SyncStateStore,
  parts: { highWater: PullCursor; known: KnownUpdate; fullPulledAt: number },
): Promise<void> {
  try {
    await state.saveKnown(parts.known);
    await state.save({
      version: SYNC_CURSOR_VERSION,
      schemaVersion: SCHEMA_VERSION,
      highWater: parts.highWater,
      fullPulledAt: parts.fullPulledAt,
    });
  } catch {
    // Storage refused; the next sync starts from the cursor it had.
  }
}

const ALL_COLLECTIONS: readonly Collection[] = ['vehicles', 'fillUps', 'pendingFillUps', 'services'];

/**
 * Which of two versions of a row, stamped with the same `updatedAt`, wins.
 * The answer depends only on the two rows — never on which one is local — so
 * every device that meets the same tie settles it the same way.
 *
 * - **A deletion beats an edit.** Somebody deleted it on purpose; an edit made
 *   in the same millisecond was made without knowing that.
 * - Otherwise the row whose canonical text (sorted keys, receipt bytes left
 *   out) sorts later. Arbitrary, but the same everywhere, which is all a tie
 *   needs.
 * - `'same'` when they do not really differ: two deletions, or rows equal
 *   apart from a receipt photo, which sync omits when it is too large and is
 *   therefore not an edit.
 *
 * @trap #66 — Don't "simplify" the tie-break away — a strict `>` left two
 * devices each keeping its own version for ever — and keep it a function of the
 * two rows only, never of which is local, or devices disagree.
 */
export function tieWinner(
  first: { readonly deletedAt: number | null },
  second: { readonly deletedAt: number | null },
): 'first' | 'second' | 'same' {
  const firstDeleted = first.deletedAt !== null;
  const secondDeleted = second.deletedAt !== null;
  if (firstDeleted && secondDeleted) return 'same';
  if (firstDeleted !== secondDeleted) return firstDeleted ? 'first' : 'second';
  const a = canonical(first);
  const b = canonical(second);
  if (a === b) return 'same';
  return a > b ? 'first' : 'second';
}

function canonical(row: object): string {
  return JSON.stringify(
    Object.entries(row)
      .filter(([key]) => key !== 'receiptImageData')
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

/** Ids, per collection, where this device's version wins a tie with the account's. */
function tiesWonLocally(remote: Snapshot, local: Snapshot): Record<Collection, string[]> {
  const won: Record<Collection, string[]> = { vehicles: [], fillUps: [], pendingFillUps: [], services: [] };
  for (const collection of ALL_COLLECTIONS) {
    const mine = new Map<string, { readonly updatedAt: number; readonly deletedAt: number | null }>(
      local[collection].map((row) => [row.id, row]),
    );
    for (const row of remote[collection]) {
      const held = mine.get(row.id);
      if (held !== undefined && held.updatedAt === row.updatedAt && tieWinner(row, held) === 'second') {
        won[collection].push(row.id);
      }
    }
  }
  return won;
}
