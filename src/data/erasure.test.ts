import { describe, expect, test } from 'vitest';
import { draft, submitted } from '../test/fixtures';
import { InMemoryRepository } from './repository';
import type { FillUpRecord, PendingFillUpRecord, ServiceRecord, VehicleRecord } from './records';
import { FuelTrackerStore } from './store';
import type { Account } from './sharing';
import { shareStateKey, syncAll, type SharingSync } from './shareSync';
import { InMemorySyncState } from './syncState';
import { InMemorySharingWorld } from './testing/inMemorySharing';
import { InMemoryShareLedger } from './testing/inMemoryShareLedger';
import { InMemoryErasureMark } from './testing/inMemoryErasure';
import { MonotonicClock } from './syncClock';
import { eraseAccount, parseErasure, type ErasureRemote } from './erasure';
import { Refused } from './sharing';

/**
 * Deleting an account's data (#185): the account's side, and how every other
 * device follows the erasure marker instead of putting the data back.
 */

const OWNER: Account = { uid: 'owner', name: 'Kyle', email: 'kyle@example.com', emailVerified: true };
const PARTNER: Account = { uid: 'partner', name: 'Sam', email: 'sam@example.com', emailVerified: true };

/** One device of one account: its store, sharing state and erasure mark. */
function device(world: InMemorySharingWorld, account: Account, since = 0) {
  const clock = new MonotonicClock();
  const store = new FuelTrackerStore(
    {
      vehicles: new InMemoryRepository<VehicleRecord>(),
      fillUps: new InMemoryRepository<FillUpRecord>(),
      pendingFillUps: new InMemoryRepository<PendingFillUpRecord>(),
      services: new InMemoryRepository<ServiceRecord>(),
    },
    clock,
    account.uid,
  );
  const states = new Map<string, InMemorySyncState>();
  const sharing: SharingSync = {
    remote: world.sharingFor(account),
    stateFor: (key) => {
      const state = states.get(key) ?? new InMemorySyncState();
      states.set(key, state);
      return state;
    },
    forgetState: async (key) => {
      states.delete(key);
    },
    ledger: new InMemoryShareLedger(),
  };
  const ownState = new InMemorySyncState();
  const mark = new InMemoryErasureMark(since);
  const remote = world.remoteFor(account.uid);
  return {
    store,
    sharing,
    states,
    ownState,
    mark,
    remote,
    sync: () => syncAll(store, remote, sharing, ownState, { remote, mark }),
    erase: () => eraseAccount(remote, sharing.remote),
  };
}

async function treeOf(world: InMemorySharingWorld, uid: string) {
  const raw = await world.remoteFor(uid).pull(null);
  return {
    vehicles: raw.vehicles.length,
    fillUps: raw.fillUps.length,
    pendingFillUps: raw.pendingFillUps.length,
    services: raw.services.length,
  };
}

const EMPTY = { vehicles: 0, fillUps: 0, pendingFillUps: 0, services: 0 };

async function service(odometer: number) {
  const { makeServiceDraft } = await import('../domain/serviceDraft');
  const made = makeServiceDraft({ now: null, date: new Date(2026, 0, 2), kind: 'oil', odometer, cost: 40 });
  if (made === null) throw new Error('fixture service failed validation');
  return made;
}

describe('the marker, as read from the account', () => {
  test('no marker: never erased', () => {
    expect(parseErasure(null)).toBeNull();
    expect(parseErasure(undefined)).toBeNull();
  });

  test('a marker is its time', () => {
    expect(parseErasure({ erasedAt: 1_765_000_000_000 })).toBe(1_765_000_000_000);
  });

  test.each([
    ['a string time', { erasedAt: '1765000000000' }],
    ['no time', {}],
    ['NaN', { erasedAt: Number.NaN }],
    ['infinity', { erasedAt: Number.POSITIVE_INFINITY }],
    ['zero', { erasedAt: 0 }],
    ['a time before 1970', { erasedAt: -5 }],
    ['a field more', { erasedAt: 5, note: 'x' }],
    ['an array', [5]],
    ['a number alone', 5],
  ])('%s is not a marker, and is not read as "never erased"', (_name, raw) => {
    expect(parseErasure(raw)).toBe('invalid');
  });
});

