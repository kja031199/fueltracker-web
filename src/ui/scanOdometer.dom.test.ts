import { beforeEach, describe, expect, test, vi } from 'vitest';
import { scanOdometerPhoto } from './scanOdometer';
import type { OcrResult } from './ocr';
import { KILOMETERS_PER_MILE } from '../domain/units';

/**
 * A dashboard photo in, an odometer reading out (#143). The image pipeline is
 * stubbed as in `importReceipt.dom.test.ts`: the decisions are under test, not
 * the pixels.
 */
function stubImagePipeline(): void {
  vi.stubGlobal(
    'createImageBitmap',
    async () => ({ width: 1200, height: 1600, close: () => {} }) as unknown as ImageBitmap,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => ({ drawImage: () => {} }) as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(new Blob([new Uint8Array([1, 2, 3])])));
}

const photo = (): Blob => new Blob([new Uint8Array(2048)], { type: 'image/jpeg' });

const reads =
  (lines: string[]): (() => Promise<OcrResult>) =>
  async () => ({ ok: true, lines, confidence: 80 });

const MILES = { unit: 'miles', previousMiles: 42_150, typicalMiles: 320 } as const;

beforeEach(() => {
  stubImagePipeline();
});

describe('a readable dashboard', () => {
  test('several numbers on the cluster: the odometer is the one offered', async () => {
    const outcome = await scanOdometerPhoto(photo(), MILES, {
      recognise: reads(['12:45', '72°F', 'TRIP A 234.5', '0 MPH', '42460']),
    });
    expect(outcome).toEqual({
      ok: true,
      reading: { shown: 42_460, miles: 42_460, validation: { kind: 'plausible', milesSinceLast: 310 } },
    });
  });

  test('a kilometre cluster comes back in canonical miles too', async () => {
    const outcome = await scanOdometerPhoto(
      photo(),
      { unit: 'kilometers', previousMiles: 10_000, typicalMiles: 300 },
      { recognise: reads(['16576 km']) },
    );
    expect(outcome.ok && outcome.reading.shown).toBe(16_576);
    expect(outcome.ok && outcome.reading.miles).toBeCloseTo(16_576 / KILOMETERS_PER_MILE, 6);
  });

  test('an implausible jump is offered with its warning, not dropped', async () => {
    const outcome = await scanOdometerPhoto(photo(), MILES, { recognise: reads(['99999']) });
    expect(outcome.ok && outcome.reading.validation.kind).toBe('implausiblyFar');
  });
});

describe('a dashboard with nothing to offer', () => {
  test('no number found says so', async () => {
    const outcome = await scanOdometerPhoto(photo(), MILES, { recognise: reads(['12:45', 'D', 'ECO']) });
    expect(outcome.ok).toBe(false);
    expect(!outcome.ok && outcome.message).toMatch(/no odometer reading/i);
  });

  test('a reader that did not load says so, with its detail', async () => {
    const outcome = await scanOdometerPhoto(photo(), MILES, {
      recognise: async () => ({ ok: false, reason: 'unavailable', detail: 'offline' }),
    });
    expect(!outcome.ok && outcome.message).toMatch(/could not be loaded.*offline/i);
  });

  test('a file that is not an image is refused before any reading', async () => {
    vi.stubGlobal('createImageBitmap', async () => {
      throw new Error('not an image');
    });
    const recognise = vi.fn(reads(['42460']));
    const outcome = await scanOdometerPhoto(new Blob([new Uint8Array(2048)]), MILES, { recognise });
    expect(outcome.ok).toBe(false);
    expect(recognise).not.toHaveBeenCalled();
  });
});
