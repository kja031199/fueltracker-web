import { beforeEach, describe, expect, test } from 'vitest';
import { makeStore, saveHasOnboarded } from '../test/fixtures';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { makeFuelEntryDraft } from '../domain/fuelEntryDraft';
import { makeServiceDraft } from '../domain/serviceDraft';
import { App } from './App';

/**
 * The range picker on the dashboard (#51).
 *
 * "3M" used to filter fill-ups and then compute, so the one fill-up of the last
 * three months had no predecessor and its economy read "no data yet" — while
 * the segment ending there, which started two weeks before the cutoff, was
 * perfectly computable.
 */
beforeEach(() => localStorage.clear());

const DAY = 86_400_000;

test('a range admitting one fill-up still shows the economy of the drive that ended in it', async () => {
  const store = makeStore();
  const vehicle = await store.addVehicle({ name: 'Daily Driver' });
  const now = Date.now();
  // 300 miles on 10 gallons each time: 30 MPG. Only the last is inside 3M.
  for (const [daysAgo, odometer] of [
    [130, 10_000],
    [116, 10_300],
    [102, 10_600],
    [10, 10_900],
  ] as const) {
    const draft = makeFuelEntryDraft({
      now: null,
      date: new Date(now - daysAgo * DAY),
      odometer,
      gallons: 10,
      pricePerGallon: 3,
    });
    if (draft === null) throw new Error('fixture draft failed validation');
    await store.addFillUp(draft, vehicle.id);
  }
  saveHasOnboarded('local');
  const user = userEvent.setup();

  render(<App store={store} initialTab="dashboard" />);
  await user.selectOptions(await screen.findByLabelText(/time range/i), '3M');

  expect(screen.getByRole('listitem', { name: /^Avg MPG/ })).toHaveAccessibleName(/^Avg MPG, 30/);
});

describe('the range still narrows what it should', () => {
  test('fill-up count reflects only the range', async () => {
    const store = makeStore();
    const vehicle = await store.addVehicle({ name: 'Daily Driver' });
    const now = Date.now();
    for (const [daysAgo, odometer] of [
      [200, 10_000],
      [10, 10_300],
    ] as const) {
      const draft = makeFuelEntryDraft({
        now: null,
        date: new Date(now - daysAgo * DAY),
        odometer,
        gallons: 10,
        pricePerGallon: 3,
      });
      if (draft === null) throw new Error('fixture draft failed validation');
      await store.addFillUp(draft, vehicle.id);
    }
    saveHasOnboarded('local');
    const user = userEvent.setup();

    render(<App store={store} initialTab="dashboard" />);
    await user.selectOptions(await screen.findByLabelText(/time range/i), '3M');

    expect(screen.getByRole('listitem', { name: /^Fill-Ups/ })).toHaveAccessibleName(/^Fill-Ups, 1\b/);
  });
});

describe('service and the cost of running (#6)', () => {
  async function carWithService() {
    const store = makeStore();
    const vehicle = await store.addVehicle({ name: 'Daily Driver' });
    const now = Date.now();
    // 300 miles at $30 of fuel each; the first fill-up starts the history.
    for (const [daysAgo, odometer] of [
      [200, 10_000],
      [20, 10_300],
      [10, 10_600],
    ] as const) {
      const draft = makeFuelEntryDraft({
        now: null,
        date: new Date(now - daysAgo * DAY),
        odometer,
        gallons: 10,
        pricePerGallon: 3,
      });
      if (draft === null) throw new Error('fixture draft failed validation');
      await store.addFillUp(draft, vehicle.id);
    }
    for (const [daysAgo, cost] of [
      [150, 500],
      [15, 60],
    ] as const) {
      const draft = makeServiceDraft({ now: null, date: new Date(now - daysAgo * DAY), kind: 'oil', cost });
      if (draft === null) throw new Error('fixture service draft failed validation');
      await store.addService(draft, vehicle.id);
    }
    saveHasOnboarded('local');
    return store;
  }

  test('the dashboard shows service spend, the cost of running and the cost per mile with service', async () => {
    render(<App store={await carWithService()} initialTab="dashboard" />);

    expect(await screen.findByRole('listitem', { name: /^Service Spent/ })).toHaveAccessibleName(
      'Service Spent, $560.00, 2 services',
    );
    // $90 of fuel (the first fill-up's $30 included) and $560 of service.
    expect(screen.getByRole('listitem', { name: /^Cost of Running/ })).toHaveAccessibleName('Cost of Running, $650.00');
    expect(screen.getByRole('listitem', { name: /^Running Cost per Mile/ })).toBeInTheDocument();
  });

  test('the range narrows service spend, and the fuel-only figures stay fuel only', async () => {
    const user = userEvent.setup();
    render(<App store={await carWithService()} initialTab="dashboard" />);
    await user.selectOptions(await screen.findByLabelText(/time range/i), '3M');

    expect(screen.getByRole('listitem', { name: /^Service Spent/ })).toHaveAccessibleName(
      'Service Spent, $60.00, 1 service',
    );
    expect(screen.getByRole('listitem', { name: /^Total Spent/ })).toHaveAccessibleName(/^Total Spent, \$60\.00/);
  });

  test('a car with no service shows no service cards', async () => {
    const store = makeStore();
    const vehicle = await store.addVehicle({ name: 'Daily Driver' });
    const draft = makeFuelEntryDraft({ now: null, date: new Date(), odometer: 10_000, gallons: 10, pricePerGallon: 3 });
    if (draft === null) throw new Error('fixture draft failed validation');
    await store.addFillUp(draft, vehicle.id);
    saveHasOnboarded('local');

    render(<App store={store} initialTab="dashboard" />);
    await screen.findByRole('listitem', { name: /^Total Spent/ });
    expect(screen.queryByRole('listitem', { name: /^Service Spent/ })).toBeNull();
  });
});