describe('erasing the account', () => {
  test('leaves nothing in the account’s own tree but the marker', async () => {
    const world = new InMemorySharingWorld();
    const owner = device(world, OWNER);
    const car = await owner.store.addVehicle({ name: 'Civic' });
    await owner.store.addFillUp(draft({ odometer: 10_000 }), car.id);
    await owner.store.addService(await service(10_100), car.id);
    await owner.store.removeFillUp((await owner.store.addFillUp(draft({ odometer: 10_300 }), car.id)).id);
    await owner.sync();
    expect((await treeOf(world, OWNER.uid)).fillUps).toBe(2);

    await owner.erase();

    expect(await treeOf(world, OWNER.uid)).toEqual(EMPTY);
    expect(parseErasure(await owner.remote.readErasure())).toEqual(expect.any(Number));
  });

  test('writes the marker before it deletes anything, so no other device pushes into a half-empty tree', async () => {
    const calls: string[] = [];
    const remote: ErasureRemote = {
      readErasure: async () => null,
      markErased: async () => void calls.push('mark'),
      deleteTree: async () => void calls.push('delete'),
    };
    await eraseAccount(remote, null);
    expect(calls).toEqual(['mark', 'delete']);
  });

  test('a marker that cannot be written deletes nothing', async () => {
    let deleted = false;
    const remote: ErasureRemote = {
      readErasure: async () => null,
      markErased: async () => {
        throw new Error('offline');
      },
      deleteTree: async () => {
        deleted = true;
      },
    };
    await expect(eraseAccount(remote, null)).rejects.toThrow('offline');
    expect(deleted).toBe(false);
  });

  test('a car of yours that is shared stops being shared: its members and invitations go', async () => {
    const world = new InMemorySharingWorld();
    const owner = device(world, OWNER);
    const partner = device(world, PARTNER);
    const car = await owner.store.addVehicle({ name: 'Civic' });
    await owner.sync();
    await partner.sharing.remote.accept(await owner.sharing.remote.invite(car, PARTNER.email));
    const other = await owner.store.addVehicle({ name: 'Van' });
    await owner.sync();
    await owner.sharing.remote.invite(other, 'someone@example.com');

    await owner.erase();

    expect(world.isMember(OWNER.uid, car.id, PARTNER.uid)).toBe(false);
    expect([...world.invites.values()].filter((invite) => invite.ownerUid === OWNER.uid)).toEqual([]);
    // The partner's next sync forgets the car, as for any share that ended.
    const after = await partner.sync();
    expect(after.shares.ended.map((m) => m.vehicleId)).toEqual([car.id]);
    expect(await partner.store.vehicles()).toEqual([]);
  });

  test('a car shared with you is left: you stop being its member, and its owner keeps it whole', async () => {
    const world = new InMemorySharingWorld();
    const owner = device(world, OWNER);
    const partner = device(world, PARTNER);
    const car = await owner.store.addVehicle({ name: 'Civic' });
    await owner.store.addFillUp(draft({ odometer: 10_000 }), car.id);
    await owner.sync();
    await partner.sharing.remote.accept(await owner.sharing.remote.invite(car, PARTNER.email));
    await partner.sync();
    // The partner logs a fill-up on the owner's car: it is the owner's data.
    await partner.store.addFillUp(draft({ odometer: 10_400 }), car.id);
    await partner.sync();

    await partner.erase();

    expect(world.isMember(OWNER.uid, car.id, PARTNER.uid)).toBe(false);
    expect(await partner.sharing.remote.memberships()).toEqual([]);
    expect(await treeOf(world, OWNER.uid)).toEqual({ ...EMPTY, vehicles: 1, fillUps: 2 });
  });

  test('erasing again finishes an erasure that stopped part way', async () => {
    const world = new InMemorySharingWorld();
    const owner = device(world, OWNER);
    await owner.store.addVehicle({ name: 'Civic' });
    await owner.sync();
    owner.remote.failDeleteTree = true;
    await expect(owner.erase()).rejects.toThrow();
    owner.remote.failDeleteTree = false;
    await owner.erase();
    expect(await treeOf(world, OWNER.uid)).toEqual(EMPTY);
  });
});

