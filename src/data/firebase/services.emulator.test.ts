/**
 * The `services` collection against the real `firestore.rules` (#6, part 3).
 *
 * The owner reads and writes their services, in the shape the app writes
 * them. A member of a shared car reads that car's services and writes them
 * the way they write its fill-ups (part 3b): a new one under their own uid,
 * an edit that neither moves it nor renames who entered it. Nobody else —
 * a stranger, or another allowlisted account — reads or writes any.
 *
 * Run with `npm run test:rules` (see `rules.emulator.test.ts`).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  Bytes,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { makeStore } from '../../test/fixtures';
import { allowedUidsInRules, rulesEnvironment, signedIn } from '../../test/emulator';
import { makeServiceDraft } from '../../domain/serviceDraft';
import type { ServiceRecord, VehicleRecord } from '../records';
import { syncOnce } from '../sync';
import { InMemorySyncState } from '../syncState';
import { FirestoreRemoteStore } from './remoteStore';

const ALLOWED = allowedUidsInRules();
const OWNER = ALLOWED[0]!;
const PARTNER = ALLOWED[1]!;
const STRANGER = 'uid-that-is-not-on-the-allowlist';
const PARTNER_EMAIL = 'partner@example.com';

/** A service and its car, built by the app's own store, so the rules see exactly what it writes. */
async function records(): Promise<{ vehicle: VehicleRecord; service: ServiceRecord; tombstone: ServiceRecord }> {
  const store = makeStore({ author: OWNER });
  const vehicle = await store.addVehicle({ name: 'Civic' });
  const draft = makeServiceDraft({
    now: null,
    date: new Date(1_772_000_000_000),
    kind: 'repair',
    odometer: 12_000,
    title: 'Water pump',
    cost: 640,
    shop: 'Garage',
    notes: 'under warranty',
    receiptImageData: new Uint8Array([1, 2, 3]),
  });
  if (draft === null) throw new Error('fixture service draft failed validation');
  const service = await store.addService(draft, vehicle.id);
  const doomed = await store.addService(draft, vehicle.id);
  await store.removeService(doomed.id);
  const tombstone = (await store.exportSnapshot()).services.find((row) => row.id === doomed.id);
  if (tombstone === undefined) throw new Error('fixture tombstone missing');
  return { vehicle, service, tombstone };
}

/** As the remote writes it: receipt as `Bytes`, stamped by the server. */
function forWire(row: ServiceRecord, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const bytes = row.receiptImageData;
  return {
    ...row,
    receiptImageData: bytes === null ? null : Bytes.fromUint8Array(bytes),
    syncedAt: serverTimestamp(),
    ...overrides,
  };
}

