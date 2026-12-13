import { beforeEach, describe, expect, test } from 'vitest';
import { draftWith, makeStore, saveHasOnboarded } from '../test/fixtures';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InMemoryRepository } from '../data/repository';
import type { FillUpRecord, PendingFillUpRecord, ServiceRecord, VehicleRecord } from '../data/records';
import { FuelTrackerStore } from '../data/store';
import { App } from './App';
import { TEXT_LIMITS } from '../domain/textLimits';

const draft = draftWith({ date: new Date(2025, 0, 15) });

async function setUp(
  seed: (store: FuelTrackerStore, vehicleId: string) => Promise<void> = async () => {},
  tab: 'fillups' | 'dashboard' = 'fillups',
): Promise<FuelTrackerStore> {
  saveHasOnboarded('local');
  const store = makeStore();
  const vehicle = await store.addVehicle({ name: 'Daily Driver' });
  await seed(store, vehicle.id);
  render(<App store={store} initialTab={tab} />);
  return store;
}

beforeEach(() => localStorage.clear());

describe('logging a fill-up', () => {
  test('saves what was typed and shows it in the list', async () => {
    const user = userEvent.setup();
    const store = await setUp();

    await user.click(await screen.findByRole('button', { name: /log a fill-up/i }));
    await user.type(screen.getByLabelText(/odometer/i), '10000');
    await user.type(screen.getByLabelText('Gallons'), '10');
    await user.type(screen.getByLabelText(/price per gallon/i), '3.5');
    await user.type(screen.getByLabelText(/gas station/i), 'Shell');
    await user.click(screen.getByRole('button', { name: /save fill-up/i }));

    await waitFor(async () => {
      const vehicles = await store.vehicles();
      expect(await store.fillUps(vehicles[0]!.id)).toHaveLength(1);
    });
    // Scoped to the list: "Shell" also appears in the station filter, which is
    // correct behaviour and not what this test is about.
    const list = await screen.findByRole('list');
    expect(within(list).getByText(/Shell/)).toBeInTheDocument();
    expect(within(list).getByText('$35.00')).toBeInTheDocument();
  });

  test('the save button stays disabled until the form is valid', async () => {
    const user = userEvent.setup();
    await setUp();
    await user.click(await screen.findByRole('button', { name: /log a fill-up/i }));

    const save = screen.getByRole('button', { name: /save fill-up/i });
    expect(save).toBeDisabled();

    await user.type(screen.getByLabelText(/odometer/i), '10000');
    expect(save).toBeDisabled(); // gallons and price still missing
    await user.type(screen.getByLabelText('Gallons'), '10');
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText(/price per gallon/i), '3.5');
    expect(save).toBeEnabled();
  });

  test('a zero-gallon fill cannot be saved', async () => {
    const user = userEvent.setup();
    await setUp();
    await user.click(await screen.findByRole('button', { name: /log a fill-up/i }));
    await user.type(screen.getByLabelText(/odometer/i), '10000');
    await user.type(screen.getByLabelText('Gallons'), '0');
    await user.type(screen.getByLabelText(/price per gallon/i), '3.5');
    expect(screen.getByRole('button', { name: /save fill-up/i })).toBeDisabled();
  });

  test('shows the running total as the numbers go in', async () => {
    const user = userEvent.setup();
    await setUp();
    await user.click(await screen.findByRole('button', { name: /log a fill-up/i }));
    await user.type(screen.getByLabelText('Gallons'), '10');
    await user.type(screen.getByLabelText(/price per gallon/i), '3.5');
    expect(screen.getByText('$35.00')).toBeInTheDocument();
  });

  test('warns when the odometer is at or below the last reading', async () => {
    const user = userEvent.setup();
    await setUp(async (store, vehicleId) => {
      await store.addFillUp(draft({ odometer: 12_000 }), vehicleId);
    });

    await user.click(await screen.findByRole('button', { name: /log a fill-up/i }));
    await user.type(screen.getByLabelText(/odometer/i), '11000');

    const warning = await screen.findByRole('status');
    expect(warning).toHaveTextContent(/at or below the last reading/i);
    // A warning, not a block: the entry is still saveable.
    await user.type(screen.getByLabelText('Gallons'), '10');
    await user.type(screen.getByLabelText(/price per gallon/i), '3.5');
    expect(screen.getByRole('button', { name: /save fill-up/i })).toBeEnabled();
  });

  test('editing an existing fill-up keeps one row rather than adding another', async () => {
    const user = userEvent.setup();
    const store = await setUp(async (s, vehicleId) => {
      await s.addFillUp(draft({ station: 'Shell' }), vehicleId);
    });

    await user.click(await screen.findByRole('button', { name: /^edit the fill-up of /i }));
    const station = screen.getByLabelText(/gas station/i);
    await user.clear(station);
    await user.type(station, 'Costco');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    const vehicles = await store.vehicles();
    await waitFor(async () => {
      const rows = await store.fillUps(vehicles[0]!.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.station).toBe('Costco');
    });
  });

  test('deleting asks first', async () => {
    const user = userEvent.setup();
    const store = await setUp(async (s, vehicleId) => {
      await s.addFillUp(draft(), vehicleId);
    });

    await user.click(await screen.findByRole('button', { name: /^delete the fill-up of /i }));
    const vehicles = await store.vehicles();
    expect(await store.fillUps(vehicles[0]!.id)).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: /delete this fill-up/i }));
    await waitFor(async () => expect(await store.fillUps(vehicles[0]!.id)).toHaveLength(0));
  });
});

