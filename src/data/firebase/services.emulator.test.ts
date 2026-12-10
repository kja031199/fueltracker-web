/**
 * The `services` collection against the real `firestore.rules` (#6, part 3).
 *
 * Owner only, for now: the owner reads and writes their services, in the
 * shape the app writes them; nobody else does — not a stranger, not another
 * allowlisted account, and not a member of the car it belongs to, until #6's
 * part 3b gives members a clause of their own.
 *
 * Run with `npm run test:rules` (see `rules.emulator.test.ts`).
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Bytes, doc, getDoc, serverTimestamp, setDoc, writeBatch, type Firestore } from 'firebase/firestore';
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

  it('refuses a member of the shared car, until part 3b gives members a clause', async () => {
    const { vehicle, service } = await records();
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
    // A member: the car itself is readable…
    await assertSucceeds(getDoc(doc(partner, `users/${OWNER}/vehicles/${vehicle.id}`)));
    await assertSucceeds(setDoc(at(as(OWNER), service.id), forWire(service)));
    // …its services are not, and cannot be written, even under their own uid.
    await assertFails(getDoc(at(partner, service.id)));
    await assertFails(setDoc(at(partner, 'theirs'), forWire(service, { id: 'theirs', enteredBy: PARTNER })));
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

  it.each([['title'], ['shop']])('accepts a %s of exactly 200 characters', async (field) => {
    const { service } = await records();
    await assertSucceeds(setDoc(at(as(OWNER), service.id), forWire(service, { [field]: 'x'.repeat(200) })));
  });

  it('round-trips through the real remote and sync, incrementally', async () => {
    const remote = FirestoreRemoteStore.over(as(OWNER) as unknown as Firestore, OWNER);
    const phone = makeStore({ author: OWNER });
    const car = await phone.addVehicle({ name: 'Civic' });
    const draft = makeServiceDraft({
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
