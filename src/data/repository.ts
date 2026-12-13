/**
 * The whole persistence abstraction.
 *
 * A handful of methods, deliberately, and no query builder. Sync and conflict
 * resolution are not in here: they live above it (`sync.ts`, `syncClock.ts`)
 * and use nothing but these methods, which is what keeps every storage engine
 * interchangeable underneath them. The one per-vehicle read, `listForVehicle`,
 * is on `VehicleScopedRepository` rather than here, because only fill-ups,
 * pending fill-ups and services have a vehicle (#53).
 *
 * Two implementations exist and both matter: `DexieRepository` is what the app
 * runs on, and `InMemoryRepository` below is what the tests run on and what a
 * demo session uses. Having the second one is not busywork — it is the proof
 * that this interface has not quietly grown a Dexie-shaped hole in it.
 */

import type { FillUpRecord, PendingFillUpRecord, ServiceRecord, SyncFields, VehicleRecord } from './records';

export interface Repository<T extends SyncFields> {
  /** Every live record. Tombstoned rows are **excluded**. */
  list(): Promise<T[]>;
  /** One record by id, or `undefined`. A tombstoned row reads as absent. */
  get(id: string): Promise<T | undefined>;
  /** Insert or replace by id. */
  put(record: T): Promise<void>;
  /**
   * `put` for many rows in one write (#85) — what a merge uses, rather than a
   * round trip per row. Later rows win over earlier ones with the same id, as
   * a run of `put`s would.
   */
  putMany(records: readonly T[]): Promise<void>;
  /**
   * Soft-delete: replaces the row with the tombstone `toTombstone` builds, so
   * the deletion is itself a fact that can be synced. A record that is already
   * gone is a no-op, never an error.
   *
   * **The caller supplies the shape, and that is the point.** This layer is
   * generic over `T` and cannot know which of a record's fields are content,
   * so when it built the tombstone itself the only thing it could write was
   * `{ ...row, deletedAt: now }` — which kept the receipt photograph of a
   * fill-up somebody had just deleted (#25). The builders live in
   * `tombstone.ts`, where the record types are known, and there is now no code
   * path that can spread a whole row into a tombstone by accident.
   *
   * It also carries the stamp, so a deletion is timed by the **same clock as
   * every other write**. Reading `Date.now()` here instead would leave
   * tombstones on the wall clock while edits moved to the monotonic one, and a
   * delete would go on losing to a row from a device whose clock is ahead —
   * the whole failure `syncClock.ts` exists to close.
   */
  remove(id: string, toTombstone: (row: T) => T): Promise<void>;
  /**
   * Tombstoned records: exported, merged on import, and re-thinned by
   * `scrubTombstones`. A tombstone nobody can enumerate is just a leak.
   */
  listDeleted(): Promise<T[]>;
  /**
   * Every row, live **and** tombstoned, in one read (#87). What a full
   * snapshot needs — an export, or sync's one look at the device — and half
   * the cost of `list()` plus `listDeleted()`, which each read the whole table.
   */
  listAll(): Promise<T[]>;
  /**
   * The rows with these ids, **live or tombstoned**; an id that is not stored
   * is simply absent from the result (#87). For "have I seen this one?" —
   * which used to scan every tombstone, because `get` hides them.
   */
  getMany(ids: readonly string[]): Promise<T[]>;
  /**
   * How many live records there are, without reading them (#53). The backup
   * reminder asks after every save, and reading every row — every receipt
   * photo — to return one number was the most wasteful query in the app.
   */
  countLive(): Promise<number>;
  /**
   * **Hard**-deletes a row, leaving no tombstone. Not a way to delete anything
   * that is yours — that is `remove`, whose tombstone syncs. This exists for
   * one case only: forgetting the rows of a car that was shared *with* this
   * account once that access ends (#66). Those rows were never this account's
   * to delete, and a tombstone would try to push a deletion of the owner's
   * data. `Replica.forgetVehicle` calls it, and `Replica.eraseAll`, which
   * empties a device once its account has been erased (#185).
   */
  purge(id: string): Promise<void>;
}

/**
 * A repository whose rows belong to a vehicle, and can be read one vehicle at
 * a time (#53).
 *
 * Every per-vehicle question — the fill-up list, the dashboard, removing a
 * vehicle — used to `list()` the whole table and filter, so one vehicle's
 * history cost every vehicle's, receipts included. Dexie answers this from the
 * `vehicleId` index, which had been declared since the first schema and never
 * queried.
 */
