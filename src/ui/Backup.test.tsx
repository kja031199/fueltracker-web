import { beforeEach, describe, expect, test, vi } from 'vitest';
import { draftWith, makeStore, saveHasOnboarded } from '../test/fixtures';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FuelTrackerStore } from '../data/store';
import { App } from './App';

const draft = draftWith({ date: new Date(2025, 0, 15) });

/** Captures what the page tried to hand the reader, instead of downloading it. */
function captureDownloads(): { name: string; text: string }[] {
  const captured: { name: string; text: string }[] = [];
  const blobs = new Map<string, Blob>();
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: (blob: Blob) => {
      const url = `blob:${blobs.size}`;
      blobs.set(url, blob);
      return url;
    },
    revokeObjectURL: () => {},
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.href);
    if (blob !== undefined) {
      // Blob.text() is async; the tests await the captured entry instead.
      void blob.text().then((text) => captured.push({ name: this.download, text }));
    }
  });
  return captured;
}

async function renderSettings(store: FuelTrackerStore): Promise<void> {
  saveHasOnboarded('local');
  render(<App store={store} initialTab="settings" />);
  await screen.findByRole('heading', { name: /backup and restore/i });
}

beforeEach(() => localStorage.clear());

describe('exporting', () => {
  test('offers a complete JSON backup and says what is in it', async () => {
    const user = userEvent.setup();
    const captured = captureDownloads();
    const store = makeStore();
    const vehicle = await store.addVehicle({ name: 'Daily Driver' });
    await store.addFillUp(draft(), vehicle.id);
    await renderSettings(store);

    await user.click(screen.getByRole('button', { name: /export backup \(json\)/i }));

    expect(await screen.findByRole('status')).toHaveTextContent(/a backup of 1 vehicle and 1 fill-up\./);
    await waitFor(() => expect(captured).toHaveLength(1));
    expect(captured[0]!.name).toMatch(/^fueltracker-\d{4}-\d{2}-\d{2}\.json$/);
    expect(captured[0]!.text).toContain('fueltracker-backup');
  });

  test('says when the last backup was, and a backup taken here moves it (#93)', async () => {
    const user = userEvent.setup();
    captureDownloads();
    await renderSettings(makeStore());
    const line = (): HTMLElement => screen.getByText(/last backup:/i);
    expect(line()).toHaveTextContent(/not yet/);

    await user.click(screen.getByRole('button', { name: /export backup \(json\)/i }));

    await waitFor(() => expect(line()).toHaveTextContent(/just now/));
  });

  test('the CSV leaves deleted fill-ups out', async () => {
    // A tombstone is a backup concern, not a spreadsheet one — nobody wants a
    // deleted fill-up in their expense report.
    const user = userEvent.setup();
    const captured = captureDownloads();
    const store = makeStore();
    const vehicle = await store.addVehicle({ name: 'Car' });
    await store.addFillUp(draft({ station: 'Shell' }), vehicle.id);
    const gone = await store.addFillUp(draft({ odometer: 10_400, station: 'Costco' }), vehicle.id);
    await store.removeFillUp(gone.id);
    await renderSettings(store);

    await user.click(screen.getByRole('button', { name: /export spreadsheet \(csv\)/i }));
    await waitFor(() => expect(captured).toHaveLength(1));
    expect(captured[0]!.name).toMatch(/\.csv$/);
    expect(captured[0]!.text).toContain('Shell');
    expect(captured[0]!.text).not.toContain('Costco');
  });
});

