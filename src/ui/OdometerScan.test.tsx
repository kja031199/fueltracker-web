import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { makeStore, saveHasOnboarded } from '../test/fixtures';
import type { FuelTrackerStore } from '../data/store';
import { makeFuelEntryDraft } from '../domain/fuelEntryDraft';
import type { OdometerScanOutcome } from './scanOdometer';
import { App } from './App';

/**
 * The odometer read from a photo, on the form (#143): offered for a yes or no,
 * never filled silently, and checked like a typed reading once taken. The
 * reading itself is `scanOdometer.dom.test.ts`; here it is stubbed.
 */

let outcome: OdometerScanOutcome;
vi.mock('./scanOdometer', () => ({ scanOdometerPhoto: async () => outcome }));

const photo = new File([new Uint8Array([0])], 'dash.jpg', { type: 'image/jpeg' });

async function carEvery300(): Promise<FuelTrackerStore> {
  const store = makeStore();
  const car = await store.addVehicle({ name: 'Civic' });
  for (const [i, odometer] of [10_000, 10_300, 10_600, 10_900].entries()) {
    const draft = makeFuelEntryDraft({
      now: null,
      date: new Date(2026, 0, 1 + i * 7),
      odometer,
      gallons: 10,
      pricePerGallon: 3.5,
    });
    if (draft === null) throw new Error('fixture draft failed validation');
    await store.addFillUp(draft, car.id);
  }
  return store;
}

async function scan(reading: OdometerScanOutcome): Promise<ReturnType<typeof userEvent.setup>> {
  outcome = reading;
  const user = userEvent.setup();
  render(<App store={await carEvery300()} initialTab="fillups" />);
  await user.click(await screen.findByRole('button', { name: /log a fill-up/i }));
  // The file input beside the button: the receipt has one of its own.
  const button = screen.getByRole('button', { name: /odometer from a photo/i });
  const input = button.parentElement?.querySelector<HTMLInputElement>('input[type="file"]');
  if (input == null) throw new Error('no odometer photo input');
  await user.upload(input, photo);
  return user;
}

const reads = (shown: number, kind: 'plausible' | 'implausiblyFar' | 'belowLastReading'): OdometerScanOutcome => ({
  ok: true,
  reading: {
    shown,
    miles: shown,
    validation:
      kind === 'plausible'
        ? { kind, milesSinceLast: shown - 10_900 }
        : kind === 'implausiblyFar'
          ? { kind, last: 10_900, miles: shown - 10_900 }
          : { kind, last: 10_900 },
  },
});

beforeEach(() => {
  localStorage.clear();
  saveHasOnboarded('local');
});

describe('an odometer read from a photo', () => {
  test('is offered, and the field stays empty until it is taken', async () => {
    const user = await scan(reads(11_200, 'plausible'));
    expect((await screen.findByText('11200 mi')).parentElement).toHaveTextContent(/the photo reads 11200 mi/i);
    expect(screen.getByLabelText(/odometer/i)).toHaveValue('');
    await user.click(screen.getByRole('button', { name: /use this reading/i }));
    expect(screen.getByLabelText(/odometer/i)).toHaveValue('11200');
    expect(screen.queryByRole('button', { name: /use this reading/i })).not.toBeInTheDocument();
  });

  test('discarded, it leaves the field as it was', async () => {
    const user = await scan(reads(11_200, 'plausible'));
    await user.click(await screen.findByRole('button', { name: /discard/i }));
    expect(screen.getByLabelText(/odometer/i)).toHaveValue('');
    expect(screen.queryByRole('button', { name: /use this reading/i })).not.toBeInTheDocument();
  });

  test('an implausible jump is flagged on the offer, and the gap check still applies once taken', async () => {
    const user = await scan(reads(11_550, 'implausiblyFar'));
    expect(await screen.findByText(/far beyond the last reading/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /use this reading/i }));
    expect(await screen.findByText(/650 mi since the last fill-up/i)).toBeInTheDocument();
  });

  test('a reading below the last one is flagged on the offer', async () => {
    await scan(reads(10_500, 'belowLastReading'));
    expect(await screen.findByText(/below the last reading/i)).toBeInTheDocument();
  });

  test('a photo with no reading says so and offers nothing', async () => {
    await scan({ ok: false, message: 'No odometer reading found in that photo.' });
    expect(await screen.findByText('No odometer reading found in that photo.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /use this reading/i })).not.toBeInTheDocument();
  });
});
