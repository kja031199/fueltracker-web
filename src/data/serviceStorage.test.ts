import { describe, expect, test } from 'vitest';
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { makeServiceDraft } from '../domain/serviceDraft';
import type { ServiceDraft, ServiceDraftInput } from '../domain/serviceDraft';
import { MAX_RECEIPT_BYTES } from '../domain/fuelEntryDraft';
import { TEXT_LIMITS } from '../domain/textLimits';
import { makeStore, draft } from '../test/fixtures';
import { FuelTrackerDatabase } from './db';
import { dexieRepositories } from './dexieRepository';
import { exportSnapshot, importBackup as mergeAt } from './backup';
import { parseBackupFile, parseJsonBackup, toJsonBackup } from './backupFormat';
import type { FillUpRecord, PendingFillUpRecord, ServiceRecord, VehicleRecord } from './records';
import { InMemoryRepository } from './repository';
import type { Repositories } from './repository';
import type { Snapshot } from './records';
import { SCHEMA_VERSION } from './records';
import { validateService } from './recordValidation';
import { FuelTrackerStore } from './store';
import { StaleEdit } from './staleEdit';
import { isScrubbed, tombstoneService } from './tombstone';

/** A merge judged against a fixed day, unless a test gives its own `now` (#193). */
const importBackup = (repos: Repositories, snapshot: Snapshot, now = new Date(2026, 11, 13)) =>
  mergeAt(repos, snapshot, now);

/**
 * Service records in storage (#6, part 2): the Dexie table, the store's
 * methods, the decoder, the tombstone and the JSON backup. Sync and the rules
 * are part 3, so nothing here reaches the account.
 */

function service(overrides: Partial<ServiceDraftInput> = {}): ServiceDraft {
  const made = makeServiceDraft({
    now: null,
    date: new Date(2026, 2, 1),
    kind: 'oil',
    odometer: 12_000,
    cost: 79.5,
    shop: 'Quick Lube',
    notes: 'synthetic',
    ...overrides,
  });
  if (made === null) throw new Error(`fixture service draft failed validation: ${JSON.stringify(overrides)}`);
  return made;
}

const ROW: ServiceRecord = {
  id: 's1',
  updatedAt: 100,
  deletedAt: null,
  schemaVersion: SCHEMA_VERSION,
  vehicleId: 'v1',
  date: 1_772_000_000_000,
  kind: 'repair',
  odometer: 12_000,
  title: 'Water pump',
  cost: 640,
  shop: "Sam's Garage",
  notes: 'under the old warranty claim',
  receiptImageData: new Uint8Array([1, 2, 3]),
  enteredBy: 'uid-owner',
};

async function dexieStore(name = `services-${crypto.randomUUID()}`): Promise<FuelTrackerStore> {
  const db = new FuelTrackerDatabase(name);
  await db.open();
  return new FuelTrackerStore(dexieRepositories(db));
}

describe('a service tombstone', () => {
  const dead = tombstoneService(ROW, 500);

  test('keeps the sync fields, the car and who entered it', () => {
    expect(dead).toMatchObject({
      id: 's1',
      updatedAt: 500,
      deletedAt: 500,
      schemaVersion: SCHEMA_VERSION,
      vehicleId: 'v1',
      enteredBy: 'uid-owner',
    });
  });

  test('keeps none of the content: no receipt, no text, no cost, no reading, no date', () => {
    expect(dead.receiptImageData).toBeNull();
    expect(dead.title).toBe('');
    expect(dead.shop).toBe('');
    expect(dead.notes).toBe('');
    expect(dead.cost).toBe(0);
    expect(dead.odometer).toBeNull();
    expect(dead.date).toBe(0);
  });

  test('is recognised as scrubbed, and a fat one is not', () => {
    expect(isScrubbed(dead, tombstoneService)).toBe(true);
    expect(isScrubbed({ ...ROW, deletedAt: 500 }, tombstoneService)).toBe(false);
  });
});

