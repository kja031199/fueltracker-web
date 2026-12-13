/**
 * Deleting an account's data (#185): every document in the account's own
 * tree, and every device's local copy — without another device quietly
 * putting it all back.
 *
 * ## Why a marker, and not just a delete
 *
 * A hard delete leaves no tombstones, and every device runs a full read at
 * least weekly (`FULL_RECONCILE_MS`). That read replaces what the device knows
 * the account holds with what it does hold, so every local row the account no
 * longer has looks newer than known and is pushed again: a second phone still
 * signed in would restore the deleted cars, receipts and locations without a
 * word. So erasing leaves exactly one document, `users/{uid}/erasure/marker`,
 * holding the server's time and nothing personal, and **every sync reads it
 * first** (`followErasure`, from `syncAll`). A device whose local data began
 * before the marker empties itself — rows, sync cursors, shared cars — instead
 * of pushing anything, and records the marker so it follows it only once.
 *
 * "Began" is the device's `ErasureMark`: the time its database was created
 * (`DexieErasureMark`), or the last erasure it followed. A database from before
 * #185 has none and reads as 0, older than any marker. A database created after
 * the erasure keeps what was entered on it, even before its first sync.
 *
 * ## The order of an erasure
 *
 * 1. The marker, first: from then on no device that syncs pushes into the tree.
 *    If it cannot be written, nothing is deleted.
 * 2. Cars shared **with** this account are left (`SharingRemote.leave`): the
 *    owner's car and every fill-up on it stay theirs, but this account is no
 *    longer on its member list. Invitations this account sent are withdrawn.
 * 3. The tree (`deleteTree`): each car's `members` first, so nobody can write
 *    into a tree being emptied, then every row and every membership.
 *
 * Every step is safe to repeat, so an erasure that stopped part way is
 * finished by erasing again. The local database goes after the account's
 * copy does (`bootstrap.ts`); a failure before that leaves it where it is.
 *
 * @trap #185 — Never let a marker that cannot be read, or one that is not a
 * marker, read as "never erased": that pushes the device's rows back into an
 * erased account. Both stop the sync, as an unreadable ledger does (#77). The
 * mark is saved only *after* the rows, cursors and ledger are emptied, so a
 * failure part way empties them again next time rather than keeping them.
 *
 * @trap #185 — The marker is written before anything is deleted, and the
 * erasure is idempotent. Don't reorder `eraseAccount`, and don't add a delete
 * that fails on a document already gone.
 */

import type { SharingRemote } from './sharing';
import type { SyncTarget } from './replica';
import { isFiniteNumber } from './guards';

/** The account's side of an erasure. `FirestoreRemoteStore` is the real one. */
export interface ErasureRemote {
  /**
   * The marker as stored, **unvalidated** (invariant 2), with the server's
   * time as milliseconds — or `null` when there is none. `parseErasure` reads it.
   */
  readErasure(): Promise<unknown>;
  /** Writes the marker, stamped with the server's time. */
  markErased(): Promise<void>;
  /**
   * Hard-deletes every document under the account but the marker: each car's
   * `members` first, then every row and membership.
   */
  deleteTree(): Promise<void>;
}

/** When this device's local data began (#185). `DexieErasureMark` is the real one. */
export interface ErasureMark {
  /** The time, in milliseconds; 0 when it was never recorded (before #185). */
  load(): Promise<number>;
  save(at: number): Promise<void>;
}

/** What a sync needs to follow an erasure: the account's marker and this device's mark. */
export interface AccountErasure {
  readonly remote: ErasureRemote;
  readonly mark: ErasureMark;
}

/** The marker as it is written: the server's time, and nothing personal. */
export interface ErasureMarker {
  readonly erasedAt: number;
}

/**
 * The marker's time, `null` when the account was never erased, or `'invalid'`
 * for anything else — which must not read as never erased.
 */
export function parseErasure(raw: unknown): number | null | 'invalid' {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) return 'invalid';
  const keys = Object.keys(raw);
  if (keys.length !== 1 || keys[0] !== 'erasedAt') return 'invalid';
  const at = (raw as Record<string, unknown>).erasedAt;
  return isFiniteNumber(at) && at > 0 ? at : 'invalid';
}

/**
 * Erases the account's copy: the marker, then the shares, then the tree. See
 * "The order of an erasure" above. Throws on the first step that fails;
 * calling it again carries on from there.
 */
export async function eraseAccount(remote: ErasureRemote, sharing: SharingRemote | null): Promise<void> {
  await remote.markErased();
  if (sharing !== null) {
    for (const membership of await sharing.memberships()) await sharing.leave(membership);
    for (const invite of await sharing.invitesSent()) await sharing.withdrawInvite(invite.vehicleId, invite.email);
  }
  await remote.deleteTree();
}

/** What following the marker came to: go on syncing (`erased` says whether this device was emptied), or stop. */
export type Followed =
  | { readonly ok: true; readonly erased: boolean }
  | { readonly ok: false; readonly cause: unknown }
  | { readonly ok: false; readonly unsettled: true };

/**
 * Reads the marker and, if this device's data began before it, empties the
 * device — every row, then what `clearState` clears: the sync cursors and the
 * shared cars — and records the marker, last. Never throws.
 */
export async function followErasure(
  store: SyncTarget,
  erasure: AccountErasure,
  clearState: () => Promise<void>,
): Promise<Followed> {
  let raw: unknown;
  try {
    raw = await erasure.remote.readErasure();
  } catch (cause) {
    return { ok: false, cause };
  }
  const at = parseErasure(raw);
  if (at === 'invalid') return { ok: false, unsettled: true };
  if (at === null) return { ok: true, erased: false };
  try {
    if (at <= (await erasure.mark.load())) return { ok: true, erased: false };
    await store.replica.eraseAll();
    await clearState();
    await erasure.mark.save(at);
  } catch {
    return { ok: false, unsettled: true };
  }
  return { ok: true, erased: true };
}
