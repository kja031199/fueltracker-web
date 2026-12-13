import { describe, expect, test } from 'vitest';
import { makeServiceDraft } from '../domain/serviceDraft';
import type { ServiceDraft, ServiceDraftInput } from '../domain/serviceDraft';
import { makeStore } from '../test/fixtures';
import { SCHEMA_VERSION, type ServiceRecord } from './records';
import { validateSnapshot } from './recordValidation';
import type { RawSnapshot } from './remote';
import { excluding, onlyEntriesOf } from './shareSync';
import { syncOnce } from './sync';
import { InMemorySyncState, parseCursor } from './syncState';
import { InMemoryRemoteStore } from './testing/inMemoryRemote';
import { MonotonicClock } from './syncClock';

/**
 * Service records through sync (#6, part 3): a service logged on one device
 * reaches the account and every other device, deletions travel as
 * tombstones, and what the account holds is decoded like every other row.
 * A shared car's services stay in its owner's tree, and travel to and from
 * its members through that car's own sync (part 3b).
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
  notes: '',
  receiptImageData: null,
  enteredBy: 'uid-owner',
};

/** Two devices of one account, each with its own clock and cursor. */
function devices() {
  const remote = new InMemoryRemoteStore();
  const make = () => {
    const clock = new MonotonicClock();
    const store = makeStore({ author: 'uid-owner', clock });
    const state = new InMemorySyncState();
    return { store, sync: () => syncOnce(store, remote, state) };
  };
  return { remote, phone: make(), laptop: make() };
}

describe('services sync like fill-ups (#6)', () => {
  test('a service logged on one device reaches the account and the other device', async () => {
    const { remote, phone, laptop } = devices();
    const car = await phone.store.addVehicle({ name: 'Civic' });
    const added = await phone.store.addService(service({ receiptImageData: new Uint8Array([7, 8]) }), car.id);
    const pushed = await phone.sync();
    expect(pushed.ok).toBe(true);
    expect(((await remote.pull(null)).services as ServiceRecord[]).map((row) => row.id)).toEqual([added.id]);

    const pulled = await laptop.sync();
    expect(pulled.ok && pulled.outcome.pulled.servicesWritten).toBe(1);
    const [row] = await laptop.store.services(car.id);
    expect(row).toMatchObject({ id: added.id, kind: 'oil', cost: 79.5, enteredBy: 'uid-owner', hasReceipt: true });
  });

  test('an edit and a deletion travel too, the deletion as a thin tombstone', async () => {
    const { remote, phone, laptop } = devices();
    const car = await phone.store.addVehicle({ name: 'Civic' });
    const added = await phone.store.addService(service(), car.id);
    await phone.sync();
    await laptop.sync();

    await laptop.store.updateService(added.id, service({ cost: 90 }));
    await laptop.sync();
    await phone.sync();
    expect((await phone.store.services(car.id))[0]?.cost).toBe(90);

    await phone.store.removeService(added.id);
    await phone.sync();
    await laptop.sync();
    expect(await laptop.store.services(car.id)).toEqual([]);
    const [dead] = (await remote.pull(null)).services as ServiceRecord[];
    expect(dead).toMatchObject({ id: added.id, notes: '', shop: '', receiptImageData: null });
    expect(dead?.deletedAt).not.toBeNull();
  });

  test('a second sync with nothing new sends no service again', async () => {
    const { phone } = devices();
    const car = await phone.store.addVehicle({ name: 'Civic' });
    await phone.store.addService(service(), car.id);
    await phone.sync();
    const again = await phone.sync();
    expect(again.ok && again.outcome.pushed.written).toBe(0);
  });

  test('an incoming service never removes a receipt this device holds', async () => {
    const { remote, phone, laptop } = devices();
    remote.receiptByteLimit = 4;
    const car = await phone.store.addVehicle({ name: 'Civic' });
    const added = await phone.store.addService(service({ receiptImageData: new Uint8Array(16) }), car.id);
    const first = await phone.sync();
    expect(first.ok && first.outcome.pushed.receiptsOmitted).toBe(1);
    await laptop.sync();
    await laptop.store.updateService(added.id, service({ cost: 1 }));
    await laptop.sync();
    await phone.sync();
    const [row] = await phone.store.services(car.id);
    expect(row).toMatchObject({ cost: 1, hasReceipt: true });
  });

  test('a service the account holds in a newer schema is left alone', async () => {
    const { remote, phone } = devices();
    await remote.push({
      vehicles: [],
      fillUps: [],
      pendingFillUps: [],
      services: [{ ...ROW, schemaVersion: SCHEMA_VERSION + 1 }],
    });
    const result = await phone.sync();
    expect(result.ok && result.outcome.skippedNewerSchema).toBe(1);
    expect(result.ok && result.outcome.pulled.servicesWritten).toBe(0);
  });
});

