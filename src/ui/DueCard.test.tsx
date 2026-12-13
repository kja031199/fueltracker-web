import { beforeEach, describe, expect, test } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { draft, makeStore, saveHasOnboarded } from '../test/fixtures';
import { FuelTrackerStore } from '../data/store';
import { makeServiceDraft } from '../domain/serviceDraft';
import type { ServiceDraftInput } from '../domain/serviceDraft';
import { METRIC } from '../domain/units';
import { saveUnitPreferences } from './unitSettings';
import { App } from './App';

/**
 * The dashboard's "Due and overdue" card (#181): what is overdue or due soon
 * for the selected car, linked to the Service tab, and a nudge when no
 * fill-up has been logged for a while. Nothing at all when nothing is due.
 * The threshold itself is tested in `domain/logNudge.test.ts`.
 */

const DAY = 24 * 60 * 60 * 1000;
const CARD = /due and overdue/i;

function service(overrides: Partial<ServiceDraftInput> = {}) {
  const made = makeServiceDraft({ now: null, date: new Date(), kind: 'oil', odometer: 10_000, cost: 80, ...overrides });
  if (made === null) throw new Error('the fixture should pass the gate');
  return made;
}

/** Last fill-up 5 days ago at 16,000 mi: oil 1,000 mi over, tires 500 mi left, brakes not due. */
async function carWithHistory(store: FuelTrackerStore): Promise<string> {
  const car = await store.addVehicle({ name: 'Daily Driver' });
  await store.addFillUp(draft({ date: new Date(Date.now() - 5 * DAY), odometer: 16_000 }), car.id);
  await store.addService(service({ date: new Date(Date.now() - 60 * DAY), kind: 'oil', odometer: 10_000 }), car.id);
  await store.addService(service({ date: new Date(Date.now() - 60 * DAY), kind: 'tyres', odometer: 9_000 }), car.id);
  await store.addService(service({ date: new Date(Date.now() - 60 * DAY), kind: 'brakes', odometer: 15_000 }), car.id);
  await store.setServiceIntervals(car.id, {
    oil: { miles: 5_000, months: 6 },
    tyres: { miles: 7_500, months: null },
    brakes: { miles: 30_000, months: null },
  });
  return car.id;
}

/** A car whose only fill-up is `ageDays` old, with no reminders set. */
async function carLastFilled(store: FuelTrackerStore, ageDays: number): Promise<string> {
  const car = await store.addVehicle({ name: 'Weekend Car' });
  await store.addFillUp(draft({ date: new Date(Date.now() - ageDays * DAY), odometer: 20_000 }), car.id);
  return car.id;
}

async function open(seed: (store: FuelTrackerStore) => Promise<string>): Promise<FuelTrackerStore> {
  saveHasOnboarded('local');
  const store = makeStore();
  await seed(store);
  render(<App store={store} initialTab="dashboard" />);
  await screen.findByLabelText(/time range/i);
  return store;
}

beforeEach(() => localStorage.clear());

describe('the service items (#181)', () => {
  test('show overdue then due soon, each linked to the Service tab, with what is left or over', async () => {
    await open(carWithHistory);
    const card = await screen.findByRole('region', { name: CARD });
    const items = within(card).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringMatching(/^Oil change.*Overdue.*1,000 mi over/),
      expect.stringMatching(/^Tires.*Due soon.*500 mi left/),
    ]);
    for (const item of items) {
      expect(within(item).getByRole('link')).toHaveAttribute('href', '#/service');
    }
    expect(within(card).getByText(/reminders appear only when you open the app/i)).toBeInTheDocument();
  });

  test('replace the old one-line warning', async () => {
    await open(carWithHistory);
    await screen.findByRole('region', { name: CARD });
    expect(screen.queryByText(/service overdue/i)).toBeNull();
  });

  test('are in the reader’s units', async () => {
    saveUnitPreferences(METRIC);
    await open(carWithHistory);
    const card = await screen.findByRole('region', { name: CARD });
    expect(within(card).getAllByRole('listitem')[0]).toHaveTextContent(/1,609\.3 km over/);
  });

  test('a car with services but no odometer reading is measured by date alone', async () => {
    await open(async (store) => {
      const car = await store.addVehicle({ name: 'Old Car' });
      await store.addService(service({ date: new Date(Date.now() - 240 * DAY), odometer: null }), car.id);
      await store.setServiceIntervals(car.id, { oil: { miles: 5_000, months: 6 } });
      return car.id;
    });
    const card = await screen.findByRole('region', { name: CARD });
    const [item] = within(card).getAllByRole('listitem');
    expect(item).toHaveTextContent(/Oil change.*Overdue.*was due/);
    expect(item).not.toHaveTextContent(/mi/);
  });
});