export interface VehicleScopedRepository<T extends SyncFields & { readonly vehicleId: string }> extends Repository<T> {
  /** One vehicle's live records. */
  listForVehicle(vehicleId: string): Promise<T[]>;
  /** One vehicle's records, tombstones included, from the same index (#87). */
  listForVehicleAll(vehicleId: string): Promise<T[]>;
}

/**
 * A `Repository` backed by a plain `Map`.
 *
 * Used by the test suite and by a demo session that should leave nothing
 * behind. Records are stored as handed over — they are readonly interfaces, so
 * the caller cannot mutate one afterwards and change what is "stored" — and
 * returned in insertion order, which keeps test expectations legible.
 */
export class InMemoryRepository<T extends SyncFields> implements Repository<T> {
  private readonly rows = new Map<string, T>();

  constructor(seed: readonly T[] = []) {
    for (const record of seed) this.rows.set(record.id, record);
  }

  async list(): Promise<T[]> {
    return [...this.rows.values()].filter((row) => row.deletedAt === null);
  }

  async get(id: string): Promise<T | undefined> {
    const row = this.rows.get(id);
    return row === undefined || row.deletedAt !== null ? undefined : row;
  }

  async put(record: T): Promise<void> {
    this.rows.set(record.id, record);
  }

  async putMany(records: readonly T[]): Promise<void> {
    for (const record of records) this.rows.set(record.id, record);
  }

  async remove(id: string, toTombstone: (row: T) => T): Promise<void> {
    const row = this.rows.get(id);
    if (row === undefined || row.deletedAt !== null) return;
    this.rows.set(id, toTombstone(row));
  }

  async listDeleted(): Promise<T[]> {
    return [...this.rows.values()].filter((row) => row.deletedAt !== null);
  }

  async listAll(): Promise<T[]> {
    return [...this.rows.values()];
  }

  async getMany(ids: readonly string[]): Promise<T[]> {
    const found: T[] = [];
    for (const id of new Set(ids)) {
      const row = this.rows.get(id);
      if (row !== undefined) found.push(row);
    }
    return found;
  }

  async purge(id: string): Promise<void> {
    this.rows.delete(id);
  }

  async countLive(): Promise<number> {
    let live = 0;
    for (const row of this.rows.values()) if (row.deletedAt === null) live += 1;
    return live;
  }

  /**
   * One vehicle's live records. Implemented for every record type so one class
   * serves every table in tests; on a row with no `vehicleId` it simply
   * matches nothing.
   */
  async listForVehicle(vehicleId: string): Promise<T[]> {
    return (await this.listForVehicleAll(vehicleId)).filter((row) => row.deletedAt === null);
  }

  async listForVehicleAll(vehicleId: string): Promise<T[]> {
    return [...this.rows.values()].filter((row) => (row as { readonly vehicleId?: unknown }).vehicleId === vehicleId);
  }
}

/**
 * The store's tables (#91: here, beside the interfaces it is made of,
 * rather than in `store.ts`, which the code that uses it was also imported by).
 */
export interface Repositories {
  readonly vehicles: Repository<VehicleRecord>;
  readonly fillUps: VehicleScopedRepository<FillUpRecord>;
  readonly pendingFillUps: VehicleScopedRepository<PendingFillUpRecord>;
  /** Maintenance and repairs (#6), synced and in the backup. */
  readonly services: VehicleScopedRepository<ServiceRecord>;
  /**
   * Runs `work` as one transaction over all the tables (#85): every write
   * in it lands or none does, and no other write lands in the middle of it.
   * The store runs each merge and each cascade in one, and decides inside it,
   * against rows read inside it.
   *
   * `work` is handed repositories **bound to the transaction**, and must use
   * those: Dexie's tracking of "the current transaction" does not survive a
   * few `await`s through ordinary async functions, and a write that loses it
   * quietly becomes a write of its own. Those have no `transaction`, so a
   * nested `atomically` just runs.
   *
   * Optional, because only the device's database has transactions:
   * `dexieRepositories` (`db.ts`) always supplies one. Without it — the
   * in-memory repositories of the tests and the demo — `work` simply runs.
   */
  readonly transaction?: <R>(work: (repos: Repositories) => Promise<R>) => Promise<R>;
}