describe('services from the account are untrusted (#6)', () => {
  const raw = (services: unknown[]): RawSnapshot => ({ vehicles: [], fillUps: [], pendingFillUps: [], services });

  test.each([
    ['a NaN cost', { ...ROW, cost: Number.NaN }],
    ['an unknown kind', { ...ROW, kind: 'tune-up' }],
    ['a string date', { ...ROW, date: '2026-03-01' }],
    ['no vehicle', { ...ROW, vehicleId: undefined }],
    ['not an object', 'oil change'],
  ])('%s is refused before anything else sees it', (_name, row) => {
    const { snapshot, rejected } = validateSnapshot(raw([row]));
    expect(snapshot.services).toEqual([]);
    expect(rejected).toHaveLength(1);
  });

  test('a well-formed one passes', () => {
    expect(validateSnapshot(raw([ROW])).snapshot.services).toEqual([ROW]);
  });

  test('a negative cost pulled from the account is rejected at the write gate, not stored', async () => {
    const { remote, phone } = devices();
    await remote.push({ vehicles: [], fillUps: [], pendingFillUps: [], services: [{ ...ROW, cost: -5 }] });
    const result = await phone.sync();
    expect(result.ok && result.outcome.pulled.servicesWritten).toBe(0);
    expect(result.ok && result.outcome.pulled.rejected).toHaveLength(1);
  });
});

describe('a cursor saved before services synced (#6)', () => {
  test('is still read, with services read in full', () => {
    const cursor = parseCursor({
      version: 2,
      schemaVersion: SCHEMA_VERSION,
      fullPulledAt: 1,
      highWater: { vehicles: 5, fillUps: 6, pendingFillUps: null },
    });
    expect(cursor?.highWater).toEqual({ vehicles: 5, fillUps: 6, pendingFillUps: null, services: null });
  });

  test('a cursor missing any older collection’s mark is still discarded', () => {
    const cursor = parseCursor({
      version: 2,
      schemaVersion: SCHEMA_VERSION,
      fullPulledAt: 1,
      highWater: { fillUps: 6, pendingFillUps: null, services: 7 },
    });
    expect(cursor).toBeNull();
  });

  test('a services mark that is not a number still discards the cursor', () => {
    const cursor = parseCursor({
      version: 2,
      schemaVersion: SCHEMA_VERSION,
      fullPulledAt: 1,
      highWater: { vehicles: 5, fillUps: 6, pendingFillUps: null, services: 'soon' },
    });
    expect(cursor).toBeNull();
  });
});

describe('a shared car’s services stay in the owner’s tree (#6, #66)', () => {
  test('the account’s own sync leaves out a shared car’s services', () => {
    const scope = excluding(new Set(['shared']));
    expect(scope('services', { id: 's', vehicleId: 'shared' })).toBe(false);
    expect(scope('services', { id: 's', vehicleId: 'mine' })).toBe(true);
  });

  test('a shared car’s sync carries its services, and no other car’s', () => {
    expect(onlyEntriesOf('shared')('services', { id: 's', vehicleId: 'shared' })).toBe(true);
    expect(onlyEntriesOf('shared')('services', { id: 's', vehicleId: 'other' })).toBe(false);
    expect(onlyEntriesOf('shared')('services', { id: 's' })).toBe(false);
  });
});
