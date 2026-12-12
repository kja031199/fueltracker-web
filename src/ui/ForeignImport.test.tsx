import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { makeStore, saveHasOnboarded, sharingFor } from '../test/fixtures';
import { StubAuthProvider, type AuthUser } from '../data/auth';
import { InMemorySharingWorld } from '../data/testing/inMemorySharing';
import type { FuelTrackerStore } from '../data/store';
import { MAX_FOREIGN_CSV_BYTES } from '../data/foreignCsv';
import { LITERS_PER_GALLON, KILOMETERS_PER_MILE } from '../domain/units';
import { App } from './App';

/**
 * Importing another app's CSV from Settings → Backup (#180, part 2): the file
 * is recognised or mapped, previewed, and imported into a chosen car — and
 * nothing is written until the reader confirms.
 */

type User = ReturnType<typeof userEvent.setup>;

const FUELLY = [
  'fuelup_date,odometer,gallons,price,partial_fuelup,missed_fuelup,notes',
  '2026-01-05,10000,10.5,3.299,0,0,first',
  '2026-01-19,10320,9.8,3.199,1,0,',
  '2026-02-02,10650,10.1,3.099,0,1,after a gap',
].join('\n');

async function renderSettings(store: FuelTrackerStore): Promise<void> {
  saveHasOnboarded('local');
  render(<App store={store} initialTab="settings" />);
  await screen.findByRole('heading', { name: /backup and restore/i });
}

async function choose(user: User, text: string, name = 'export.csv'): Promise<void> {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error('no file input');
  await user.upload(input, new File([text], name, { type: 'text/csv' }));
}

async function carNamed(store: FuelTrackerStore, name = 'Daily'): Promise<string> {
  const car = await store.addVehicle({ name });
  return car.id;
}

beforeEach(() => localStorage.clear());

