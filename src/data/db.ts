/**
 * The IndexedDB store, via Dexie.
 *
 * Dexie is a thin typed wrapper over IndexedDB — chosen over the raw API
 * because the raw API is event-based and unpleasant to get right, and over a
 * heavier sync-capable database because nothing here needs one yet.
 *
 * ## What is indexed, and what each index is for
 *
 * - `id` — the primary key.
 * - `vehicleId` — **`listForVehicle`**: the fill-up list, the dashboard and
 *   removing a vehicle read one vehicle's rows, not the table (#53). It was
 *   declared from the first schema and, until #53, never queried: every read
 *   was `toArray()` and a filter, so one vehicle cost every vehicle's rows and
 *   every receipt photo in them.
 * - `deletedAt` — **`countLive`**, without reading a row. IndexedDB leaves a
 *   `null` key out of an index, so this index holds only tombstones, and live
 *   rows are the table's count minus the index's. An earlier note here called
 *   indexing a mostly-null field "the index that earns nothing"; it earns
 *   exactly this, because the nulls cost nothing to leave out.
 * - `date` — declared, not yet queried; rows are sorted in memory after the
 *   per-vehicle read, which is small. Kept rather than dropped, because
 *   dropping an index is a schema change of its own.
 *
 * The schema only (#91). Its adapters are beside it: `dexieRepository.ts` for
 * the rows, `dexieState.ts` for the sync cursor and the share ledger.
 *
 * The filtering the app does — search text, fuel grade, station — is a pure
 * in-memory pass over one vehicle's history by design (see `fillUpFilter.ts`),
 * not a database query.
 */

import Dexie from 'dexie';
import type { Table } from 'dexie';
import type { FillUpRecord, PendingFillUpRecord, ServiceRecord, VehicleRecord } from './records';

/** The `syncState` row that says when this database's data began (#185). See `DexieErasureMark`. */
export const ERASURE_MARK_KEY = 'erasure';

export class FuelTrackerDatabase extends Dexie {
  declare vehicles: Table<VehicleRecord, string>;
  declare fillUps: Table<FillUpRecord, string>;
  declare pendingFillUps: Table<PendingFillUpRecord, string>;
  /** Maintenance and repairs (#6), indexed like fill-ups. */
  declare services: Table<ServiceRecord, string>;
  declare syncState: Table<{ readonly key: string } & Record<string, unknown>, string>;
  /**
   * What each sync cursor knows the account holds (#91): one row per version,
   * keyed `{cursor key}␀{collection}/{id}` (a NUL between them), so a sync writes the versions it
   * read and no others. They used to be one field of the cursor, rewritten
   * whole on every sync.
   */
  declare knownVersions: Table<{ readonly key: string; readonly at: number }, string>;

  /**
   * `name` is required (#57). Its default used to be `'fueltracker'`, the
   * legacy database every account once shared, which #44 stopped opening;
   * `databaseNameFor(uid)` in `accountStore.ts` is where real names come from.
   */
  constructor(name: string) {
    super(name);
    this.version(1).stores({
      vehicles: 'id',
      fillUps: 'id, vehicleId, date',
      pendingFillUps: 'id, vehicleId',
    });
    // Version 2 adds where incremental sync keeps its place (#52). Adding a
    // table touches no existing row; `syncState.test.ts` opens a version-1
    // database with this code to prove it.
    this.version(2).stores({
      vehicles: 'id',
      fillUps: 'id, vehicleId, date',
      pendingFillUps: 'id, vehicleId',
      syncState: 'key',
    });
    // Version 3 indexes `deletedAt` (#53), so live rows can be counted without
    // reading any. Adding an index moves no data; `dexieIndexes.test.ts` opens
    // a version-2 database, rows and sync cursor included, to prove it.
    this.version(3).stores({
      vehicles: 'id, deletedAt',
      fillUps: 'id, vehicleId, date, deletedAt',
      pendingFillUps: 'id, vehicleId, deletedAt',
      syncState: 'key',
    });
    // Version 4 adds the known versions' own table (#91). It moves no data:
    // the cursors written before it are version 1, discarded by the code that
    // reads them, and the full read that follows fills this table.
    this.version(4).stores({
      vehicles: 'id, deletedAt',
      fillUps: 'id, vehicleId, date, deletedAt',
      pendingFillUps: 'id, vehicleId, deletedAt',
      syncState: 'key',
      knownVersions: 'key',
    });
    // Version 5 adds service records (#6), indexed as fill-ups are: by car
    // for the list, by `deletedAt` to count and find tombstones. A new table
    // moves no data; `serviceStorage.test.ts` opens a version-4 database to
    // prove it.
    this.version(5).stores({
      vehicles: 'id, deletedAt',
      fillUps: 'id, vehicleId, date, deletedAt',
      pendingFillUps: 'id, vehicleId, deletedAt',
      services: 'id, vehicleId, date, deletedAt',
      syncState: 'key',
      knownVersions: 'key',
    });
    // When this database's data began (#185), recorded once, as it is
    // created: an account erased after this moment leaves its rows alone.
    // Not a schema change, so no new version: a database made before this
    // has no mark, which reads as older than any erasure.
    this.on('populate', (tx) => {
      void tx.table('syncState').add({ key: ERASURE_MARK_KEY, since: Date.now() });
    });
  }
}