describe('validateService, the one decoder', () => {
  test('reads a whole row back as it was', () => {
    expect(validateService(ROW)).toEqual(ROW);
  });

  test('reads a reading-less service, and one with nobody known', () => {
    const row = { ...ROW, kind: 'registration', odometer: null, enteredBy: undefined };
    expect(validateService(row)).toMatchObject({ odometer: null, enteredBy: null, kind: 'registration' });
  });

  test.each([
    ['not an object', 'hello'],
    ['an unknown kind', { ...ROW, kind: 'paint' }],
    ['a kind that is not text', { ...ROW, kind: 3 }],
    ['no car', { ...ROW, vehicleId: '' }],
    ['a car that is not text', { ...ROW, vehicleId: { id: 'v1' } }],
    ['a date that is text', { ...ROW, date: 'yesterday' }],
    ['an infinite cost', { ...ROW, cost: Number.POSITIVE_INFINITY }],
    ['a cost that is text', { ...ROW, cost: '640' }],
    ['a missing cost', { ...ROW, cost: undefined }],
    ['a reading that is text', { ...ROW, odometer: '12000' }],
    ['an infinite reading', { ...ROW, odometer: Number.POSITIVE_INFINITY }],
    ['an id with a slash', { ...ROW, id: 'a/b' }],
    ['no updatedAt', { ...ROW, updatedAt: undefined }],
  ])('refuses %s', (_why, row) => {
    expect(typeof validateService(row)).toBe('string');
  });

  test('shortens text that is too long rather than losing the row', () => {
    const long = 'x'.repeat(10_000);
    const read = validateService({ ...ROW, title: long, shop: long, notes: long });
    if (typeof read === 'string') throw new Error(read);
    expect(read.title).toHaveLength(TEXT_LIMITS.name);
    expect(read.shop).toHaveLength(TEXT_LIMITS.station);
    expect(read.notes).toHaveLength(TEXT_LIMITS.notes);
  });

  test('drops an oversized or non-byte receipt and keeps the row', () => {
    const big = validateService({ ...ROW, receiptImageData: new Uint8Array(MAX_RECEIPT_BYTES + 1) });
    const text = validateService({ ...ROW, receiptImageData: 'AQID' });
    expect(big).toMatchObject({ id: 's1', receiptImageData: null });
    expect(text).toMatchObject({ id: 's1', receiptImageData: null });
  });

  test('rebuilds a tombstone thin, whatever it carried, keeping its own stamps', () => {
    const read = validateService({ ...ROW, updatedAt: 700, deletedAt: 650, kind: 'nonsense', cost: 'x' });
    expect(read).toEqual({ ...tombstoneService(ROW, 0), updatedAt: 700, deletedAt: 650 });
  });
});