describe('a Fuelly export', () => {
  test('is recognised, previewed, and written only when confirmed', async () => {
    const user = userEvent.setup();
    const store = makeStore();
    const carId = await carNamed(store);
    await renderSettings(store);

    await choose(user, FUELLY);

    const region = await screen.findByRole('region', { name: /import from another app/i });
    expect(within(region).getByText(/recognised as a fuelly export/i)).toBeInTheDocument();
    // The first rows preview before anything is written.
    expect(within(region).getByText(/10,320 mi/)).toBeInTheDocument();
    expect(within(region).getByText(/3 fill-ups ready to import/i)).toBeInTheDocument();
    expect(await store.fillUps(carId)).toHaveLength(0);

    await user.click(within(region).getByRole('button', { name: /import 3 fill-ups/i }));

    expect(await screen.findByText(/imported 3 fill-ups into daily/i)).toBeInTheDocument();
    const stored = await store.fillUps(carId);
    expect(stored).toHaveLength(3);
    const byOdometer = new Map(stored.map((f) => [f.odometer, f]));
    expect(byOdometer.get(10_320)!.isFullTank).toBe(false);
    expect(byOdometer.get(10_650)!.missedPreviousFillUp).toBe(true);
    expect(byOdometer.get(10_000)!.isFullTank).toBe(true);
  });

  test('cancelling writes nothing', async () => {
    const user = userEvent.setup();
    const store = makeStore();
    const carId = await carNamed(store);
    await renderSettings(store);

    await choose(user, FUELLY);
    await user.click(
      within(await screen.findByRole('region', { name: /import from another app/i })).getByRole('button', {
        name: /cancel/i,
      }),
    );

    expect(screen.queryByRole('region', { name: /import from another app/i })).not.toBeInTheDocument();
    expect(await store.fillUps(carId)).toHaveLength(0);
  });

  test('a second import of the same file adds nothing and says so', async () => {
    const user = userEvent.setup();
    const store = makeStore();
    const carId = await carNamed(store);
    await renderSettings(store);

    await choose(user, FUELLY);
    await user.click(
      within(await screen.findByRole('region', { name: /import from another app/i })).getByRole('button', {
        name: /import 3 fill-ups/i,
      }),
    );
    await screen.findByText(/imported 3 fill-ups/i);

    await choose(user, FUELLY);
    await user.click(
      within(await screen.findByRole('region', { name: /import from another app/i })).getByRole('button', {
        name: /import 3 fill-ups/i,
      }),
    );

    expect(await screen.findByText(/imported 0 fill-ups into daily\. 3 were already there/i)).toBeInTheDocument();
    expect(await store.fillUps(carId)).toHaveLength(3);
  });

  test('can go into a new car, named here', async () => {
    const user = userEvent.setup();
    const store = makeStore();
    await renderSettings(store);

    await choose(user, FUELLY);
    const region = await screen.findByRole('region', { name: /import from another app/i });
    // With no car yet, a new one is the only choice.
    await user.type(within(region).getByLabelText(/new car's name/i), 'Old Faithful');
    await user.click(within(region).getByRole('button', { name: /import 3 fill-ups/i }));

    await screen.findByText(/imported 3 fill-ups into old faithful/i);
    const cars = await store.vehicles();
    expect(cars.map((car) => car.name)).toEqual(['Old Faithful']);
    expect(await store.fillUps(cars[0]!.id)).toHaveLength(3);
  });

  test('a new car needs a name before anything is written', async () => {
    const user = userEvent.setup();
    const store = makeStore();
    await renderSettings(store);

    await choose(user, FUELLY);
    const region = await screen.findByRole('region', { name: /import from another app/i });
    expect(within(region).getByRole('button', { name: /import 3 fill-ups/i })).toBeDisabled();
    expect(await store.vehicles()).toHaveLength(0);
  });

  test('a metric file is stored canonical', async () => {
    const user = userEvent.setup();
    const store = makeStore();
    const carId = await carNamed(store);
    await renderSettings(store);

    await choose(user, 'fuelup_date,odometer,litres,price\n2026-01-05,16000,40,1.5\n');
    const region = await screen.findByRole('region', { name: /import from another app/i });
    // `odometer` does not name its unit: the reader says it is kilometres.
    await user.selectOptions(within(region).getByLabelText(/distance in the file/i), 'kilometers');
    await user.click(within(region).getByRole('button', { name: /import 1 fill-up/i }));
    await screen.findByText(/imported 1 fill-up into/i);

    const [stored] = await store.fillUps(carId);
    expect(stored!.odometer).toBeCloseTo(16_000 / KILOMETERS_PER_MILE, 6);
    expect(stored!.gallons).toBeCloseTo(40 / LITERS_PER_GALLON, 6);
    expect(stored!.pricePerGallon).toBeCloseTo(1.5 * LITERS_PER_GALLON, 6);
  });
});

describe('dates', () => {
  test('dates that read both ways are asked about, never guessed', async () => {
    const user = userEvent.setup();
    const store = makeStore();
    const carId = await carNamed(store);
    await renderSettings(store);

    await choose(user, 'fuelup_date,odometer,gallons,price\n02/03/2026,10000,10,3\n04/05/2026,10300,10,3\n');
    const region = await screen.findByRole('region', { name: /import from another app/i });
    const button = within(region).getByRole('button', { name: /import/i });
    expect(within(region).getByRole('group', { name: /dates in this file/i })).toBeInTheDocument();
    expect(button).toBeDisabled();

    await user.click(within(region).getByRole('radio', { name: /day first/i }));
    await user.click(within(region).getByRole('button', { name: /import 2 fill-ups/i }));
    await screen.findByText(/imported 2 fill-ups/i);

    const dates = (await store.fillUps(carId)).map((f) => new Date(f.date)).sort((a, b) => a.getTime() - b.getTime());
    expect(dates.map((d) => [d.getDate(), d.getMonth() + 1])).toEqual([
      [2, 3],
      [4, 5],
    ]);
  });
});

describe('a file it does not recognise', () => {
  const OTHER = 'When,Km,Litres put in,Paid\n2026-01-05,16000,40,60\n2026-01-20,16500,38,57\n';

  test('is mapped by hand, previewed, and imported', async () => {
    const user = userEvent.setup();
    const store = makeStore();
    const carId = await carNamed(store);
    await renderSettings(store);

    await choose(user, OTHER);
    const region = await screen.findByRole('region', { name: /import from another app/i });
    expect(within(region).getByText(/say which column holds what/i)).toBeInTheDocument();
    expect(within(region).getByRole('button', { name: /import/i })).toBeDisabled();

    await user.selectOptions(within(region).getByLabelText(/^date column/i), 'When');
    await user.selectOptions(within(region).getByLabelText(/^odometer column/i), 'Km');
    await user.selectOptions(within(region).getByLabelText(/^volume column/i), 'Litres put in');
    await user.selectOptions(within(region).getByLabelText(/^total cost column/i), 'Paid');
    await user.selectOptions(within(region).getByLabelText(/volume in the file/i), 'liters');
    await user.selectOptions(within(region).getByLabelText(/distance in the file/i), 'kilometers');
    expect(await store.fillUps(carId)).toHaveLength(0);

    await user.click(within(region).getByRole('button', { name: /import 2 fill-ups/i }));
    await screen.findByText(/imported 2 fill-ups/i);
    const stored = await store.fillUps(carId);
    expect(stored).toHaveLength(2);
    const first = stored.find((f) => Math.abs(f.odometer - 16_000 / KILOMETERS_PER_MILE) < 1e-6)!;
    // A total over litres is a price per litre, stored per gallon.
    expect(first.pricePerGallon).toBeCloseTo((60 / 40) * LITERS_PER_GALLON, 6);
  });

  test('says what the mapping is missing', async () => {
    const user = userEvent.setup();
    await renderSettings(makeStore());
    await choose(user, OTHER);
    const region = await screen.findByRole('region', { name: /import from another app/i });
    expect(within(region).getByText(/choose the date column/i)).toBeInTheDocument();
  });
});

describe('hostile files', () => {
  test('rows the gate refuses are listed with their line and reason; the rest import', async () => {
    const user = userEvent.setup();
    const store = makeStore();
    const carId = await carNamed(store);
    await renderSettings(store);

    await choose(
      user,
      'fuelup_date,odometer,gallons,price\n2026-01-05,10000,10,3\n2026-01-06,NaN,10,3\n2026-01-07,10400,-1,3\n1980-01-01,9000,10,3\n2026-01-09,=1+1,10,3\n',
    );
    const region = await screen.findByRole('region', { name: /import from another app/i });
    expect(within(region).getByText(/4 rows will not be imported/i)).toBeInTheDocument();
    expect(within(region).getByText(/row 3: the odometer is not a number/i)).toBeInTheDocument();
    expect(within(region).getByText(/row 4: the volume is not above zero/i)).toBeInTheDocument();
    expect(within(region).getByText(/row 5: the date is before 1990 or in the future/i)).toBeInTheDocument();

    await user.click(within(region).getByRole('button', { name: /import 1 fill-up/i }));
    await screen.findByText(/imported 1 fill-up/i);
    expect(await store.fillUps(carId)).toHaveLength(1);
  });

  test('a file over the size cap is refused before it is read', async () => {
    const user = userEvent.setup();
    await renderSettings(makeStore());
    const file = new File(['x'], 'huge.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'size', { value: MAX_FOREIGN_CSV_BYTES + 1 });
    const read = vi.spyOn(file, 'text');

    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await user.upload(input, file);

    expect(await screen.findByText(/too large to import/i)).toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
  });

  test('an empty file, or a header with no rows, says so', async () => {
    const user = userEvent.setup();
    await renderSettings(makeStore());
    await choose(user, 'date,odo\n');
    expect(await screen.findByText(/no rows/i)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /import from another app/i })).not.toBeInTheDocument();
  });

  test('our own CSV still imports as before, with no preview', async () => {
    const user = userEvent.setup();
    const store = makeStore();
    await renderSettings(store);
    await choose(
      user,
      'id,vehicle_id,date_iso,odometer_miles,gallons,price_per_gallon\nf1,v1,2025-01-15T00:00:00Z,10000,10,3.5\n',
    );
    expect(await screen.findByText(/imported 1 fill-up and/i)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /import from another app/i })).not.toBeInTheDocument();
  });
});