describe('importing', () => {
  // The message says 100 MB, so the cap is pinned here as a number, not read
  // from the constant it checks (#189).
  const BACKUP_CAP = 100 * 1024 * 1024;

  async function importFile(user: ReturnType<typeof userEvent.setup>, file: File): Promise<void> {
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error('no file input');
    await user.upload(input, file);
  }

  test('restores a backup into an empty app', async () => {
    const user = userEvent.setup();
    const captured = captureDownloads();

    // Take a real backup from one store...
    const source = makeStore();
    const vehicle = await source.addVehicle({ name: 'Daily Driver' });
    await source.addFillUp(draft(), vehicle.id);
    await renderSettings(source);
    await user.click(screen.getByRole('button', { name: /export backup \(json\)/i }));
    await waitFor(() => expect(captured).toHaveLength(1));
    cleanup();

    // ...and restore it into a brand-new one, the cleared-browser case.
    const target = makeStore();
    await renderSettings(target);
    await importFile(user, new File([captured[0]!.text], 'fueltracker-2025-01-01.json', { type: 'application/json' }));

    await waitFor(async () => expect(await target.vehicles()).toHaveLength(1));
    const restored = await target.vehicles();
    expect(await target.fillUps(restored[0]!.id)).toHaveLength(1);
    expect(await screen.findByRole('status')).toHaveTextContent(/imported 1 fill-up and/i);
  });

  test('a file that is not a backup is refused with a reason', async () => {
    const user = userEvent.setup();
    const store = makeStore();
    await renderSettings(store);

    await importFile(user, new File(['{ truncated'], 'notes.json', { type: 'application/json' }));
    expect(await screen.findByText(/not valid JSON/i)).toBeInTheDocument();
    expect(await store.vehicles()).toHaveLength(0);
  });

  test('a backup over the size cap is refused before it is read (#189)', async () => {
    const user = userEvent.setup();
    const store = makeStore();
    await renderSettings(store);
    const file = new File(['{}'], 'fueltracker-huge.json', { type: 'application/json' });
    Object.defineProperty(file, 'size', { value: BACKUP_CAP + 1 });
    const read = vi.spyOn(file, 'text');

    await importFile(user, file);

    expect(await screen.findByText(/over 100 MB/i)).toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
    expect(await store.vehicles()).toHaveLength(0);
  });

  test('a backup at the size cap is still read (#189)', async () => {
    const user = userEvent.setup();
    await renderSettings(makeStore());
    const file = new File(['{ truncated'], 'fueltracker-big.json', { type: 'application/json' });
    Object.defineProperty(file, 'size', { value: BACKUP_CAP });

    await importFile(user, file);

    expect(await screen.findByText(/not valid JSON/i)).toBeInTheDocument();
    expect(screen.queryByText(/over 100 MB/i)).not.toBeInTheDocument();
  });

  test('reports the rows it could not import instead of failing silently', async () => {
    const user = userEvent.setup();
    const store = makeStore();
    await renderSettings(store);

    const csv =
      'id,vehicle_id,date_iso,odometer_miles,gallons,price_per_gallon\n' +
      'f1,v1,2025-01-15T00:00:00Z,10000,10,3.5\n' +
      'f2,v1,2025-01-20T00:00:00Z,10400,0,3.5\n';
    await importFile(user, new File([csv], 'export.csv', { type: 'text/csv' }));

    expect(await screen.findByText(/1 row could not be imported/i)).toBeInTheDocument();
    expect(screen.getByText(/positive numbers/i)).toBeInTheDocument();
    // ...and the good row still landed.
    await waitFor(async () => expect(await store.fillUps('v1')).toHaveLength(1));
  });
  test('keeps a row dated out of range, and says so (#193)', async () => {
    // A restore is not an entry: the row is kept as it was, but a 2062 typed
    // for 2026 would otherwise sit unnoticed at the top of every list.
    const user = userEvent.setup();
    const store = makeStore();
    await renderSettings(store);

    const csv =
      'id,vehicle_id,date_iso,odometer_miles,gallons,price_per_gallon\n' +
      'f1,v1,2025-01-15T00:00:00Z,10000,10,3.5\n' +
      'f2,v1,2062-01-20T00:00:00Z,10400,10,3.5\n';
    await importFile(user, new File([csv], 'export.csv', { type: 'text/csv' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      /1 row is dated before 1990 or in the future and was kept as it is — check its date/i,
    );
    await waitFor(async () => expect(await store.fillUps('v1')).toHaveLength(2));
  });

  test('says nothing about dates when every row is in range', async () => {
    const user = userEvent.setup();
    await renderSettings(makeStore());
    const csv =
      'id,vehicle_id,date_iso,odometer_miles,gallons,price_per_gallon\nf1,v1,2025-01-15T00:00:00Z,10000,10,3.5\n';
    await importFile(user, new File([csv], 'export.csv', { type: 'text/csv' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/imported 1 fill-up/i);
    expect(screen.getByRole('status')).not.toHaveTextContent(/dated/i);
  });
});

describe('the storage warning', () => {
  test('still recommends export even though an account copy exists', async () => {
    // Syncing makes export less critical and not pointless: a backup file is
    // the only copy that does not depend on someone else's service staying up,
    // or on the reader keeping access to that Google account.
    await renderSettings(makeStore());
    expect(screen.getByText(/only copy that does not depend on anyone else/i)).toBeInTheDocument();
  });
});
