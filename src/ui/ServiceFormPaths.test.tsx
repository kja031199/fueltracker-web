import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { makeStore, saveHasOnboarded } from '../test/fixtures';
import type { FuelTrackerStore } from '../data/store';
import { MAX_IMPORT_BYTES } from './receiptImage';
import { App } from './App';

/**
 * The Service form's irregular paths (#194): a receipt photo attached or
 * refused, a save the gate refuses, a typed date that is not a date, and
 * markup typed into its text. `ServiceFlow.test.tsx` has the ordinary ones.
 */

/** What the stubbed encoder writes: the stored copy is this, never the file. */
const REENCODED = new Uint8Array([1, 2, 3]);

/**
 * jsdom has no decoder or canvas encoder (as in `importReceipt.dom.test.ts`).
 * The stub decodes only an `image/*` file, as a browser would refuse a PDF.
 */
function stubImagePipeline(): { decoded: () => number } {
  let decoded = 0;
  vi.stubGlobal('createImageBitmap', async (file: Blob) => {
    decoded += 1;
    if (!file.type.startsWith('image/')) throw new Error('not an image');
    return { width: 1200, height: 1600, close: () => {} } as unknown as ImageBitmap;
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => ({ drawImage: () => {} }) as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(new Blob([REENCODED])));
  return { decoded: () => decoded };
}

async function openForm(initialTab: 'service' | 'fillups' = 'service'): Promise<{
  store: FuelTrackerStore;
  vehicleId: string;
}> {
  saveHasOnboarded('local');
  const store = makeStore();
  const vehicle = await store.addVehicle({ name: 'Daily Driver' });
  render(<App store={store} initialTab={initialTab} />);
  const opens = initialTab === 'service' ? /log a service/i : /log a fill-up/i;
  await userEvent.setup().click(await screen.findByRole('button', { name: opens }));
  return { store, vehicleId: vehicle.id };
}

/** The one service saved, read whole: the list's rows carry no photo bytes. */
async function savedPhoto(store: FuelTrackerStore, vehicleId: string): Promise<Uint8Array | null | undefined> {
  const [row] = await store.services(vehicleId);
  return row === undefined ? undefined : (await store.service(row.id))?.receiptImageData;
}

function photoInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('form input[type="file"]');
  if (input === null) throw new Error('the form has no photo input');
  return input;
}

/** Chooses `file` in the hidden input, as the browser's picker would. */
function choose(file: File | null): HTMLInputElement {
  const input = photoInput();
  fireEvent.change(input, { target: { files: file === null ? [] : [file] } });
  return input;
}

beforeEach(() => localStorage.clear());