describe('a file with several vehicles', () => {
  test('imports the one chosen, and counts the others', async () => {
    const user = userEvent.setup();
    const store = makeStore();
    const carId = await carNamed(store);
    await renderSettings(store);

    await choose(
      user,
      'Date,Car,Odo,Gal,Price\n2026-01-05,Blue,10000,10,3\n2026-01-06,Red,20000,10,3\n2026-01-20,Blue,10300,10,3\n',
    );
    const region = await screen.findByRole('region', { name: /import from another app/i });
    await user.selectOptions(within(region).getByLabelText(/^date column/i), 'Date');
    await user.selectOptions(within(region).getByLabelText(/^odometer column/i), 'Odo');
    await user.selectOptions(within(region).getByLabelText(/^volume column/i), 'Gal');
    await user.selectOptions(within(region).getByLabelText(/^price per unit column/i), 'Price');
    await user.selectOptions(within(region).getByLabelText(/^vehicle column/i), 'Car');
    await user.selectOptions(within(region).getByLabelText(/vehicle in the file/i), 'Blue');
    expect(within(region).getByText(/1 row is for another vehicle/i)).toBeInTheDocument();

    await user.click(within(region).getByRole('button', { name: /import 2 fill-ups/i }));
    await screen.findByText(/imported 2 fill-ups/i);
    expect((await store.fillUps(carId)).map((f) => f.odometer).sort()).toEqual([10_000, 10_300]);
  });
});