describe('another device follows the erasure', () => {
  /** The owner's data on two devices; then one of them erases the account. */
  async function erasedOnPhone() {
    const world = new InMemorySharingWorld();
    const phone = device(world, OWNER);
    const laptop = device(world, OWNER);
    const car = await phone.store.addVehicle({ name: 'Civic' });
    await phone.store.addFillUp(draft({ odometer: 10_000 }), car.id);
    await phone.store.addService(await service(10_100), car.id);
    await submitted(phone.store, draft({ odometer: 10_200 }), car.id, 'A friend');
    await phone.sync();
    await laptop.sync();
    expect(await laptop.store.fillUps(car.id)).toHaveLength(1);
    expect(await laptop.store.services(car.id)).toHaveLength(1);
    expect(await laptop.store.pendingFillUps()).toHaveLength(1);
    // Later than either device's data began.
    world.remoteFor(OWNER.uid).now = () => 5_000;
    await phone.erase();
    return { world, phone, laptop, car };
  }

  test('a device whose data began before the erasure empties itself instead of putting the data back', async () => {
    const { world, laptop } = await erasedOnPhone();

    const result = await laptop.sync();

    expect(result.erased).toBe(true);
    expect(result.own.ok).toBe(true);
    expect(await laptop.store.vehicles()).toEqual([]);
    expect(await laptop.store.exportSnapshot()).toEqual({
      vehicles: [],
      fillUps: [],
      pendingFillUps: [],
      services: [],
    });
    expect(await treeOf(world, OWNER.uid)).toEqual(EMPTY);
  });

  test('even after a full read, which would otherwise send every row the account no longer holds', async () => {
    const { world, laptop } = await erasedOnPhone();
    // Forget the cursor, as a weekly full reconcile does.
    laptop.ownState.clear();
    await laptop.sync();
    expect(await treeOf(world, OWNER.uid)).toEqual(EMPTY);
  });

  test('it follows once: what is written after it is kept and synced', async () => {
    const { world, laptop } = await erasedOnPhone();
    await laptop.sync();
    const fresh = await laptop.store.addVehicle({ name: 'New start' });
    const again = await laptop.sync();
    expect(again.erased).toBe(false);
    expect((await laptop.store.vehicles()).map((v) => v.id)).toEqual([fresh.id]);
    expect(await treeOf(world, OWNER.uid)).toEqual({ ...EMPTY, vehicles: 1 });
    expect(laptop.mark.since).toBe(5_000);
  });

  test('a database begun after the erasure is left alone, data entered before its first sync included', async () => {
    const { world } = await erasedOnPhone();
    const tablet = device(world, OWNER, 6_000);
    const car = await tablet.store.addVehicle({ name: 'Offline first' });
    const result = await tablet.sync();
    expect(result.erased).toBe(false);
    expect((await tablet.store.vehicles()).map((v) => v.id)).toEqual([car.id]);
    expect(await treeOf(world, OWNER.uid)).toEqual({ ...EMPTY, vehicles: 1 });
  });

  test('its sync cursors and shared cars go with the rows', async () => {
    const world = new InMemorySharingWorld();
    const friend: Account = { uid: 'friend', name: 'Ann', email: 'ann@example.com', emailVerified: true };
    const theirs = device(world, friend);
    const phone = device(world, OWNER);
    const laptop = device(world, OWNER);
    const car = await theirs.store.addVehicle({ name: 'Ann’s' });
    await theirs.sync();
    await phone.sharing.remote.accept(await theirs.sharing.remote.invite(car, OWNER.email));
    await laptop.sync();
    expect(await laptop.sharing.ledger.load()).toHaveLength(1);
    expect(laptop.states.has(shareStateKey({ ownerUid: friend.uid, vehicleId: car.id }))).toBe(true);
    world.remoteFor(OWNER.uid).now = () => 5_000;

    await phone.erase();
    const result = await laptop.sync();

    expect(result.erased).toBe(true);
    // The share ended with the erasure, so it is forgotten as any ended share is.
    expect(await laptop.sharing.ledger.load()).toEqual([]);
    expect(laptop.states.has(shareStateKey({ ownerUid: friend.uid, vehicleId: car.id }))).toBe(false);
    expect(await laptop.store.vehicles()).toEqual([]);
    // The account's own cursor was forgotten: the sync after the erasure read in full.
    expect(laptop.remote.pullLog.at(-1)?.since).toBeNull();
    // The friend's car is theirs, untouched.
    expect(await treeOf(world, friend.uid)).toEqual({ ...EMPTY, vehicles: 1 });
  });

  test('an emptying that fails part way is done again on the next sync, not recorded as done', async () => {
    const { laptop } = await erasedOnPhone();
    const clear = laptop.ownState.clear.bind(laptop.ownState);
    laptop.ownState.clear = () => Promise.reject(new Error('storage refused'));
    expect((await laptop.sync()).own).toMatchObject({ ok: false, problem: 'erasure-unsettled' });
    expect(laptop.mark.since).toBe(0);
    laptop.ownState.clear = clear;
    const again = await laptop.sync();
    expect(again.erased).toBe(true);
    expect(laptop.mark.since).toBe(5_000);
  });

  test('a car still shared with the account after the emptying is read again in full', async () => {
    // An erasure that stopped after its marker, before it left the shares.
    const world = new InMemorySharingWorld();
    const friend: Account = { uid: 'friend', name: 'Ann', email: 'ann@example.com', emailVerified: true };
    const theirs = device(world, friend);
    const laptop = device(world, OWNER);
    const car = await theirs.store.addVehicle({ name: 'Ann’s' });
    await theirs.store.addFillUp(draft({ odometer: 1_000 }), car.id);
    await theirs.sync();
    await laptop.sharing.remote.accept(await theirs.sharing.remote.invite(car, OWNER.email));
    await laptop.sync();
    expect(await laptop.store.fillUps(car.id)).toHaveLength(1);
    world.remoteFor(OWNER.uid).now = () => 5_000;
    await world.remoteFor(OWNER.uid).markErased();

    const result = await laptop.sync();

    expect(result.erased).toBe(true);
    expect(result.shares.synced.map((m) => m.vehicleId)).toEqual([car.id]);
    expect(await laptop.store.fillUps(car.id)).toHaveLength(1);
  });

  test('a marker that cannot be read stops the sync: nothing is pushed, nothing is emptied', async () => {
    const { world, laptop, car } = await erasedOnPhone();
    world.remoteFor(OWNER.uid).failErasureRead = true;
    const result = await laptop.sync();
    expect(result.own).toMatchObject({ ok: false, kind: 'unreachable', problem: 'pull-failed' });
    expect(await laptop.store.fillUps(car.id)).toHaveLength(1);
    expect(await treeOf(world, OWNER.uid)).toEqual(EMPTY);
  });

  test('a refused marker read is a refusal, as a refused pull is', async () => {
    const { world, laptop } = await erasedOnPhone();
    world.remoteFor(OWNER.uid).failErasureRead = new Refused('read the marker');
    const result = await laptop.sync();
    expect(result.own).toMatchObject({ ok: false, kind: 'refused' });
  });

  test('a marker that is not one fails closed: nothing is pushed, nothing is emptied', async () => {
    const { world, laptop, car } = await erasedOnPhone();
    world.remoteFor(OWNER.uid).marker = { erasedAt: 'soon' };
    const result = await laptop.sync();
    expect(result.own).toMatchObject({ ok: false, kind: 'unreachable', problem: 'erasure-unsettled' });
    expect(await laptop.store.fillUps(car.id)).toHaveLength(1);
    expect(await treeOf(world, OWNER.uid)).toEqual(EMPTY);
  });

  test('a mark that cannot be read fails closed too', async () => {
    const { world, laptop, car } = await erasedOnPhone();
    laptop.mark.failLoad = true;
    const result = await laptop.sync();
    expect(result.own).toMatchObject({ ok: false, problem: 'erasure-unsettled' });
    expect(await laptop.store.fillUps(car.id)).toHaveLength(1);
    expect(await treeOf(world, OWNER.uid)).toEqual(EMPTY);
  });

  test('with no marker, nothing changes', async () => {
    const world = new InMemorySharingWorld();
    const laptop = device(world, OWNER);
    const car = await laptop.store.addVehicle({ name: 'Civic' });
    const result = await laptop.sync();
    expect(result.erased).toBe(false);
    expect((await laptop.store.vehicles()).map((v) => v.id)).toEqual([car.id]);
  });

  test('a database from before #185, which has no mark, counts as older than any marker', async () => {
    const { laptop } = await erasedOnPhone();
    expect(laptop.mark.since).toBe(0);
    expect((await laptop.sync()).erased).toBe(true);
  });
});