describe('the card when nothing is due', () => {
  test('does not render', async () => {
    await open(async (store) => {
      const id = await carLastFilled(store, 3);
      await store.addService(service({ date: new Date(Date.now() - 10 * DAY), kind: 'brakes', odometer: 19_000 }), id);
      await store.setServiceIntervals(id, { brakes: { miles: 30_000, months: null } });
      return id;
    });
    expect(screen.queryByRole('region', { name: CARD })).toBeNull();
  });

  test('does not render for a car with no fill-ups and no reminders', async () => {
    await open(async (store) => (await store.addVehicle({ name: 'New Car' })).id);
    expect(screen.queryByRole('region', { name: CARD })).toBeNull();
  });
});

describe('the log nudge (#181)', () => {
  test('appears once the last fill-up is past the threshold, with its date', async () => {
    await open((store) => carLastFilled(store, 40));
    const card = await screen.findByRole('region', { name: CARD });
    expect(within(card).getByText(/no fill-up logged since/i)).toBeInTheDocument();
    expect(within(card).queryAllByRole('listitem')).toHaveLength(0);
    // Named for what it hides, apart from the backup banner's "Not now" (#95).
    expect(within(card).getByRole('button', { name: 'Not now: hide until the next fill-up' })).toBeInTheDocument();
  });

  test('does not appear before it', async () => {
    await open((store) => carLastFilled(store, 10));
    expect(screen.queryByText(/no fill-up logged since/i)).toBeNull();
  });

  test('"Not now" hides it, and it stays hidden after a reload', async () => {
    const user = userEvent.setup();
    const store = await open((s) => carLastFilled(s, 40));
    const card = await screen.findByRole('region', { name: CARD });
    await user.click(within(card).getByRole('button', { name: /not now/i }));
    expect(screen.queryByText(/no fill-up logged since/i)).toBeNull();
    expect(screen.queryByRole('region', { name: CARD })).toBeNull();

    cleanup();
    render(<App store={store} initialTab="dashboard" />);
    await screen.findByLabelText(/time range/i);
    expect(screen.queryByText(/no fill-up logged since/i)).toBeNull();
  });

  test('comes back after the next fill-up, once that one is old enough', async () => {
    const user = userEvent.setup();
    let carId = '';
    const store = await open(async (s) => (carId = await carLastFilled(s, 60)));
    await user.click(await screen.findByRole('button', { name: /not now/i }));

    cleanup();
    // 10 days after the dismissed one, so the usual gap keeps the threshold at three weeks.
    await store.addFillUp(draft({ date: new Date(Date.now() - 50 * DAY), odometer: 20_400 }), carId);
    render(<App store={store} initialTab="dashboard" />);
    expect(await screen.findByText(/no fill-up logged since/i)).toBeInTheDocument();
  });

  test('"Not now" hides only the nudge: service items stay until the car is serviced', async () => {
    const user = userEvent.setup();
    await open(async (store) => {
      const id = await carLastFilled(store, 40);
      await store.addService(service({ date: new Date(Date.now() - 240 * DAY), odometer: 10_000 }), id);
      await store.setServiceIntervals(id, { oil: { miles: 5_000, months: 6 } });
      return id;
    });
    const card = await screen.findByRole('region', { name: CARD });
    await user.click(within(card).getByRole('button', { name: /not now/i }));
    expect(screen.queryByText(/no fill-up logged since/i)).toBeNull();
    const after = screen.getByRole('region', { name: CARD });
    expect(within(after).getAllByRole('listitem')).toHaveLength(1);
    expect(within(after).queryByRole('button', { name: /not now/i })).toBeNull();
  });

  test('dismissing one car leaves another car’s nudge alone', async () => {
    const user = userEvent.setup();
    await open(async (store) => {
      await carLastFilled(store, 50);
      const other = await store.addVehicle({ name: 'Second Car' });
      await store.addFillUp(draft({ date: new Date(Date.now() - 45 * DAY), odometer: 5_000 }), other.id);
      return other.id;
    });
    await user.click(await screen.findByRole('button', { name: /not now/i }));
    expect(screen.queryByText(/no fill-up logged since/i)).toBeNull();
    const picker = screen.getByLabelText<HTMLSelectElement>(/^vehicle$/i);
    const other = [...picker.options].find((option) => !option.selected);
    await user.selectOptions(picker, other!);
    expect(await screen.findByText(/no fill-up logged since/i)).toBeInTheDocument();
  });
});
