import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import { allowedUidsInRules, rulesEnvironment, signedIn } from '../../test/emulator';
import { draft, submitted } from '../../test/fixtures';
import { InMemoryRepository } from '../repository';
import type { FillUpRecord, PendingFillUpRecord, ServiceRecord, VehicleRecord } from '../records';
import { FuelTrackerStore } from '../store';
import type { Account } from '../sharing';
import { syncAll, type SharingSync } from '../shareSync';
import { InMemorySyncState } from '../syncState';
import { InMemoryShareLedger } from '../testing/inMemoryShareLedger';
import { InMemoryErasureMark } from '../testing/inMemoryErasure';
import { MonotonicClock } from '../syncClock';
import { eraseAccount } from '../erasure';
import { makeServiceDraft } from '../../domain/serviceDraft';
import { FirestoreRemoteStore } from './remoteStore';
import { FirestoreSharingRemote } from './sharingRemote';

/**
 * Deleting an account's data (#185), end to end against the real rules: the
 * real remotes, the real erasure, and a second device's `syncAll` following
 * the marker. The in-memory cases are in `../erasure.test.ts`.
 */

const [OWNER_UID, PARTNER_UID] = allowedUidsInRules();
const OWNER: Account = { uid: OWNER_UID!, name: 'Kyle', email: 'kyle@example.com', emailVerified: true };
const PARTNER: Account = { uid: PARTNER_UID!, name: 'Sam', email: 'sam@example.com', emailVerified: true };
const STRANGER = 'uid-that-is-not-on-the-allowlist';

/** Every collection the app writes under `users/{uid}`, but the marker's. */
const COLLECTIONS = ['vehicles', 'fillUps', 'pendingFillUps', 'services', 'memberships'] as const;