describe('units convert at the entry boundary', () => {
  test('typing litres stores gallons', async () => {
    // The rule the whole units system rests on: storage stays canonical, and
    // conversion happens only where a person types or reads a number.
    const user = userEvent.setup();
    localStorage.setItem(
      'fueltracker.units',
      JSON.stringify({ volume: 'liters', distance: 'kilometers', economy: 'litersPer100km' }),
    );
    const store = await setUp();

    await user.click(await screen.findByRole('button', { name: /log a fill-up/i }));
    expect(screen.getByLabelText('Liters')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/odometer \(km\)/i), '16093.44');
    await user.type(screen.getByLabelText('Liters'), '37.854');
    await user.type(screen.getByLabelText(/price per liter/i), '1');
    await user.click(screen.getByRole('button', { name: /save fill-up/i }));

    const vehicles = await store.vehicles();
    await waitFor(async () => {
      const [record] = await store.fillUps(vehicles[0]!.id);
      expect(record).toBeDefined();
      expect(record!.gallons).toBeCloseTo(10, 3);
      expect(record!.odometer).toBeCloseTo(10_000, 1);
      // A dollar a litre is about $3.79 a gallon, stored canonically.
      expect(record!.pricePerGallon).toBeCloseTo(3.785, 3);
    });
  });
});

describe('the fill-up list filter', () => {
  const seedThree = async (store: FuelTrackerStore, vehicleId: string): Promise<void> => {
    await store.addFillUp(draft({ odometer: 10_000, station: 'Shell' }), vehicleId);
    await store.addFillUp(draft({ odometer: 10_400, station: 'Costco', fuelGrade: 'Premium' }), vehicleId);
    await store.addFillUp(draft({ odometer: 10_800, station: 'Shell' }), vehicleId);
  };

  test('narrows the list by search text', async () => {
    const user = userEvent.setup();
    await setUp(seedThree);
    expect(await screen.findByText('3 of 3 fill-ups')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/search station or notes/i), 'costco');
    expect(await screen.findByText('1 of 3 fill-ups')).toBeInTheDocument();
  });

  test('narrows by grade and can be cleared', async () => {
    const user = userEvent.setup();
    await setUp(seedThree);
    await user.selectOptions(await screen.findByLabelText(/fuel grade/i), 'Premium');
    expect(await screen.findByText('1 of 3 fill-ups')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /clear filters/i }));
    expect(await screen.findByText('3 of 3 fill-ups')).toBeInTheDocument();
  });

  test('says so when nothing matches, rather than looking empty', async () => {
    const user = userEvent.setup();
    await setUp(seedThree);
    await user.type(await screen.findByLabelText(/search station or notes/i), 'zzz');
    expect(await screen.findByText(/nothing matches those filters/i)).toBeInTheDocument();
  });
});

