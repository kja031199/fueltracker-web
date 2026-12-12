import { describe, expect, test } from 'vitest';
import { makeServiceIntervals } from '../domain/serviceDue';
import { makeStore } from '../test/fixtures';
import { parseJsonBackup, toJsonBackup } from './backupFormat';
import { SCHEMA_VERSION } from './records';
import { validateSnapshot, validateVehicle } from './recordValidation';
import { StaleEdit } from './staleEdit';
import { syncOnce } from './sync';
import { InMemorySyncState } from './syncState';
import { InMemoryRemoteStore } from './testing/inMemoryRemote';
import { MonotonicClock } from './syncClock';
import { tombstoneVehicle } from './tombstone';

/**
 * A car's service intervals (#6, part 5b): "oil: 5,000 mi or 6 months",
 * stored on the vehicle record as an optional field, so a row written before
 * it existed reads as having none. Set by the owner, synced and backed up
 * with the car, and decoded like every other field from outside.
 */

const VEHICLE = {
  id: 'v1',
  updatedAt: 100,
  deletedAt: null,
  schemaVersion: SCHEMA_VERSION,
  name: 'Civic',
  make: 'Honda',
  model: 'Civic',
  year: 2019,
  createdAt: 100,
};

const OIL = { miles: 5_000, months: 6 };

describe('makeServiceIntervals, the gate (#6)', () => {
  test('keeps every valid interval and drops the rest', () => {
    expect(
      makeServiceIntervals({
        oil: OIL,
        tyres: { miles: 25_000, months: null },
        brakes: { miles: -1, months: 12 },
        battery: { miles: null, months: null },
        inspection: { miles: Number.POSITIVE_INFINITY, months: null },
        registration: { miles: null, months: 1.5 },
      }),
    ).toEqual({ oil: OIL, tyres: { miles: 25_000, months: null } });
  });

  test('ignores a kind it does not know', () => {
    expect(makeServiceIntervals({ oil: OIL, wipers: OIL } as never)).toEqual({ oil: OIL });
  });
});

describe('the decoder (#6)', () => {
  test('a vehicle with no intervals reads as having none, as before', () => {
    const result = validateVehicle(VEHICLE);
    expect(result).toEqual(VEHICLE);
    expect(result).not.toHaveProperty('serviceIntervals');
  });

  test('well-formed intervals pass through unchanged', () => {
    const row = { ...VEHICLE, serviceIntervals: { oil: OIL, tyres: { miles: 25_000, months: null } } };
    expect(validateVehicle(row)).toEqual(row);
  });

  test.each([
    ['a negative distance', { miles: -5, months: null }],
    ['a distance of NaN', { miles: Number.NaN, months: 6 }],
    ['infinite months', { miles: 5_000, months: Number.POSITIVE_INFINITY }],
    ['a fraction of a month', { miles: null, months: 0.5 }],
    ['a distance as text', { miles: '5000', months: 6 }],
    ['no measure at all', { miles: null, months: null }],
    ['not an object', 'every 5000'],
  ])('drops an interval with %s, keeping the car and the other intervals', (_label, bad) => {
    const result = validateVehicle({ ...VEHICLE, serviceIntervals: { oil: bad, brakes: { miles: null, months: 24 } } });
    if (typeof result === 'string') throw new Error(result);
    expect(result.serviceIntervals).toEqual({ brakes: { miles: null, months: 24 } });
  });

  test('drops an unknown kind and a field that is not a map', () => {
    const unknown = validateVehicle({ ...VEHICLE, serviceIntervals: { wipers: OIL, oil: OIL } });
    if (typeof unknown === 'string') throw new Error(unknown);
    expect(unknown.serviceIntervals).toEqual({ oil: OIL });

    const notAMap = validateVehicle({ ...VEHICLE, serviceIntervals: [OIL] });
    if (typeof notAMap === 'string') throw new Error(notAMap);
    expect(notAMap).not.toHaveProperty('serviceIntervals');
  });

  test('a garbled field never rejects the car', () => {
    const { snapshot, rejected } = validateSnapshot({
      vehicles: [{ ...VEHICLE, serviceIntervals: 'oil please' }],
      fillUps: [],
      pendingFillUps: [],
      services: [],
    });
    expect(rejected).toEqual([]);
    expect(snapshot.vehicles).toEqual([VEHICLE]);
  });

  test('a tombstone carries none', () => {
    const dead = tombstoneVehicle({ ...VEHICLE, serviceIntervals: { oil: OIL } }, 200);
    expect(dead).not.toHaveProperty('serviceIntervals');
  });
});

describe('setServiceIntervals (#6)', () => {
  test('stores the gated intervals and stamps the car', async () => {
    const store = makeStore();
    const car = await store.addVehicle({ name: 'Civic' });
    const saved = await store.setServiceIntervals(car.id, { oil: OIL, brakes: { miles: 0, months: null } });
    expect(saved.serviceIntervals).toEqual({ oil: OIL });
    expect(saved.updatedAt).toBeGreaterThan(car.updatedAt);
    expect({ ...saved, serviceIntervals: undefined, updatedAt: car.updatedAt }).toEqual({
      ...car,
      serviceIntervals: undefined,
    });
    expect((await store.vehicles())[0]?.serviceIntervals).toEqual({ oil: OIL });
  });

  test('replaces the whole set: an interval left out is cleared', async () => {
    const store = makeStore();
    const car = await store.addVehicle({ name: 'Civic' });
    await store.setServiceIntervals(car.id, { oil: OIL, tyres: { miles: 25_000, months: null } });
    await store.setServiceIntervals(car.id, { tyres: { miles: 30_000, months: null } });
    expect((await store.vehicles())[0]?.serviceIntervals).toEqual({ tyres: { miles: 30_000, months: null } });
  });

  test('refuses a car that has gone', async () => {
    const store = makeStore();
    const car = await store.addVehicle({ name: 'Civic' });
    await store.removeVehicle(car.id);
    await expect(store.setServiceIntervals(car.id, { oil: OIL })).rejects.toEqual(new StaleEdit('intervals-car-gone'));
    await expect(store.setServiceIntervals('nope', { oil: OIL })).rejects.toEqual(new StaleEdit('intervals-car-gone'));
  });
});

describe('intervals travel with the car (#6)', () => {
  test('through sync to another device', async () => {
    const remote = new InMemoryRemoteStore();
    const device = () => {
      const store = makeStore({ author: 'uid-owner', clock: new MonotonicClock() });
      const state = new InMemorySyncState();
      return { store, sync: () => syncOnce(store, remote, state) };
    };
    const phone = device();
    const laptop = device();
    const car = await phone.store.addVehicle({ name: 'Civic' });
    await phone.sync();
    await laptop.sync();

    await phone.store.setServiceIntervals(car.id, { oil: OIL });
    expect((await phone.sync()).ok).toBe(true);
    await laptop.sync();
    expect((await laptop.store.vehicles())[0]?.serviceIntervals).toEqual({ oil: OIL });
  });

  test('through a JSON backup round trip', async () => {
    const source = makeStore();
    const car = await source.addVehicle({ name: 'Civic' });
    const saved = await source.setServiceIntervals(car.id, { oil: OIL });

    const parsed = parseJsonBackup(toJsonBackup(await source.exportSnapshot()));
    expect(parsed.error).toBeNull();
    const restored = makeStore();
    await restored.importBackup(parsed.value!);
    expect(await restored.vehicles()).toEqual([saved]);
  });
});