describe('services (#6)', () => {
  let env: RulesTestEnvironment;
  const as = (uid: string, email = `${uid}@example.com`) =>
    signedIn(env, uid, { email, email_verified: true }).firestore();
  const at = (db: ReturnType<typeof as>, id: string) => doc(db, `users/${OWNER}/services/${id}`);

  beforeAll(async () => {
    env = await rulesEnvironment('fueltracker-services-test');
  });

  beforeEach(async () => {
    await env.clearFirestore();
  });

  afterAll(async () => {
    await env?.cleanup();
  });

  it('accepts a service exactly as the app writes it, and its tombstone', async () => {
    const { service, tombstone } = await records();
    await assertSucceeds(setDoc(at(as(OWNER), service.id), forWire(service)));
    await assertSucceeds(setDoc(at(as(OWNER), tombstone.id), forWire(tombstone)));
  });

  it('accepts one with no odometer reading, nobody named, and no receipt', async () => {
    const { service } = await records();
    await assertSucceeds(
      setDoc(at(as(OWNER), service.id), forWire(service, { odometer: null, enteredBy: null, receiptImageData: null })),
    );
  });

  it('lets the owner read their services', async () => {
    await assertSucceeds(getDoc(at(as(OWNER), 's1')));
  });

  it.each([
    ['a stranger', STRANGER],
    ['another allowlisted account', PARTNER],
  ])('refuses %s, reading or writing', async (_who, uid) => {
    const { service } = await records();
    await assertFails(getDoc(at(as(uid), service.id)));
    await assertFails(setDoc(at(as(uid), service.id), forWire(service)));
  });

  /** The owner's car, shared with the partner, who has joined: returns the partner's view. */
  async function shared(vehicle: VehicleRecord): Promise<ReturnType<typeof as>> {
    const car = { ...vehicle, syncedAt: serverTimestamp() };
    await assertSucceeds(setDoc(doc(as(OWNER), `users/${OWNER}/vehicles/${vehicle.id}`), car));
    const invite = `${OWNER}__${vehicle.id}__${PARTNER_EMAIL}`;
    await assertSucceeds(
      setDoc(doc(as(OWNER), `invites/${invite}`), {
        ownerUid: OWNER,
        vehicleId: vehicle.id,
        email: PARTNER_EMAIL,
        ownerName: 'Owner',
        vehicleName: 'Civic',
        createdAt: 1,
      }),
    );
    const partner = as(PARTNER, PARTNER_EMAIL);
    const join = writeBatch(partner);
    join.set(doc(partner, `users/${OWNER}/vehicles/${vehicle.id}/members/${PARTNER}`), {
      uid: PARTNER,
      name: 'Partner',
      email: PARTNER_EMAIL,
      joinedAt: 1,
    });
    join.delete(doc(partner, `invites/${invite}`));
    await assertSucceeds(join.commit());
    return partner;
  }

  /** A second car of the owner's, not shared. */
  async function privateCar(vehicle: VehicleRecord): Promise<string> {
    const id = `${vehicle.id}-private`;
    await assertSucceeds(
      setDoc(doc(as(OWNER), `users/${OWNER}/vehicles/${id}`), { ...vehicle, id, syncedAt: serverTimestamp() }),
    );
    return id;
  }

  describe('a member of the shared car (part 3b)', () => {
    it('reads its services, by the query a member’s sync makes', async () => {
      const { vehicle, service } = await records();
      const partner = await shared(vehicle);
      await assertSucceeds(setDoc(at(as(OWNER), service.id), forWire(service)));
      await assertSucceeds(getDoc(at(partner, service.id)));
      const services = collection(partner, `users/${OWNER}/services`);
      await assertSucceeds(getDocs(query(services, where('vehicleId', '==', vehicle.id))));
      // The whole collection is the owner's other cars too.
      await assertFails(getDocs(services));
    });

    it('logs one under their own uid, and edits and deletes it', async () => {
      const { vehicle, service, tombstone } = await records();
      const partner = await shared(vehicle);
      const theirs = forWire(service, { id: 'theirs', enteredBy: PARTNER });
      await assertSucceeds(setDoc(at(partner, 'theirs'), theirs));
      await assertSucceeds(setDoc(at(partner, 'theirs'), { ...theirs, cost: 12, updatedAt: service.updatedAt + 1 }));
      await assertSucceeds(
        setDoc(
          at(partner, 'theirs'),
          forWire(tombstone, { id: 'theirs', enteredBy: PARTNER, updatedAt: service.updatedAt + 2 }),
        ),
      );
    });

    it('edits the owner’s service, keeping who entered it', async () => {
      const { vehicle, service } = await records();
      const partner = await shared(vehicle);
      await assertSucceeds(setDoc(at(as(OWNER), service.id), forWire(service)));
      await assertSucceeds(
        setDoc(at(partner, service.id), forWire(service, { cost: 1, updatedAt: service.updatedAt + 1 })),
      );
    });

    it.each([
      ['under the owner’s uid', { enteredBy: OWNER }],
      ['under nobody’s', { enteredBy: null }],
      ['in a bad shape', { kind: 'tune-up' }],
    ])('refuses a new one %s', async (_what, overrides) => {
      const { vehicle, service } = await records();
      const partner = await shared(vehicle);
      await assertFails(
        setDoc(at(partner, 'theirs'), forWire(service, { id: 'theirs', enteredBy: PARTNER, ...overrides })),
      );
    });

    // #191: the edit's shape check was the one member clause no mutation
    // reached; a new service in a bad shape was refused, an edit never tried.
    it('refuses an edit in a bad shape', async () => {
      const { vehicle, service } = await records();
      const partner = await shared(vehicle);
      await assertSucceeds(setDoc(at(as(OWNER), service.id), forWire(service)));
      await assertFails(
        setDoc(at(partner, service.id), forWire(service, { kind: 'tune-up', updatedAt: service.updatedAt + 1 })),
      );
    });

    it('refuses one on a car they are not a member of, reading or writing', async () => {
      const { vehicle, service } = await records();
      const partner = await shared(vehicle);
      const other = await privateCar(vehicle);
      await assertSucceeds(setDoc(at(as(OWNER), 'private'), forWire(service, { id: 'private', vehicleId: other })));
      await assertFails(getDoc(at(partner, 'private')));
      await assertFails(
        setDoc(at(partner, 'theirs'), forWire(service, { id: 'theirs', vehicleId: other, enteredBy: PARTNER })),
      );
    });

    it('refuses an edit that renames who entered it, or moves it to another car', async () => {
      const { vehicle, service } = await records();
      const partner = await shared(vehicle);
      const other = await privateCar(vehicle);
      await assertSucceeds(setDoc(at(as(OWNER), service.id), forWire(service)));
      const later = { updatedAt: service.updatedAt + 1 };
      await assertFails(setDoc(at(partner, service.id), forWire(service, { ...later, enteredBy: PARTNER })));
      await assertFails(setDoc(at(partner, service.id), forWire(service, { ...later, vehicleId: other })));
      // Nor a service of the private car moved onto the shared one.
      await assertSucceeds(setDoc(at(as(OWNER), 'private'), forWire(service, { id: 'private', vehicleId: other })));
      await assertFails(setDoc(at(partner, 'private'), forWire(service, { ...later, id: 'private' })));
    });

    it('may stamp one only a day ahead, so the owner can always outbid it (#188)', async () => {
      const { vehicle, service } = await records();
      const partner = await shared(vehicle);
      const day = 24 * 60 * 60 * 1000;
      await assertFails(
        setDoc(
          at(partner, 'theirs'),
          forWire(service, { id: 'theirs', enteredBy: PARTNER, updatedAt: Date.now() + 2 * day }),
        ),
      );
      await assertSucceeds(setDoc(at(as(OWNER), service.id), forWire(service)));
      await assertFails(
        setDoc(at(partner, service.id), forWire(service, { cost: 1, updatedAt: Date.now() + 2 * day })),
      );
      const furthest = Date.now() + day - 60_000;
      await assertSucceeds(setDoc(at(partner, service.id), forWire(service, { cost: 1, updatedAt: furthest })));
      await assertSucceeds(setDoc(at(as(OWNER), service.id), forWire(service, { cost: 2, updatedAt: furthest + 1 })));
    });

    it('is refused once removed', async () => {
      const { vehicle, service } = await records();
      const partner = await shared(vehicle);
      await assertSucceeds(setDoc(at(as(OWNER), service.id), forWire(service)));
      await assertSucceeds(deleteDoc(doc(as(OWNER), `users/${OWNER}/vehicles/${vehicle.id}/members/${PARTNER}`)));
      await assertFails(getDoc(at(partner, service.id)));
      await assertFails(setDoc(at(partner, 'theirs'), forWire(service, { id: 'theirs', enteredBy: PARTNER })));
    });
  });

  it.each([
    ['an unknown kind', { kind: 'tune-up' }],
    ['a kind that is not text', { kind: 1 }],
    ['a NaN cost', { cost: Number.NaN }],
    ['an infinite cost', { cost: Number.POSITIVE_INFINITY }],
    ['a cost that is text', { cost: '640' }],
    ['a missing cost', { cost: undefined }],
    ['an odometer that is text', { odometer: '12000' }],
    ['a date that is text', { date: '2026-03-01' }],
    ['a title over 200 characters', { title: 'x'.repeat(201) }],
    ['a shop over 200 characters', { shop: 'x'.repeat(201) }],
    ['notes over 4000 characters', { notes: 'x'.repeat(4001) }],
    ['an empty vehicle id', { vehicleId: '' }],
    ['an enteredBy over 128 characters', { enteredBy: 'u'.repeat(129) }],
    ['a receipt over the synced limit', { receiptImageData: Bytes.fromUint8Array(new Uint8Array(716_801)) }],
    ['an extra field', { mileage: 1 }],
    ['a client-chosen stamp', { syncedAt: 1 }],
    ['an id that disagrees with the document', { id: 'other' }],
  ])('refuses %s', async (_what, overrides) => {
    const { service } = await records();
    const data = forWire(service, overrides);
    for (const [key, value] of Object.entries(overrides)) if (value === undefined) delete data[key];
    await assertFails(setDoc(at(as(OWNER), service.id), data));
  });

  // #190: a live service holds the gate's signs; its tombstone (cost 0, no
  // reading) is accepted by the first test above.
  it.each([
    ['a negative cost', { cost: -0.01 }],
    ['a zero odometer', { odometer: 0 }],
    ['a negative odometer', { odometer: -12_000 }],
  ])('refuses a live service with %s (#190)', async (_what, overrides) => {
    const { service } = await records();
    await assertFails(setDoc(at(as(OWNER), service.id), forWire(service, overrides)));
  });

  it('accepts a service that cost nothing (#190)', async () => {
    const { service } = await records();
    await assertSucceeds(setDoc(at(as(OWNER), service.id), forWire(service, { cost: 0 })));
  });

  it('accepts a tombstone even with a reading the gate would refuse (#190)', async () => {
    // A tombstone is exempt from the signs, whatever an older build left in it.
    const { tombstone } = await records();
    await assertSucceeds(setDoc(at(as(OWNER), tombstone.id), forWire(tombstone, { odometer: 0 })));
  });

  // Exempt from the signs, not from the types. On a live row the signs refuse
  // these too, so only a tombstone shows the shape's own check still stands.
  it.each([
    ['text', '12000'],
    ['infinite', Number.POSITIVE_INFINITY],
    ['NaN', Number.NaN],
  ])('refuses a tombstone whose odometer is %s', async (_what, odometer) => {
    const { tombstone } = await records();
    await assertFails(setDoc(at(as(OWNER), tombstone.id), forWire(tombstone, { odometer })));
  });

  it.each([['title'], ['shop']])('accepts a %s of exactly 200 characters', async (field) => {
    const { service } = await records();
    await assertSucceeds(setDoc(at(as(OWNER), service.id), forWire(service, { [field]: 'x'.repeat(200) })));
  });

  it('round-trips through the real remote and sync, incrementally', async () => {
    const remote = FirestoreRemoteStore.over(as(OWNER) as unknown as Firestore, OWNER);
    const phone = makeStore({ author: OWNER });
    const car = await phone.addVehicle({ name: 'Civic' });
    const draft = makeServiceDraft({
      now: null,
      date: new Date(1_772_000_000_000),
      kind: 'oil',
      cost: 0,
      receiptImageData: new Uint8Array([4, 5]),
    });
    if (draft === null) throw new Error('fixture service draft failed validation');
    await phone.addService(draft, car.id);
    const pushed = await syncOnce(phone, remote, new InMemorySyncState());
    expect(pushed.ok).toBe(true);

    const laptop = makeStore({ author: OWNER });
    const state = new InMemorySyncState();
    const pulled = await syncOnce(laptop, remote, state);
    expect(pulled.ok && pulled.outcome.pulled.servicesWritten).toBe(1);
    expect((await laptop.services(car.id))[0]).toMatchObject({ kind: 'oil', cost: 0, hasReceipt: true });
    expect((await state.load())?.highWater.services).toEqual(expect.any(Number));

    const quiet = await syncOnce(laptop, remote, state);
    expect(quiet.ok && quiet.outcome.pulled.servicesWritten + quiet.outcome.pulled.skippedOlder).toBe(0);
  });
});
