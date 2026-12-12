import { describe, expect, test } from 'vitest';
import { draftWith, makeStore } from '../test/fixtures';
import { StaleEdit } from './staleEdit';

/**
 * Writing the fill-ups read from another app's CSV (#180, part 2). Every one
 * is already a gated draft; the store's job is the car, and the duplicates —
 * so importing the same file twice adds nothing.
 */

const draft = draftWith({ date: new Date(2026, 0, 5, 9, 0) });

describe('importFillUps', () => {
  test('writes every draft onto the chosen car and counts them', async () => {
    const store = makeStore();
    const car = await store.addVehicle({ name: 'Car' });
    const result = await store.importFillUps(
      [draft({ odometer: 10_000 }), draft({ odometer: 10_300, date: new Date(2026, 0, 19) })],
      car.id,
    );
    expect(result).toEqual({ written: 2, duplicates: 0 });
    expect((await store.fillUps(car.id)).map((f) => f.odometer).sort()).toEqual([10_000, 10_300]);
  });

  test('a second import of the same drafts adds nothing and reports them', async () => {
    const store = makeStore();
    const car = await store.addVehicle({ name: 'Car' });
    const drafts = [draft({ odometer: 10_000 }), draft({ odometer: 10_300, date: new Date(2026, 0, 19) })];
    await store.importFillUps(drafts, car.id);
    expect(await store.importFillUps(drafts, car.id)).toEqual({ written: 0, duplicates: 2 });
    expect(await store.fillUps(car.id)).toHaveLength(2);
  });

  test('a fill-up typed by hand on the same day, odometer and volume is a duplicate', async () => {
    const store = makeStore();
    const car = await store.addVehicle({ name: 'Car' });
    await store.addFillUp(draft({ odometer: 10_000, gallons: 10 }), car.id);
    const result = await store.importFillUps(
      [draft({ odometer: 10_000.6, gallons: 10.03, date: new Date(2026, 0, 5, 18, 0) })],
      car.id,
    );
    expect(result).toEqual({ written: 0, duplicates: 1 });
  });

  test("duplicates are judged against the chosen car only, not another car's fill-ups", async () => {
    const store = makeStore();
    const other = await store.addVehicle({ name: 'Other' });
    const car = await store.addVehicle({ name: 'Car' });
    await store.addFillUp(draft({ odometer: 10_000 }), other.id);
    expect(await store.importFillUps([draft({ odometer: 10_000 })], car.id)).toEqual({ written: 1, duplicates: 0 });
  });

  test('a deleted fill-up does not count as one the car has', async () => {
    const store = makeStore();
    const car = await store.addVehicle({ name: 'Car' });
    const gone = await store.addFillUp(draft({ odometer: 10_000 }), car.id);
    await store.removeFillUp(gone.id);
    expect(await store.importFillUps([draft({ odometer: 10_000 })], car.id)).toEqual({ written: 1, duplicates: 0 });
  });

  test('a car that has gone is refused, and nothing is written', async () => {
    const store = makeStore();
    const car = await store.addVehicle({ name: 'Car' });
    await store.removeVehicle(car.id);
    await expect(store.importFillUps([draft()], car.id)).rejects.toBeInstanceOf(StaleEdit);
    await expect(store.importFillUps([draft()], 'never-existed')).rejects.toBeInstanceOf(StaleEdit);
    expect(await store.fillUpCount()).toBe(0);
  });
});
