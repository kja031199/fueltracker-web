import { describe, expect, test } from 'vitest';
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { draft } from '../test/fixtures';
import { FuelTrackerDatabase } from './db';
import { DexieErasureMark } from './dexieState';
import { deleteAccountStore, openAccountStore } from './accountStore';

/**
 * Where a device keeps when its data began (#185), and how its database goes
 * when the account is erased.
 */

const unique = (): string => `erasure-${crypto.randomUUID()}`;

describe('the erasure mark', () => {
  test('a new database records when it began', async () => {
    const before = Date.now();
    const db = new FuelTrackerDatabase(unique());
    await db.open();
    const since = await new DexieErasureMark(db).load();
    expect(since).toBeGreaterThanOrEqual(before);
    expect(since).toBeLessThanOrEqual(Date.now());
    db.close();
  });

  test('a database from before #185 has none, and reads as 0 — older than any marker', async () => {
    const name = unique();
    const old = new Dexie(name);
    old.version(5).stores({
      vehicles: 'id, deletedAt',
      fillUps: 'id, vehicleId, date, deletedAt',
      pendingFillUps: 'id, vehicleId, deletedAt',
      services: 'id, vehicleId, date, deletedAt',
      syncState: 'key',
      knownVersions: 'key',
    });
    await old.open();
    await old.table('syncState').put({ key: 'cursor', cursor: null });
    old.close();

    const db = new FuelTrackerDatabase(name);
    await db.open();
    expect(await new DexieErasureMark(db).load()).toBe(0);
    db.close();
  });

  test('a junk mark reads as 0 too', async () => {
    const db = new FuelTrackerDatabase(unique());
    await db.open();
    await db.syncState.put({ key: 'erasure', since: 'yesterday' });
    expect(await new DexieErasureMark(db).load()).toBe(0);
    db.close();
  });

  test('a followed erasure is saved', async () => {
    const db = new FuelTrackerDatabase(unique());
    await db.open();
    await new DexieErasureMark(db).save(1_800_000_000_000);
    expect(await new DexieErasureMark(db).load()).toBe(1_800_000_000_000);
    db.close();
  });
});

describe('emptying a device', () => {
  test('every row goes, tombstones included, and the cursor with its known versions', async () => {
    const account = await openAccountStore(unique());
    const car = await account.store.addVehicle({ name: 'Civic' });
    await account.store.addFillUp(draft({ odometer: 1_000 }), car.id);
    await account.store.removeFillUp((await account.store.addFillUp(draft({ odometer: 1_200 }), car.id)).id);
    await account.syncState.save({
      version: 2,
      schemaVersion: 1,
      highWater: { vehicles: 1, fillUps: 1, pendingFillUps: 1, services: 1 },
      fullPulledAt: 1,
    });
    await account.syncState.saveKnown({ replace: [], set: { [`vehicles/${car.id}`]: 1 } });

    await account.store.replica.eraseAll();
    await account.syncState.clear();

    expect(await account.store.exportSnapshot()).toEqual({
      vehicles: [],
      fillUps: [],
      pendingFillUps: [],
      services: [],
    });
    expect(await account.syncState.load()).toBeNull();
    expect(await account.syncState.loadKnown()).toEqual({});
    account.close();
  });

  test('the account’s database is deleted, and only that one', async () => {
    const prefix = unique();
    const mine = await openAccountStore('me', prefix);
    const theirs = await openAccountStore('them', prefix);
    await mine.store.addVehicle({ name: 'Civic' });
    mine.close();

    await deleteAccountStore(mine.databaseName);

    expect(await Dexie.exists(mine.databaseName)).toBe(false);
    expect(await Dexie.exists(theirs.databaseName)).toBe(true);
    theirs.close();
  });

  test('an account store carries its erasure mark', async () => {
    const account = await openAccountStore(unique());
    expect(await account.erasureMark.load()).toBeGreaterThan(0);
    account.close();
  });
});
