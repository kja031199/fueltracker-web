/**
 * A car's service intervals against the real `firestore.rules` (#6, part 5b).
 *
 * `serviceIntervals` is an optional key on a vehicle: an older build writes
 * the car without it, the app writes it as `store.setServiceIntervals` builds
 * it, and anything else in it is refused — a kind the client does not know,
 * a measure that is not a number, an interval with a key missing or added.
 * The rules hold the shape and, since #190, each measure above zero; the gate
 * (`makeServiceIntervals`) also wants whole months and at least one measure.
 *
 * Run with `npm run test:rules` (see `rules.emulator.test.ts`).
 */

import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { makeStore } from '../../test/fixtures';
import { allowedUidsInRules, rulesEnvironment, signedIn } from '../../test/emulator';
import { SERVICE_KINDS } from '../../domain/serviceDraft';
import type { VehicleRecord } from '../records';

const OWNER = allowedUidsInRules()[0]!;

/** The car as the app writes it after the owner sets every kind's interval. */
async function car(): Promise<VehicleRecord> {
  const store = makeStore({ author: OWNER });
  const vehicle = await store.addVehicle({ name: 'Civic', make: 'Honda', year: 2019 });
  return store.setServiceIntervals(
    vehicle.id,
    Object.fromEntries(SERVICE_KINDS.map((kind, i) => [kind, { miles: (i + 1) * 1_000, months: i % 2 ? null : 6 }])),
  );
}

describe('service intervals on a vehicle (#6)', () => {
  let env: RulesTestEnvironment;
  const write = (row: Record<string, unknown>) =>
    setDoc(doc(signedIn(env, OWNER).firestore(), `users/${OWNER}/vehicles/${String(row['id'])}`), {
      ...row,
      syncedAt: serverTimestamp(),
    });

  beforeAll(async () => {
    env = await rulesEnvironment('fueltracker-intervals-test');
  });

  beforeEach(async () => {
    await env.clearFirestore();
  });

  afterAll(async () => {
    await env?.cleanup();
  });

  it('accepts a car with every kind’s interval, exactly as the app writes it', async () => {
    await assertSucceeds(write({ ...(await car()) }));
  });

  it('accepts a car with none, as an older build writes it, and one with an empty set', async () => {
    const { serviceIntervals: _none, ...older } = await car();
    await assertSucceeds(write(older));
    await assertSucceeds(write({ ...older, serviceIntervals: {} }));
  });

  it.each([
    ['a kind the client does not know', { wipers: { miles: 1_000, months: null } }],
    ['an interval with an extra key', { oil: { miles: 5_000, months: 6, days: 3 } }],
    ['an interval with no months key', { oil: { miles: 5_000 } }],
    ['an interval with no miles key', { oil: { months: 6 } }],
    ['a distance as text', { oil: { miles: '5000', months: 6 } }],
    ['months as text', { oil: { miles: 5_000, months: 'six' } }],
    ['a distance of NaN', { oil: { miles: Number.NaN, months: 6 } }],
    ['infinite months', { oil: { miles: 5_000, months: Number.POSITIVE_INFINITY } }],
    ['an interval that is not a map', { oil: 5_000 }],
    ['a distance of zero (#190)', { oil: { miles: 0, months: 6 } }],
    ['a negative distance (#190)', { oil: { miles: -5_000, months: 6 } }],
    ['zero months (#190)', { oil: { miles: 5_000, months: 0 } }],
    ['negative months (#190)', { oil: { miles: null, months: -6 } }],
  ])('refuses %s', async (_label, serviceIntervals) => {
    await assertFails(write({ ...(await car()), serviceIntervals }));
  });

  // The rules cannot loop over a map, so each kind is checked by name: every
  // one of them must be.
  it.each(SERVICE_KINDS)('checks the %s interval', async (kind) => {
    const intervals = (await car()).serviceIntervals!;
    await assertFails(
      write({ ...(await car()), serviceIntervals: { ...intervals, [kind]: { miles: 'far', months: null } } }),
    );
  });

  it.each([
    ['text', 'oil every 5000'],
    ['a list', [{ miles: 5_000, months: 6 }]],
    ['null', null],
  ])('refuses a field that is %s', async (_label, serviceIntervals) => {
    await assertFails(write({ ...(await car()), serviceIntervals }));
  });
});