describe('the destination', () => {
  test('a car shared with you is not offered: it stays in its owner’s tree', async () => {
    const KYLE: AuthUser = { uid: 'kyle', email: 'kyle@example.com', displayName: 'Kyle', emailVerified: true };
    const SAM: AuthUser = { uid: 'sam', email: 'sam@example.com', displayName: 'Sam', emailVerified: true };
    const world = new InMemorySharingWorld();
    const kyleStore = makeStore({ author: KYLE.uid });
    const civic = await kyleStore.addVehicle({ name: 'Civic' });
    await world.remoteFor(KYLE.uid).push(await kyleStore.exportSnapshot());
    await world
      .sharingFor({ uid: KYLE.uid, name: 'Kyle', email: KYLE.email, emailVerified: true })
      .invite(civic, SAM.email);
    const samRemote = world.sharingFor({ uid: SAM.uid, name: 'Sam', email: SAM.email, emailVerified: true });
    const [invite] = await samRemote.invitesForMe();
    if (invite === undefined) throw new Error('no invite');
    await samRemote.accept(invite);

    saveHasOnboarded(SAM.uid);
    const samStore = makeStore({ author: SAM.uid });
    await samStore.addVehicle({ name: 'Corolla' });
    const user = userEvent.setup();
    render(
      <App
        store={samStore}
        auth={new StubAuthProvider({ status: 'signedIn', user: SAM })}
        remote={world.remoteFor(SAM.uid)}
        sharing={sharingFor(world, SAM)}
        initialTab="settings"
      />,
    );
    await screen.findByRole('heading', { name: /backup and restore/i });
    // The shared car has arrived on this device before the file is chosen.
    await waitFor(async () => expect(await samStore.vehicles()).toHaveLength(2), { timeout: 5000 });

    await choose(user, FUELLY);
    const region = await screen.findByRole('region', { name: /import from another app/i });
    const options = within(within(region).getByLabelText(/import into/i)).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(['Corolla', 'A new car']);
  });
});