describe('the dashboard', () => {
  test('reports economy once there are two full tanks', async () => {
    await setUp(async (store, vehicleId) => {
      await store.addFillUp(draft({ date: new Date(2025, 0, 1), odometer: 10_000 }), vehicleId);
      await store.addFillUp(draft({ date: new Date(2025, 0, 11), odometer: 10_400 }), vehicleId);
    }, 'dashboard');

    const card = await screen.findByLabelText(/^Avg MPG, 40\.0$/);
    expect(card).toBeInTheDocument();
  });

  test('says "no data yet" rather than showing a zero', async () => {
    await setUp(async (store, vehicleId) => {
      await store.addFillUp(draft(), vehicleId);
    }, 'dashboard');
    expect(await screen.findByLabelText(/^Avg MPG, no data yet$/)).toBeInTheDocument();
  });

  test('invites a first fill-up when there are none', async () => {
    await setUp(async () => {}, 'dashboard');
    expect(await screen.findByText(/no fill-ups yet/i)).toBeInTheDocument();
  });

  test('flags a segment that looks like an unlogged fill', async () => {
    await setUp(async (store, vehicleId) => {
      // 400 miles on 10 gallons, then 4,000 miles on 10 — the classic
      // signature of a fill-up that never got logged.
      await store.addFillUp(draft({ date: new Date(2025, 0, 1), odometer: 10_000 }), vehicleId);
      await store.addFillUp(draft({ date: new Date(2025, 0, 11), odometer: 10_400 }), vehicleId);
      await store.addFillUp(draft({ date: new Date(2025, 0, 21), odometer: 10_800 }), vehicleId);
      await store.addFillUp(draft({ date: new Date(2025, 1, 1), odometer: 14_800 }), vehicleId);
    }, 'dashboard');

    expect(await screen.findByText(/^1 fill-up looks like a fill-up went unlogged before it/i)).toBeInTheDocument();
  });

  test('two suspect gaps are said in the plural (#94)', async () => {
    await setUp(async (store, vehicleId) => {
      // Two 4,000-mile jumps among 400-mile fills.
      for (const [day, odometer] of [
        [1, 10_000],
        [11, 10_400],
        [21, 10_800],
        [31, 14_800],
        [41, 15_200],
        [51, 19_200],
      ] as const) {
        await store.addFillUp(draft({ date: new Date(2025, 0, day), odometer }), vehicleId);
      }
    }, 'dashboard');
    expect(await screen.findByText(/^2 fill-ups look like a fill-up went unlogged before them/i)).toBeInTheDocument();
  });
});

describe('text fields stop at what the account accepts (#50)', () => {
  test('station and notes carry the shared limits, so nobody can type past them', async () => {
    const user = userEvent.setup();
    await setUp();
    await user.click(await screen.findByRole('button', { name: /log a fill-up/i }));

    expect(screen.getByLabelText(/gas station/i)).toHaveAttribute('maxLength', String(TEXT_LIMITS.station));
    expect(screen.getByLabelText(/notes/i)).toHaveAttribute('maxLength', String(TEXT_LIMITS.notes));
  });

  test('the vehicle form carries them too', async () => {
    saveHasOnboarded('local');
    render(<App store={makeStore()} initialTab="vehicles" />);

    expect(await screen.findByLabelText('Name')).toHaveAttribute('maxLength', String(TEXT_LIMITS.name));
    expect(screen.getByLabelText('Make')).toHaveAttribute('maxLength', String(TEXT_LIMITS.make));
    expect(screen.getByLabelText('Model')).toHaveAttribute('maxLength', String(TEXT_LIMITS.model));
  });
});