describe('the store', () => {
  test("adds a service to a car, lists that car's newest first, without photo bytes", async () => {
    const store = makeStore({ author: 'uid-me' });
    const car = await store.addVehicle({ name: 'Civic' });
    const other = await store.addVehicle({ name: 'Golf' });
    const older = await store.addService(service({ date: new Date(2026, 0, 1) }), car.id);
    const newer = await store.addService(
      service({ date: new Date(2026, 5, 1), receiptImageData: new Uint8Array([7]) }),
      car.id,
    );
    await store.addService(service(), other.id);

    expect(newer).toMatchObject({ vehicleId: car.id, kind: 'oil', cost: 79.5, enteredBy: 'uid-me', deletedAt: null });
    const listed = await store.services(car.id);
    expect(listed.map((row) => row.id)).toEqual([newer.id, older.id]);
    expect(listed[0]).not.toHaveProperty('receiptImageData');
    expect(listed.map((row) => row.hasReceipt)).toEqual([true, false]);
    expect((await store.service(newer.id))?.receiptImageData).toEqual(new Uint8Array([7]));
  });

  test('edits a service in place, keeping its car and who entered it', async () => {
    const repos = memoryRepos();
    const author = new FuelTrackerStore(repos, undefined, 'uid-first');
    const car = await author.addVehicle({ name: 'Civic' });
    const added = await author.addService(service(), car.id);

    // Corrected by somebody else — a member of a shared car, another account.
    const editor = new FuelTrackerStore(repos, undefined, 'uid-second');
    const edited = await editor.updateService(added.id, service({ kind: 'brakes', cost: 310 }));
    expect(edited).toMatchObject({
      id: added.id,
      vehicleId: car.id,
      kind: 'brakes',
      cost: 310,
      enteredBy: 'uid-first',
    });
    expect(await author.services(car.id)).toHaveLength(1);
  });

  test('refuses to save an edit to a service deleted meanwhile, or whose car has gone', async () => {
    const store = makeStore();
    const car = await store.addVehicle({ name: 'Civic' });
    const gone = await store.addService(service(), car.id);
    await store.removeService(gone.id);
    await expect(store.updateService(gone.id, service())).rejects.toEqual(new StaleEdit('service-gone'));
    expect(await store.services(car.id)).toEqual([]);

    const orphan = await store.addService(service(), car.id);
    // The car's tombstone arrives on its own, as a partial sync can deliver it.
    await store.importBackup({
      vehicles: [{ ...car, deletedAt: car.updatedAt + 1, updatedAt: car.updatedAt + 1 }],
      fillUps: [],
      pendingFillUps: [],
      services: [],
    });
    await expect(store.updateService(orphan.id, service())).rejects.toEqual(new StaleEdit('service-car-gone'));
    expect((await store.service(orphan.id))?.cost).toBe(79.5);
  });

  test('deleting a service leaves a thin tombstone, exported with the backup', async () => {
    const store = makeStore();
    const car = await store.addVehicle({ name: 'Civic' });
    const added = await store.addService(service({ receiptImageData: new Uint8Array([1]) }), car.id);
    await store.removeService(added.id);

    expect(await store.services(car.id)).toEqual([]);
    expect(await store.service(added.id)).toBeUndefined();
    const [dead] = (await store.exportSnapshot()).services;
    expect(dead).toMatchObject({ id: added.id, receiptImageData: null, shop: '', notes: '' });
    expect(dead?.deletedAt).not.toBeNull();
  });

  test("removing a car tombstones its services, and not another car's", async () => {
    const store = makeStore();
    const car = await store.addVehicle({ name: 'Civic' });
    const other = await store.addVehicle({ name: 'Golf' });
    await store.addService(service(), car.id);
    const kept = await store.addService(service(), other.id);

    await store.removeVehicle(car.id);
    const { services } = await store.exportSnapshot();
    expect(services.filter((row) => row.deletedAt === null).map((row) => row.id)).toEqual([kept.id]);
    expect(services.find((row) => row.vehicleId === car.id)?.notes).toBe('');
  });

  test('forgetting a car that was shared purges its services, leaving no tombstone', async () => {
    const store = makeStore();
    const car = await store.addVehicle({ name: 'Shared' });
    await store.addService(service(), car.id);
    await store.replica.forgetVehicle(car.id);
    expect((await store.exportSnapshot()).services).toEqual([]);
  });

  test('scrubTombstones empties a service tombstone an older build left full', async () => {
    const store = makeStore();
    await store.importBackup({ ...empty(), services: [{ ...ROW, deletedAt: 90 }] });
    // A merge stores a row as the file gave it; the scrub thins it, once.
    expect(await store.scrubTombstones()).toBe(1);
    expect(await store.scrubTombstones()).toBe(0);
    const [row] = (await store.exportSnapshot()).services;
    expect(row).toMatchObject({ deletedAt: 90, notes: '', title: '', cost: 0, receiptImageData: null });
  });
});

function memoryRepos(): Repositories {
  return {
    vehicles: new InMemoryRepository<VehicleRecord>(),
    fillUps: new InMemoryRepository<FillUpRecord>(),
    pendingFillUps: new InMemoryRepository<PendingFillUpRecord>(),
    services: new InMemoryRepository<ServiceRecord>(),
  };
}