describe('a receipt photo on a service', () => {
  test('is attached and stored as the re-encoded copy, not the file', async () => {
    const pipeline = stubImagePipeline();
    const user = userEvent.setup();
    const { store, vehicleId } = await openForm();
    await user.type(screen.getByLabelText('Cost'), '80');

    choose(new File([new Uint8Array(2048).fill(7)], 'invoice.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByText(/receipt photo attached/i)).toBeInTheDocument();
    expect(pipeline.decoded()).toBe(1);
    await user.click(screen.getByRole('button', { name: /save service/i }));

    await waitFor(async () => expect(await store.services(vehicleId)).toHaveLength(1));
    expect(await savedPhoto(store, vehicleId)).toEqual(REENCODED);
  });

  test('the input is emptied after each choice, so the same file can be chosen again', async () => {
    stubImagePipeline();
    // jsdom reports a file input's value as empty whatever happens, so the
    // write itself is what is checked. Spied before rendering: React keeps
    // the setter it found when the input mounted.
    const setValue = vi.spyOn(HTMLInputElement.prototype, 'value', 'set');
    await openForm();
    const input = choose(new File([new Uint8Array(16)], 'invoice.pdf', { type: 'application/pdf' }));
    const emptied = setValue.mock.calls.filter((call, index) => setValue.mock.contexts[index] === input);
    expect(emptied).toEqual([['']]);
  });

  test.each([
    [
      'not an image',
      () => new File([new Uint8Array(2048)], 'invoice.pdf', { type: 'application/pdf' }),
      /not an image/i,
    ],
    ['empty', () => new File([], 'empty.jpg', { type: 'image/jpeg' }), /empty/i],
    [
      'too large',
      () => {
        const file = new File([new Uint8Array(1)], 'huge.jpg', { type: 'image/jpeg' });
        Object.defineProperty(file, 'size', { value: MAX_IMPORT_BYTES + 1 });
        return file;
      },
      /too large/i,
    ],
  ])('a file that is %s is refused with its reason, and nothing is stored', async (_name, file, message) => {
    const pipeline = stubImagePipeline();
    const user = userEvent.setup();
    const { store, vehicleId } = await openForm();
    await user.type(screen.getByLabelText('Cost'), '80');

    choose(file());
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText(/receipt photo attached/i)).toBeNull();
    // Only a file that passed the byte checks reaches the decoder.
    expect(pipeline.decoded()).toBe(_name === 'not an image' ? 1 : 0);

    await user.click(screen.getByRole('button', { name: /save service/i }));
    await waitFor(async () => expect(await store.services(vehicleId)).toHaveLength(1));
    expect(await savedPhoto(store, vehicleId)).toBeNull();
  });

  test('choosing no file changes nothing', async () => {
    const pipeline = stubImagePipeline();
    await openForm();
    choose(null);
    expect(pipeline.decoded()).toBe(0);
    expect(screen.getByRole('button', { name: /attach a receipt photo/i })).toBeEnabled();
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('a save the gate refuses', () => {
  test.each(['-5', 'NaN', 'Infinity', '1e400'])(
    'a cost of %s writes nothing, even submitted, and the form says why',
    async (cost) => {
      const { store, vehicleId } = await openForm();
      const writes = vi.spyOn(store, 'addService');
      fireEvent.change(screen.getByLabelText('Cost'), { target: { value: cost } });
      const save = screen.getByRole('button', { name: /save service/i });
      expect(save).toBeDisabled();
      expect(screen.getByLabelText('Cost')).toHaveAccessibleDescription(/zero or more/i);

      // Enter in a field submits the form whatever the button says. Counted,
      // not waited for: the store is never asked, so there is nothing to await.
      const form = save.closest('form');
      if (form === null) throw new Error('the save button is outside its form');
      fireEvent.submit(form);
      expect(writes).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(await store.services(vehicleId)).toHaveLength(0);
      expect(screen.getByRole('heading', { name: /new service/i })).toBeInTheDocument();
    },
  );

  test('no cost yet is not a mistake to point out', async () => {
    await openForm();
    expect(screen.getByLabelText('Cost')).not.toHaveAccessibleDescription();
    fireEvent.change(screen.getByLabelText('Cost'), { target: { value: '0' } });
    expect(screen.getByLabelText('Cost')).not.toHaveAccessibleDescription();
  });
});

describe('a typed date that is not a date keeps the last good one', () => {
  test.each([
    ['the service form', 'service' as const],
    ['the fill-up form', 'fillups' as const],
  ])('in %s', async (_name, tab) => {
    await openForm(tab);
    const date = screen.getByLabelText('Date');
    fireEvent.change(date, { target: { value: '2025-06-01T09:00' } });
    expect(date).toHaveValue('2025-06-01T09:00');

    // What a half-cleared datetime field reports: an empty value.
    fireEvent.change(date, { target: { value: '' } });
    expect(date).toHaveValue('2025-06-01T09:00');
    expect(screen.queryByText(/from 1990 up to today/i)).toBeNull();
  });
});

describe('markup typed into a service', () => {
  test('is shown as text, and no element is made from it', async () => {
    const user = userEvent.setup();
    const { store, vehicleId } = await openForm();
    const markup = '<img src=x onerror=alert(1)>';
    await user.selectOptions(screen.getByLabelText('Kind'), 'Repair');
    // Typed with fireEvent: user-event reads `<` and `{` as key names.
    fireEvent.change(screen.getByLabelText(/description/i), { target: { value: `${markup}Pump` } });
    fireEvent.change(screen.getByLabelText(/shop/i), { target: { value: `${markup}Garage` } });
    fireEvent.change(screen.getByLabelText(/notes/i), { target: { value: `${markup}Notes` } });
    await user.type(screen.getByLabelText('Cost'), '400');
    await user.click(screen.getByRole('button', { name: /save service/i }));

    await waitFor(async () => expect(await store.services(vehicleId)).toHaveLength(1));
    const list = await screen.findByRole('list');
    expect(list.textContent).toContain(`${markup}Pump`);
    expect(list.textContent).toContain(`${markup}Garage`);
    expect(document.querySelector('img')).toBeNull();

    await user.click(screen.getByRole('button', { name: /^edit the repair of /i }));
    expect(screen.getByLabelText(/notes/i)).toHaveValue(`${markup}Notes`);
    expect(document.querySelector('img')).toBeNull();
  });
});
