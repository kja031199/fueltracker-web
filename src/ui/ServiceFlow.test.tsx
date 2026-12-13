import { beforeEach, describe, expect, test } from 'vitest';
import { makeStore, saveHasOnboarded } from '../test/fixtures';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FuelTrackerStore } from '../data/store';
import { makeServiceDraft } from '../domain/serviceDraft';
import type { ServiceDraftInput } from '../domain/serviceDraft';
import { TEXT_LIMITS } from '../domain/textLimits';
import { App } from './App';

/**
 * The Service tab (#6, part 4): a car's maintenance and repairs, logged,
 * edited and deleted like its fill-ups, through the same write gate.
 */

function service(overrides: Partial<ServiceDraftInput> = {}) {
  const made = makeServiceDraft({
    now: null,
    date: new Date(2025, 2, 1),
    kind: 'oil',
    odometer: 12000,
    cost: 80,
    ...overrides,
  });
  if (made === null) throw new Error('the fixture should pass the gate');
  return made;
}

async function setUp(
  seed: (store: FuelTrackerStore, vehicleId: string) => Promise<void> = async () => {},
): Promise<{ store: FuelTrackerStore; vehicleId: string }> {
  saveHasOnboarded('local');
  const store = makeStore();
  const vehicle = await store.addVehicle({ name: 'Daily Driver' });
  await seed(store, vehicle.id);
  render(<App store={store} initialTab="service" />);
  return { store, vehicleId: vehicle.id };
}

beforeEach(() => localStorage.clear());