function empty() {
  return { vehicles: [], fillUps: [], pendingFillUps: [], services: [] as ServiceRecord[] };
}

describe('the JSON backup', () => {
  test('a service, its receipt and a tombstone survive export, wipe and import', async () => {
    const source = makeStore({ author: 'uid-me' });
    const car = await source.addVehicle({ name: 'Civic' });
    await source.addFillUp(draft(), car.id);
    const kept = await source.addService(service({ receiptImageData: new Uint8Array([4, 5, 6]) }), car.id);
    const removed = await source.addService(service({ kind: 'tyres' }), car.id);
    await source.removeService(removed.id);

    const file = toJsonBackup(await source.exportSnapshot());
    const parsed = parseJsonBackup(file);
    expect(parsed.error).toBeNull();
    expect(parsed.skipped).toEqual([]);

    const restored = makeStore();
    const summary = await restored.importBackup(parsed.value!);
    expect(summary.servicesWritten).toBe(2);
    expect(await restored.services(car.id)).toHaveLength(1);
    expect(await restored.service(kept.id)).toEqual(kept);
    expect((await restored.exportSnapshot()).services.find((row) => row.id === removed.id)?.deletedAt).not.toBeNull();
  });

  test('an older file with no services reads as none', () => {
    const file = JSON.stringify({ format: 'fueltracker-backup', formatVersion: 1, vehicles: [], fillUps: [] });
    expect(parseJsonBackup(file).value?.services).toEqual([]);
  });

  test('a CSV carries no services', () => {
    const parsed = parseBackupFile('log.csv', 'id,vehicle_id,date_iso,odometer_miles,gallons,price_per_gallon\n');
    expect(parsed.value?.services).toEqual([]);
  });

  test('a damaged service row is skipped and reported; the rest of the file imports', () => {
    const file = JSON.stringify({
      format: 'fueltracker-backup',
      formatVersion: 1,
      vehicles: [],
      fillUps: [],
      services: [
        { ...ROW, receiptImageData: null },
        { ...ROW, id: 's2', kind: 'paint', receiptImageData: null },
      ],
    });
    const parsed = parseJsonBackup(file);
    expect(parsed.value?.services.map((row) => row.id)).toEqual(['s1']);
    expect(parsed.skipped).toHaveLength(1);
  });

  test('an oversized receipt in the file is dropped before it is decoded; the service is kept', () => {
    const file = JSON.stringify({
      format: 'fueltracker-backup',
      formatVersion: 1,
      services: [{ ...ROW, receiptImageData: 'A'.repeat(Math.ceil((MAX_RECEIPT_BYTES * 4) / 3) + 8) }],
    });
    const parsed = parseJsonBackup(file);
    expect(parsed.value?.services[0]).toMatchObject({ id: 's1', receiptImageData: null });
    expect(parsed.skipped).toHaveLength(1);
  });

  test('a service row from a newer build is set aside, not read', () => {
    const file = JSON.stringify({
      format: 'fueltracker-backup',
      formatVersion: 1,
      services: [{ ...ROW, schemaVersion: SCHEMA_VERSION + 1, receiptImageData: null }],
    });
    const parsed = parseJsonBackup(file);
    expect(parsed.value?.services).toEqual([]);
    expect(parsed.skipped.join(' ')).toMatch(/newer version/);
  });

  test('a live service the write gate refuses is rejected on import, the rest written', async () => {
    const store = makeStore();
    const summary = await store.importBackup({
      ...empty(),
      services: [
        { ...ROW, id: 'good' },
        { ...ROW, id: 'negative', cost: -5 },
        { ...ROW, id: 'zero-reading', odometer: 0 },
        { ...ROW, id: 'untitled-repair', title: '   ' },
      ],
    });
    expect(summary.servicesWritten).toBe(1);
    expect(summary.rejected).toHaveLength(3);
    expect(await store.services('v1')).toHaveLength(1);
  });

  test('a service whose car id the account cannot store is rejected', async () => {
    const store = makeStore();
    const summary = await store.importBackup({ ...empty(), services: [{ ...ROW, vehicleId: 'a/b' }] });
    expect(summary.servicesWritten).toBe(0);
    expect(summary.rejected).toHaveLength(1);
  });

  test('import bounds text and keeps the newer of two versions', async () => {
    const store = makeStore();
    await store.importBackup({ ...empty(), services: [{ ...ROW, updatedAt: 200, shop: 'newer' }] });
    const summary = await store.importBackup({
      ...empty(),
      services: [{ ...ROW, updatedAt: 150, shop: 'older' }],
    });
    expect(summary.skippedOlder).toBe(1);
    expect((await store.service('s1'))?.shop).toBe('newer');

    await store.importBackup({ ...empty(), services: [{ ...ROW, updatedAt: 300, notes: 'n'.repeat(9_000) }] });
    expect((await store.service('s1'))?.notes).toHaveLength(TEXT_LIMITS.notes);
  });

  test('a snapshot without services (a sync pull) leaves the services here alone', async () => {
    const repos = memoryRepos();
    const store = new FuelTrackerStore(repos);
    await store.importBackup({ ...empty(), services: [ROW] });
    await importBackup(repos, { vehicles: [], fillUps: [], pendingFillUps: [], services: [] });
    expect(await store.service('s1')).toEqual(ROW);
  });
});

