import { beforeEach, describe, expect, test } from 'vitest';
import { draft, makeStore, saveHasOnboarded } from '../test/fixtures';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FuelTrackerStore } from '../data/store';
import { makeServiceDraft } from '../domain/serviceDraft';
import type { ServiceDraftInput } from '../domain/serviceDraft';
import { SUGGESTED_SERVICE_INTERVALS } from '../domain/serviceDue';
import { App } from './App';

/**
 * Service reminders (#6, part 5c): a car's intervals, set on the Service tab,
 * and what is Overdue or Due soon against its latest known odometer — shown in
 * the app only, and once on the dashboard when something is overdue.
 */

const DAY = 24 * 60 * 60 * 1000;

function service(overrides: Partial<ServiceDraftInput> = {}) {
  const made = makeServiceDraft({ date: new Date(), kind: 'oil', odometer: 10_000, cost: 80, ...overrides });
  if (made === null) throw new Error('the fixture should pass the gate');
  return made;
}

/** A car last driven at 16,000 mi: oil at 10,000 (overdue at 5,000 mi), tires at 9,000 (due soon at 7,500). */
async function carWithHistory(store: FuelTrackerStore, intervals = true): Promise<string> {
  const car = await store.addVehicle({ name: 'Daily Driver' });
  await store.addFillUp(draft({ date: new Date(Date.now() - 5 * DAY), odometer: 16_000 }), car.id);
  await store.addService(service({ date: new Date(Date.now() - 60 * DAY), kind: 'oil', odometer: 10_000 }), car.id);
  await store.addService(service({ date: new Date(Date.now() - 60 * DAY), kind: 'tyres', odometer: 9_000 }), car.id);
  await store.addService(service({ date: new Date(Date.now() - 60 * DAY), kind: 'brakes', odometer: 15_000 }), car.id);
  if (intervals) {
    await store.setServiceIntervals(car.id, {
      oil: { miles: 5_000, months: 6 },
      tyres: { miles: 7_500, months: null },
      brakes: { miles: 30_000, months: null },
    });
  }
  return car.id;
}

async function open(
  tab: 'service' | 'dashboard',
  seed: (store: FuelTrackerStore) => Promise<string>,
): Promise<{ store: FuelTrackerStore; vehicleId: string }> {
  saveHasOnboarded('local');
  const store = makeStore();
  const vehicleId = await seed(store);
  render(<App store={store} initialTab={tab} />);
  return { store, vehicleId };
}

beforeEach(() => localStorage.clear());