describe('logging a service', () => {
  test('saves what was typed and shows it in the list', async () => {
    const user = userEvent.setup();
    const { store, vehicleId } = await setUp();

    await user.click(await screen.findByRole('button', { name: /log a service/i }));
    await user.selectOptions(screen.getByLabelText('Kind'), 'Oil change');
    await user.type(screen.getByLabelText(/odometer/i), '12000');
    await user.type(screen.getByLabelText('Cost'), '79.5');
    await user.type(screen.getByLabelText(/shop/i), 'Quick Lube');
    await user.click(screen.getByRole('button', { name: /save service/i }));

    await waitFor(async () => expect(await store.services(vehicleId)).toHaveLength(1));
    const [saved] = await store.services(vehicleId);
    expect(saved).toMatchObject({ kind: 'oil', odometer: 12000, cost: 79.5, shop: 'Quick Lube', title: '' });
    const list = await screen.findByRole('list');
    expect(within(list).getByText(/Oil change/)).toBeInTheDocument();
    expect(within(list).getByText(/Quick Lube/)).toBeInTheDocument();
    expect(within(list).getByText('$79.50')).toBeInTheDocument();
  });

  test('a registration renewal is saved with no odometer at all', async () => {
    const user = userEvent.setup();
    const { store, vehicleId } = await setUp();
    await user.click(await screen.findByRole('button', { name: /log a service/i }));
    await user.selectOptions(screen.getByLabelText('Kind'), 'Registration');
    await user.type(screen.getByLabelText('Cost'), '210');
    await user.click(screen.getByRole('button', { name: /save service/i }));

    await waitFor(async () => expect(await store.services(vehicleId)).toHaveLength(1));
    expect((await store.services(vehicleId))[0]?.odometer).toBeNull();
  });

  test('zero is a cost — warranty work — but a negative one cannot be saved', async () => {
    const user = userEvent.setup();
    await setUp();
    await user.click(await screen.findByRole('button', { name: /log a service/i }));
    const cost = screen.getByLabelText('Cost');
    const save = screen.getByRole('button', { name: /save service/i });
    expect(save).toBeDisabled(); // no cost yet
    await user.type(cost, '-5');
    expect(save).toBeDisabled();
    await user.clear(cost);
    await user.type(cost, '0');
    expect(save).toBeEnabled();
  });

  test('an odometer of zero, or one that is not a number, cannot be saved', async () => {
    const user = userEvent.setup();
    await setUp();
    await user.click(await screen.findByRole('button', { name: /log a service/i }));
    await user.type(screen.getByLabelText('Cost'), '50');
    const odometer = screen.getByLabelText(/odometer/i);
    const save = screen.getByRole('button', { name: /save service/i });
    await user.type(odometer, '0');
    expect(save).toBeDisabled();
    await user.clear(odometer);
    await user.type(odometer, 'abc');
    expect(save).toBeDisabled();
    await user.clear(odometer);
    expect(save).toBeEnabled();
  });

  test('a repair needs a description before it can be saved', async () => {
    const user = userEvent.setup();
    const { store, vehicleId } = await setUp();
    await user.click(await screen.findByRole('button', { name: /log a service/i }));
    await user.selectOptions(screen.getByLabelText('Kind'), 'Repair');
    await user.type(screen.getByLabelText('Cost'), '400');
    const save = screen.getByRole('button', { name: /save service/i });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText(/description/i), 'Water pump');
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(async () => expect((await store.services(vehicleId))[0]?.title).toBe('Water pump'));
  });

  test('text is held to its limits as it is typed', async () => {
    const user = userEvent.setup();
    await setUp();
    await user.click(await screen.findByRole('button', { name: /log a service/i }));
    expect(screen.getByLabelText(/description/i)).toHaveAttribute('maxLength', String(TEXT_LIMITS.title));
    expect(screen.getByLabelText(/shop/i)).toHaveAttribute('maxLength', String(TEXT_LIMITS.shop));
    expect(screen.getByLabelText(/notes/i)).toHaveAttribute('maxLength', String(TEXT_LIMITS.notes));
  });

  test("the odometer is typed in the reader's unit and stored in miles", async () => {
    const user = userEvent.setup();
    const { store, vehicleId } = await setUp();
    await user.click(await screen.findByRole('button', { name: 'Settings' }));
    await user.selectOptions(await screen.findByLabelText(/^distance/i), 'kilometers');
    await user.click(screen.getByRole('button', { name: 'Service' }));
    await user.click(await screen.findByRole('button', { name: /log a service/i }));
    await user.type(screen.getByLabelText(/^odometer \(km/i), '100');
    await user.type(screen.getByLabelText('Cost'), '60');
    await user.click(screen.getByRole('button', { name: /save service/i }));

    await waitFor(async () => expect(await store.services(vehicleId)).toHaveLength(1));
    expect((await store.services(vehicleId))[0]?.odometer).toBeCloseTo(62.137, 2);
  });
});

