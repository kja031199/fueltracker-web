import { beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { makeStore, saveHasOnboarded } from '../test/fixtures';
import { App } from './App';
import { InMemoryRemoteStore } from '../data/testing/inMemoryRemote';
import { InMemoryErasureMark } from '../data/testing/inMemoryErasure';

/**
 * Settings → Delete my data (#185): offered a backup first, behind a typed
 * confirmation, and honest when it does not finish.
 */

/** Stands in for the download the backup button starts. */
function captureDownloads(): string[] {
  const names: string[] = [];
  vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:0', revokeObjectURL: () => {} });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download);
  });
  return names;
}

async function renderSettings(eraseAccount?: () => Promise<void>): Promise<void> {
  saveHasOnboarded('local');
  render(<App store={makeStore()} initialTab="settings" {...(eraseAccount === undefined ? {} : { eraseAccount })} />);
  await screen.findByRole('heading', { name: /backup and restore/i });
}

const confirmation = (): HTMLElement => screen.getByLabelText(/type delete to confirm/i);
const deleteButton = (): HTMLElement => screen.getByRole('button', { name: /^delete my data$/i });

beforeEach(() => {
  cleanup();
  localStorage.clear();
});

describe('deleting your data', () => {
  test('is not offered where there is no account to erase', async () => {
    await renderSettings();
    expect(screen.queryByRole('heading', { name: /delete my data/i })).toBeNull();
  });

  test('says what goes, and what a car shared with you keeps', async () => {
    await renderSettings(async () => {});
    const section = screen.getByRole('region', { name: /delete my data/i });
    expect(section).toHaveTextContent(/every car, fill-up, service, receipt photo and location/i);
    expect(section).toHaveTextContent(/cars shared with you stay with their owners/i);
    expect(section).toHaveTextContent(/your other devices/i);
  });

  test('stays off until the word is typed', async () => {
    const user = userEvent.setup();
    const erase = vi.fn(async () => {});
    await renderSettings(erase);
    expect(deleteButton()).toBeDisabled();
    await user.type(confirmation(), 'delet');
    expect(deleteButton()).toBeDisabled();
    await user.type(confirmation(), 'e');
    expect(deleteButton()).toBeEnabled();
    expect(erase).not.toHaveBeenCalled();
  });

  test('once confirmed, deletes — once, however often it is pressed', async () => {
    const user = userEvent.setup();
    let finish: () => void = () => {};
    const erase = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    await renderSettings(erase);
    await user.type(confirmation(), 'DELETE');
    await user.click(deleteButton());
    expect(screen.getByRole('button', { name: /deleting/i })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /deleting/i }));
    finish();
    expect(erase).toHaveBeenCalledTimes(1);
  });

  test('a failure says so, and pressing again carries on', async () => {
    const user = userEvent.setup();
    const erase = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
    await renderSettings(erase);
    await user.type(confirmation(), 'delete');
    await user.click(deleteButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(/did not finish/i);
    await user.click(deleteButton());
    await waitFor(() => expect(erase).toHaveBeenCalledTimes(2));
  });

  test('offers a backup first', async () => {
    const user = userEvent.setup();
    const downloads = captureDownloads();
    await renderSettings(async () => {});
    const section = screen.getByRole('region', { name: /delete my data/i });
    await user.click(screen.getByRole('button', { name: /save a backup first/i }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]).toMatch(/^fueltracker-.*\.json$/);
    expect(section).toHaveTextContent(/backup saved/i);
  });
});

describe('when another device deleted the account’s data', () => {
  test('this one empties itself on its next sync, and says why its log is gone', async () => {
    saveHasOnboarded('local');
    const store = makeStore();
    await store.addVehicle({ name: 'Civic' });
    const remote = new InMemoryRemoteStore();
    remote.marker = { erasedAt: 5_000 };
    render(
      <App
        store={store}
        initialTab="settings"
        remote={remote}
        erasure={{ remote, mark: new InMemoryErasureMark(1_000) }}
      />,
    );

    expect(await screen.findByText(/deleted on another device, so it was removed from this device too/i)).toBeVisible();
    expect(await store.vehicles()).toEqual([]);
    expect((await remote.pull(null)).vehicles).toEqual([]);
  });
});