describe('reminders on the Service tab', () => {
  test('show what is overdue and due soon, most urgent first, and say they are in the app only', async () => {
    await open('service', (store) => carWithHistory(store));
    const reminders = await screen.findByRole('region', { name: /reminders/i });
    const rows = within(reminders).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^Oil change.*Overdue.*15,000 mi/),
      expect.stringMatching(/^Tires.*Due soon.*16,500 mi/),
      expect.stringMatching(/^Brakes.*Not due yet.*45,000 mi/),
    ]);
    expect(within(reminders).getByText(/only in the app/i)).toBeInTheDocument();
  });

  test('a car with no intervals says how to set them', async () => {
    await open('service', (store) => carWithHistory(store, false));
    const reminders = await screen.findByRole('region', { name: /reminders/i });
    expect(within(reminders).queryByRole('listitem')).toBeNull();
    expect(within(reminders).getByText(/no reminders set/i)).toBeInTheDocument();
  });

  test('setting an interval saves it on the car and shows it at once', async () => {
    const user = userEvent.setup();
    const { store, vehicleId } = await open('service', (s) => carWithHistory(s, false));
    await user.click(await screen.findByRole('button', { name: /set reminders/i }));
    const oil = screen.getByRole('group', { name: 'Oil change' });
    await user.type(within(oil).getByLabelText(/distance/i), '5000');
    await user.type(within(oil).getByLabelText(/months/i), '6');
    await user.click(screen.getByRole('button', { name: /save reminders/i }));

    await waitFor(async () =>
      expect((await store.vehicles()).find((v) => v.id === vehicleId)?.serviceIntervals).toEqual({
        oil: { miles: 5_000, months: 6 },
      }),
    );
    const reminders = await screen.findByRole('region', { name: /reminders/i });
    expect(within(reminders).getByRole('listitem')).toHaveTextContent(/Oil change.*Overdue/);
  });

  test('suggested intervals are offered, filled in to read, and saved only when saved', async () => {
    const user = userEvent.setup();
    const { store, vehicleId } = await open('service', (s) => carWithHistory(s, false));
    await user.click(await screen.findByRole('button', { name: /set reminders/i }));
    await user.click(screen.getByRole('button', { name: /fill in suggested/i }));
    const oil = screen.getByRole('group', { name: 'Oil change' });
    expect(within(oil).getByLabelText(/distance/i)).toHaveValue(String(SUGGESTED_SERVICE_INTERVALS.oil?.miles));
    expect((await store.vehicles())[0]?.serviceIntervals).toBeUndefined();

    await user.click(screen.getByRole('button', { name: /save reminders/i }));
    await waitFor(async () =>
      expect((await store.vehicles()).find((v) => v.id === vehicleId)?.serviceIntervals).toEqual(
        SUGGESTED_SERVICE_INTERVALS,
      ),
    );
  });

  test('suggestions fill only the empty kinds, never over what was typed', async () => {
    const user = userEvent.setup();
    await open('service', (s) => carWithHistory(s));
    await user.click(await screen.findByRole('button', { name: /change reminders/i }));
    await user.click(screen.getByRole('button', { name: /fill in suggested/i }));
    const tyres = screen.getByRole('group', { name: 'Tires' });
    expect(within(tyres).getByLabelText(/distance/i)).toHaveValue('7500');
    const battery = screen.getByRole('group', { name: 'Battery' });
    expect(within(battery).getByLabelText(/months/i)).toHaveValue(String(SUGGESTED_SERVICE_INTERVALS.battery?.months));
  });

  test.each([
    ['a zero distance', '0', ''],
    ['a distance that is not a number', 'far', ''],
    ['part of a month', '', '1.5'],
    ['a negative month', '', '-6'],
  ])('%s cannot be saved', async (_label, miles, months) => {
    const user = userEvent.setup();
    await open('service', (s) => carWithHistory(s, false));
    await user.click(await screen.findByRole('button', { name: /set reminders/i }));
    const oil = screen.getByRole('group', { name: 'Oil change' });
    if (miles !== '') await user.type(within(oil).getByLabelText(/distance/i), miles);
    if (months !== '') await user.type(within(oil).getByLabelText(/months/i), months);
    expect(screen.getByRole('button', { name: /save reminders/i })).toBeDisabled();
  });

  test('clearing a kind removes its interval', async () => {
    const user = userEvent.setup();
    const { store, vehicleId } = await open('service', (s) => carWithHistory(s));
    await user.click(await screen.findByRole('button', { name: /change reminders/i }));
    const oil = screen.getByRole('group', { name: 'Oil change' });
    await user.clear(within(oil).getByLabelText(/distance/i));
    await user.clear(within(oil).getByLabelText(/months/i));
    await user.click(screen.getByRole('button', { name: /save reminders/i }));
    await waitFor(async () =>
      expect((await store.vehicles()).find((v) => v.id === vehicleId)?.serviceIntervals).not.toHaveProperty('oil'),
    );
  });

  test("the distance is typed in the reader's unit and stored in miles", async () => {
    const user = userEvent.setup();
    const { store, vehicleId } = await open('service', (s) => carWithHistory(s, false));
    await user.click(await screen.findByRole('button', { name: 'Settings' }));
    await user.selectOptions(await screen.findByLabelText(/^distance/i), 'kilometers');
    await user.click(screen.getByRole('button', { name: 'Service' }));
    await user.click(await screen.findByRole('button', { name: /set reminders/i }));
    const oil = screen.getByRole('group', { name: 'Oil change' });
    await user.type(within(oil).getByLabelText(/distance \(km\)/i), '8000');
    await user.click(screen.getByRole('button', { name: /save reminders/i }));
    await waitFor(async () =>
      expect((await store.vehicles()).find((v) => v.id === vehicleId)?.serviceIntervals?.oil?.miles).toBeCloseTo(
        4970.97,
        1,
      ),
    );
  });

  test('cancel saves nothing and goes back to the list', async () => {
    const user = userEvent.setup();
    const { store } = await open('service', (s) => carWithHistory(s, false));
    await user.click(await screen.findByRole('button', { name: /set reminders/i }));
    await user.type(within(screen.getByRole('group', { name: 'Oil change' })).getByLabelText(/months/i), '6');
    await user.click(screen.getByRole('button', { name: /cancel/i }));
    expect(await screen.findByRole('button', { name: /set reminders/i })).toBeInTheDocument();
    expect((await store.vehicles())[0]?.serviceIntervals).toBeUndefined();
  });

  test('a car removed while its reminders are open says so, and saves nothing', async () => {
    const user = userEvent.setup();
    const { store, vehicleId } = await open('service', (s) => carWithHistory(s, false));
    await user.click(await screen.findByRole('button', { name: /set reminders/i }));
    await user.type(within(screen.getByRole('group', { name: 'Oil change' })).getByLabelText(/months/i), '6');
    await store.removeVehicle(vehicleId);
    await user.click(screen.getByRole('button', { name: /save reminders/i }));
    expect(await screen.findByText(/no longer in your log/i)).toBeInTheDocument();
  });
});

describe('the dashboard', () => {
  test('shows one line when a service is overdue', async () => {
    await open('dashboard', (store) => carWithHistory(store));
    const line = await screen.findByText(/service overdue/i);
    expect(line).toHaveTextContent(/Oil change/);
    expect(line).not.toHaveTextContent(/Tires/); // due soon is the Service tab's
  });

  test('says nothing when nothing is overdue', async () => {
    await open('dashboard', async (store) => {
      const id = await carWithHistory(store);
      await store.setServiceIntervals(id, { brakes: { miles: 30_000, months: null } });
      return id;
    });
    await screen.findByLabelText(/time range/i);
    expect(screen.queryByText(/service overdue/i)).toBeNull();
  });
});