describe('the list holds summaries, and editing loads the whole row (#53)', () => {
  const PHOTO = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);

  test('editing a fill-up that has a receipt keeps the receipt', async () => {
    // The list no longer carries photo bytes. Building the edit form from a
    // list row would therefore save the fill-up back without its photo —
    // silently. The form has to start from the whole row.
    const user = userEvent.setup();
    let id = '';
    const store = await setUp(async (s, vehicleId) => {
      id = (await s.addFillUp(draft({ receiptImageData: PHOTO }), vehicleId)).id;
    });

    await user.click(await screen.findByRole('button', { name: /^edit the fill-up of /i }));
    const station = await screen.findByLabelText(/gas station/i);
    await user.clear(station);
    await user.type(station, 'Costco');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(async () => expect((await store.fillUp(id))?.station).toBe('Costco'));
    expect((await store.fillUp(id))?.receiptImageData).toEqual(PHOTO);
  });

  test("one save reads the selected vehicle's rows once, and never the whole table", async () => {
    class CountingRepository<T extends FillUpRecord> extends InMemoryRepository<T> {
      wholeTableReads = 0;
      vehicleReads = 0;
      override async list(): Promise<T[]> {
        this.wholeTableReads += 1;
        return super.list();
      }
      override async listForVehicle(vehicleId: string): Promise<T[]> {
        this.vehicleReads += 1;
        return super.listForVehicle(vehicleId);
      }
    }
    saveHasOnboarded('local');
    const fillUps = new CountingRepository<FillUpRecord>();
    const store = new FuelTrackerStore({
      vehicles: new InMemoryRepository<VehicleRecord>(),
      fillUps,
      pendingFillUps: new InMemoryRepository<PendingFillUpRecord>(),
      services: new InMemoryRepository<ServiceRecord>(),
    });
    await store.addVehicle({ name: 'Daily Driver' });
    const user = userEvent.setup();
    render(<App store={store} initialTab="fillups" />);
    await user.click(await screen.findByRole('button', { name: /log a fill-up/i }));
    const before = fillUps.vehicleReads;
    fillUps.wholeTableReads = 0;

    await user.type(screen.getByLabelText(/odometer/i), '10000');
    await user.type(screen.getByLabelText('Gallons'), '10');
    await user.type(screen.getByLabelText(/price per gallon/i), '3.5');
    await user.click(screen.getByRole('button', { name: /save fill-up/i }));
    await screen.findByRole('list');

    expect(fillUps.vehicleReads - before).toBe(1);
    expect(fillUps.wholeTableReads).toBe(0);
  });
});

describe('the date is bounded (#193)', () => {
  test('a fill-up dated decades ahead or before 1990 cannot be saved, and the form says why', async () => {
    const user = userEvent.setup();
    const store = await setUp();
    await user.click(await screen.findByRole('button', { name: /log a fill-up/i }));
    await user.type(screen.getByLabelText(/odometer/i), '10000');
    await user.type(screen.getByLabelText('Gallons'), '10');
    await user.type(screen.getByLabelText(/price per gallon/i), '3.5');
    const save = screen.getByRole('button', { name: /save fill-up/i });
    const date = screen.getByLabelText('Date');
    expect(save).toBeEnabled();
    expect(screen.queryByText(/from 1990 up to today/i)).not.toBeInTheDocument();

    fireEvent.change(date, { target: { value: '2062-12-13T09:00' } });
    expect(save).toBeDisabled();
    expect(screen.getByText(/from 1990 up to today/i)).toBeInTheDocument();
    expect(date).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(date, { target: { value: '1989-12-31T09:00' } });
    expect(save).toBeDisabled();

    fireEvent.change(date, { target: { value: '2025-06-01T09:00' } });
    expect(save).toBeEnabled();
    expect(screen.queryByText(/from 1990 up to today/i)).not.toBeInTheDocument();
    await user.click(save);
    await waitFor(async () => {
      const vehicles = await store.vehicles();
      expect(await store.fillUps(vehicles[0]!.id)).toHaveLength(1);
    });
  });
});