describe('the list of services', () => {
  test('newest first, with an empty state before the first', async () => {
    await setUp();
    expect(await screen.findByText(/no services yet/i)).toBeInTheDocument();
  });

  test('shows a car’s services newest first, and no other car’s', async () => {
    await setUp(async (store, vehicleId) => {
      await store.addService(service({ date: new Date(2025, 0, 10), kind: 'brakes', cost: 300 }), vehicleId);
      await store.addService(service({ date: new Date(2025, 5, 10), kind: 'battery', cost: 150 }), vehicleId);
      const other = await store.addVehicle({ name: 'Weekend Car' });
      await store.addService(service({ kind: 'inspection', cost: 40 }), other.id);
    });
    const list = await screen.findByRole('list');
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Battery');
    expect(rows[1]).toHaveTextContent('Brakes');
    expect(within(list).queryByText(/Inspection/)).toBeNull();
  });

  test('editing changes the service and keeps its receipt photo', async () => {
    const user = userEvent.setup();
    const photo = new Uint8Array([9, 8, 7]);
    let id = '';
    const { store } = await setUp(async (s, vehicleId) => {
      id = (await s.addService(service({ shop: 'Dealer', receiptImageData: photo }), vehicleId)).id;
    });
    await user.click(await screen.findByRole('button', { name: /^edit the oil change of /i }));
    expect(screen.getByText(/receipt photo attached/i)).toBeInTheDocument();
    const shop = screen.getByLabelText(/shop/i);
    expect(shop).toHaveValue('Dealer');
    await user.clear(shop);
    await user.type(shop, 'Corner Garage');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(async () => expect((await store.service(id))?.shop).toBe('Corner Garage'));
    expect((await store.service(id))?.receiptImageData).toEqual(photo);
  });

  test('removing the photo while editing drops it from the record', async () => {
    const user = userEvent.setup();
    let id = '';
    const { store } = await setUp(async (s, vehicleId) => {
      id = (await s.addService(service({ receiptImageData: new Uint8Array([1]) }), vehicleId)).id;
    });
    await user.click(await screen.findByRole('button', { name: /^edit the oil change of /i }));
    await user.click(screen.getByRole('button', { name: /remove photo/i }));
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(async () => expect((await store.service(id))?.receiptImageData).toBeNull());
  });

  test('deleting asks first, and Keep keeps it', async () => {
    const user = userEvent.setup();
    const { store, vehicleId } = await setUp(async (s, v) => {
      await s.addService(service(), v);
    });
    await user.click(await screen.findByRole('button', { name: /^delete the oil change of /i }));
    await user.click(screen.getByRole('button', { name: /^keep/i }));
    expect(await store.services(vehicleId)).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: /^delete the oil change of /i }));
    await user.click(screen.getByRole('button', { name: /^delete this service/i }));
    await waitFor(async () => expect(await store.services(vehicleId)).toHaveLength(0));
    expect(await screen.findByText(/no services yet/i)).toBeInTheDocument();
  });

  test('a service deleted elsewhere since the list was drawn opens no form', async () => {
    const user = userEvent.setup();
    let id = '';
    const { store } = await setUp(async (s, v) => {
      id = (await s.addService(service(), v)).id;
    });
    const edit = await screen.findByRole('button', { name: /^edit the oil change of /i });
    await store.removeService(id);
    await user.click(edit);
    expect(await screen.findByText(/no services yet/i)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /edit service/i })).toBeNull();
  });
});

test('with no car yet, the tab says a service belongs to one', async () => {
  saveHasOnboarded('local');
  render(<App store={makeStore()} initialTab="service" />);
  expect(await screen.findByText(/add a vehicle first/i)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /log a service/i })).toBeNull();
});

describe('the date is bounded (#193)', () => {
  test('a service dated decades ahead cannot be saved, and the form says why', async () => {
    const user = userEvent.setup();
    const { store, vehicleId } = await setUp();
    await user.click(await screen.findByRole('button', { name: /log a service/i }));
    await user.type(screen.getByLabelText('Cost'), '80');
    const save = screen.getByRole('button', { name: /save service/i });
    const date = screen.getByLabelText('Date');
    expect(save).toBeEnabled();

    fireEvent.change(date, { target: { value: '2062-12-13T09:00' } });
    expect(save).toBeDisabled();
    expect(screen.getByText(/from 1990 up to today/i)).toBeInTheDocument();

    fireEvent.change(date, { target: { value: '1989-12-31T09:00' } });
    expect(save).toBeDisabled();

    fireEvent.change(date, { target: { value: '2025-06-01T09:00' } });
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(async () => expect(await store.services(vehicleId)).toHaveLength(1));
  });

  test('a stored service dated decades ahead still loads, and editing it asks for a real date', async () => {
    const user = userEvent.setup();
    const { store, vehicleId } = await setUp(async (s, id) => {
      // Already stored (from another device or a file): not refused for its date.
      await s.addService(service({ date: new Date(2062, 2, 1), shop: 'Typo Garage' }), id);
    });
    expect(await screen.findByText(/Typo Garage/)).toBeInTheDocument();
    expect(await store.services(vehicleId)).toHaveLength(1);

    await user.click(await screen.findByRole('button', { name: /^edit the oil change of /i }));
    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();
    expect(screen.getByText(/from 1990 up to today/i)).toBeInTheDocument();
  });
});