describe('erasing an account through the real rules (#185)', () => {
  let env: RulesTestEnvironment;

  beforeAll(async () => {
    env = await rulesEnvironment('fueltracker-erasure-e2e');
  });

  beforeEach(async () => {
    await env.clearFirestore();
  });

  afterAll(async () => {
    await env?.cleanup();
  });

  function firestoreOf(account: Account): Firestore {
    return signedIn(env, account.uid, {
      email: account.email,
      email_verified: account.emailVerified,
    }).firestore() as unknown as Firestore;
  }

  /** One device of one account, with the app's own remotes over the emulator. */
  function device(account: Account) {
    const db = firestoreOf(account);
    const store = new FuelTrackerStore(
      {
        vehicles: new InMemoryRepository<VehicleRecord>(),
        fillUps: new InMemoryRepository<FillUpRecord>(),
        pendingFillUps: new InMemoryRepository<PendingFillUpRecord>(),
        services: new InMemoryRepository<ServiceRecord>(),
      },
      new MonotonicClock(),
      account.uid,
    );
    const states = new Map<string, InMemorySyncState>();
    const sharing: SharingSync = {
      remote: new FirestoreSharingRemote(db, account),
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
    const own = FirestoreRemoteStore.over(db, account.uid);
    const ownState = new InMemorySyncState();
    const mark = new InMemoryErasureMark(0);
    return {
      store,
      sharing,
      own,
      sync: () => syncAll(store, own, sharing, ownState, { remote: own, mark }),
      erase: () => eraseAccount(own, sharing.remote),
    };
  }

  /** Everything under one account, read with the rules off: path → document ids. */
  async function everythingUnder(uid: string, carIds: readonly string[]): Promise<Record<string, string[]>> {
    const found: Record<string, string[]> = {};
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore() as unknown as Firestore;
      for (const name of [...COLLECTIONS, 'erasure']) {
        found[name] = (await getDocs(collection(db, 'users', uid, name))).docs.map((d) => d.id).sort();
      }
      for (const id of carIds) {
        found[`vehicles/${id}/members`] = (await getDocs(collection(db, 'users', uid, 'vehicles', id, 'members'))).docs
          .map((d) => d.id)
          .sort();
      }
    });
    return found;
  }

  async function service() {
    const made = makeServiceDraft({ now: null, date: new Date(2026, 0, 2), kind: 'oil', odometer: 10_100, cost: 40 });
    if (made === null) throw new Error('fixture service failed validation');
    return made;
  }

  test('nothing remains under the account but the marker; a car shared with it is left, and stays its owner’s', async () => {
    const owner = device(OWNER);
    const partner = device(PARTNER);

    // The owner's: a car shared with the partner, who logs on it; another
    // car with a fill-up, a deleted one, a service and a waiting submission;
    // and an invitation nobody has answered.
    const shared = await owner.store.addVehicle({ name: 'Civic' });
    const other = await owner.store.addVehicle({ name: 'Van' });
    await owner.store.addFillUp(draft({ odometer: 10_000 }), other.id);
    await owner.store.removeFillUp((await owner.store.addFillUp(draft({ odometer: 10_200 }), other.id)).id);
    await owner.store.addService(await service(), other.id);
    await submitted(owner.store, draft({ odometer: 10_300 }), other.id, 'A friend');
    expect((await owner.sync()).own.ok).toBe(true);
    await partner.sharing.remote.accept(await owner.sharing.remote.invite(shared, PARTNER.email));
    await owner.sharing.remote.invite(other, 'nobody@example.com');
    await partner.sync();
    await partner.store.addFillUp(draft({ odometer: 20_000 }), shared.id);
    expect((await partner.sync()).shares.synced).toHaveLength(1);

    // The partner's own car, shared with the owner, who logs on it too.
    const theirs = await partner.store.addVehicle({ name: 'Partner’s' });
    await partner.store.addFillUp(draft({ odometer: 30_000 }), theirs.id);
    await partner.sync();
    await owner.sharing.remote.accept(await partner.sharing.remote.invite(theirs, OWNER.email));
    await owner.sync();
    await owner.store.addFillUp(draft({ odometer: 30_500 }), theirs.id);
    expect((await owner.sync()).shares.synced).toHaveLength(1);

    // A membership no build can read — so none can leave it — goes too.
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore() as unknown as Firestore;
      await setDoc(doc(db, 'users', OWNER.uid, 'memberships', 'unreadable'), { ownerUid: '', vehicleId: '' });
    });

    await owner.erase();

    expect(await everythingUnder(OWNER.uid, [shared.id, other.id])).toEqual({
      vehicles: [],
      fillUps: [],
      pendingFillUps: [],
      services: [],
      memberships: [],
      erasure: ['marker'],
      [`vehicles/${shared.id}/members`]: [],
      [`vehicles/${other.id}/members`]: [],
    });
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore() as unknown as Firestore;
      const marker = (await getDoc(doc(db, 'users', OWNER.uid, 'erasure', 'marker'))).data();
      expect(Object.keys(marker ?? {})).toEqual(['erasedAt']);
      expect(marker?.['erasedAt']).toBeInstanceOf(Timestamp);
      const sent = await getDocs(query(collection(db, 'invites'), where('ownerUid', '==', OWNER.uid)));
      expect(sent.docs).toEqual([]);
    });
    // The partner's car is theirs: still there, with every fill-up on it —
    // the owner's included — but no longer the owner on its member list.
    const left = await everythingUnder(PARTNER.uid, [theirs.id]);
    expect(left['vehicles']).toEqual([theirs.id]);
    expect(left['fillUps']).toHaveLength(2);
    expect(left[`vehicles/${theirs.id}/members`]).toEqual([]);
  });

  test('another device of the account follows the marker, and a full read puts nothing back', async () => {
    const phone = device(OWNER);
    const laptop = device(OWNER);
    const car = await phone.store.addVehicle({ name: 'Civic' });
    await phone.store.addFillUp(draft({ odometer: 10_000 }), car.id);
    await phone.sync();
    await laptop.sync();
    expect(await laptop.store.fillUps(car.id)).toHaveLength(1);

    await phone.erase();
    const result = await laptop.sync();

    expect(result.erased).toBe(true);
    expect(result.own.ok).toBe(true);
    expect(await laptop.store.vehicles()).toEqual([]);
    expect(await everythingUnder(OWNER.uid, [car.id])).toMatchObject({ vehicles: [], fillUps: [] });
    // What is written after the erasure is the account's again.
    await laptop.store.addVehicle({ name: 'New start' });
    expect((await laptop.sync()).erased).toBe(false);
    expect((await everythingUnder(OWNER.uid, []))['vehicles']).toHaveLength(1);
  });

  describe('the marker', () => {
    const marker = (uid: string) => `users/${uid}/erasure/marker`;

    test('the owner writes it with the server’s time, and reads it', async () => {
      const db = signedIn(env, OWNER.uid).firestore();
      await assertSucceeds(setDoc(doc(db, marker(OWNER.uid)), { erasedAt: serverTimestamp() }));
      await assertSucceeds(setDoc(doc(db, marker(OWNER.uid)), { erasedAt: serverTimestamp() }));
      await assertSucceeds(getDoc(doc(db, marker(OWNER.uid))));
    });

    test('a time the client chose is refused: the marker is the server’s word', async () => {
      const db = signedIn(env, OWNER.uid).firestore();
      await assertFails(setDoc(doc(db, marker(OWNER.uid)), { erasedAt: Timestamp.fromMillis(Date.now()) }));
      await assertFails(setDoc(doc(db, marker(OWNER.uid)), { erasedAt: Date.now() }));
    });

    test('nothing else rides on it', async () => {
      const db = signedIn(env, OWNER.uid).firestore();
      await assertFails(setDoc(doc(db, marker(OWNER.uid)), { erasedAt: serverTimestamp(), note: 'hello' }));
      await assertFails(setDoc(doc(db, marker(OWNER.uid)), {}));
    });

    test('there is one, by name', async () => {
      const db = signedIn(env, OWNER.uid).firestore();
      await assertFails(setDoc(doc(db, `users/${OWNER.uid}/erasure/another`), { erasedAt: serverTimestamp() }));
    });

    test('it cannot be deleted, so an erasure cannot be undone from a client', async () => {
      const db = signedIn(env, OWNER.uid).firestore();
      await assertSucceeds(setDoc(doc(db, marker(OWNER.uid)), { erasedAt: serverTimestamp() }));
      await assertFails(deleteDoc(doc(db, marker(OWNER.uid))));
    });

    test('nobody else reads or writes it', async () => {
      for (const who of [PARTNER.uid, STRANGER]) {
        const db = signedIn(env, who).firestore();
        await assertFails(getDoc(doc(db, marker(OWNER.uid))));
        await assertFails(setDoc(doc(db, marker(OWNER.uid)), { erasedAt: serverTimestamp() }));
      }
    });

    test('an account off the allowlist cannot write its own', async () => {
      const db = signedIn(env, STRANGER).firestore();
      await assertFails(setDoc(doc(db, marker(STRANGER)), { erasedAt: serverTimestamp() }));
    });
  });

  describe('deleting outright', () => {
    /** The owner's car shared with the partner, and a fill-up the partner logged on it. */
    async function sharedCar() {
      const owner = device(OWNER);
      const partner = device(PARTNER);
      const car = await owner.store.addVehicle({ name: 'Civic' });
      await owner.store.addService(await service(), car.id);
      await owner.sync();
      await partner.sharing.remote.accept(await owner.sharing.remote.invite(car, PARTNER.email));
      await partner.sync();
      const fillUp = await partner.store.addFillUp(draft({ odometer: 20_000 }), car.id);
      await partner.sync();
      const raw = await owner.own.pull(null);
      const serviceId = (raw.services[0] as ServiceRecord).id;
      return { car, fillUp, serviceId };
    }

    test('the owner may delete every kind of document in their tree', async () => {
      const { car, fillUp, serviceId } = await sharedCar();
      const db = signedIn(env, OWNER.uid).firestore();
      await assertSucceeds(deleteDoc(doc(db, `users/${OWNER.uid}/fillUps/${fillUp.id}`)));
      await assertSucceeds(deleteDoc(doc(db, `users/${OWNER.uid}/services/${serviceId}`)));
      await assertSucceeds(deleteDoc(doc(db, `users/${OWNER.uid}/pendingFillUps/anything`)));
      await assertSucceeds(deleteDoc(doc(db, `users/${OWNER.uid}/vehicles/${car.id}`)));
    });

    test('a member may not: their edits and deletions stay tombstones', async () => {
      const { car, fillUp, serviceId } = await sharedCar();
      const db = signedIn(env, PARTNER.uid, { email: PARTNER.email, email_verified: true }).firestore();
      await assertFails(deleteDoc(doc(db, `users/${OWNER.uid}/fillUps/${fillUp.id}`)));
      await assertFails(deleteDoc(doc(db, `users/${OWNER.uid}/services/${serviceId}`)));
      await assertFails(deleteDoc(doc(db, `users/${OWNER.uid}/vehicles/${car.id}`)));
    });

    test('nor may anybody else', async () => {
      const { car, fillUp } = await sharedCar();
      const db = signedIn(env, STRANGER).firestore();
      await assertFails(deleteDoc(doc(db, `users/${OWNER.uid}/fillUps/${fillUp.id}`)));
      await assertFails(deleteDoc(doc(db, `users/${OWNER.uid}/vehicles/${car.id}`)));
      await assertFails(deleteDoc(doc(db, `users/${OWNER.uid}/pendingFillUps/anything`)));
    });
  });
});