describe('the device database, version 5', () => {
  test('stores services and reads one car through the vehicleId index', async () => {
    const store = await dexieStore();
    const car = await store.addVehicle({ name: 'Civic' });
    const other = await store.addVehicle({ name: 'Golf' });
    const added = await store.addService(service({ receiptImageData: new Uint8Array([9]) }), car.id);
    await store.addService(service(), other.id);

    expect((await store.services(car.id)).map((row) => row.id)).toEqual([added.id]);
    expect((await store.service(added.id))?.receiptImageData).toEqual(new Uint8Array([9]));
    await store.removeVehicle(car.id);
    expect(await store.services(car.id)).toEqual([]);
    expect((await store.exportSnapshot()).services).toHaveLength(2);
  });

  test('opening a version-4 database keeps every row and adds the services table', async () => {
    const name = `v4-${crypto.randomUUID()}`;
    const old = new Dexie(name);
    old.version(4).stores({
      vehicles: 'id, deletedAt',
      fillUps: 'id, vehicleId, date, deletedAt',
      pendingFillUps: 'id, vehicleId, deletedAt',
      syncState: 'key',
      knownVersions: 'key',
    });
    await old.open();
    await old.table('vehicles').put({
      id: 'v1',
      updatedAt: 1,
      deletedAt: null,
      schemaVersion: SCHEMA_VERSION,
      name: 'Civic',
      make: '',
      model: '',
      year: 2019,
      createdAt: 1,
    });
    await old.table('syncState').put({ key: 'cursor', value: 1 });
    old.close();

    const db = new FuelTrackerDatabase(name);
    await db.open();
    expect(db.verno).toBe(5);
    expect(await db.vehicles.get('v1')).toMatchObject({ name: 'Civic' });
    expect(await db.syncState.get('cursor')).toMatchObject({ value: 1 });
    expect(await db.services.count()).toBe(0);
    db.close();
  });

  test('a backup restores services into the device database', async () => {
    const store = await dexieStore();
    const summary = await store.importBackup({ ...empty(), services: [ROW] });
    expect(summary.servicesWritten).toBe(1);
    expect(await store.service('s1')).toEqual(ROW);
    const db = new FuelTrackerDatabase(`empty-${crypto.randomUUID()}`);
    await db.open();
    expect((await exportSnapshot(dexieRepositories(db))).services).toEqual([]);
    db.close();
  });
});
