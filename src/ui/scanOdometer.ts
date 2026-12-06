/**
 * A dashboard photo in, an odometer reading out (#143).
 *
 * The same bounded intake and on-demand reader as a receipt
 * (`importReceipt.ts`), then `readOdometer`, which works in the reader's unit.
 * Only the number comes back: the photo is not kept, because a dashboard is
 * not a receipt and nothing asks for it later.
 *
 * What comes back is a **suggestion**. The form shows it and fills the field
 * only when the reader says so — a plausible wrong mileage would quietly
 * stretch or squash a tank's economy.
 */

import { describeFailure, prepareImage } from './receiptImage';
import { describeOcrFailure, recognise } from './ocr';
import type { OcrResult } from './ocr';
import { readOdometer } from '../domain/scanning/odometerScanParser';
import type { OdometerReading, ReadOdometerContext } from '../domain/scanning/odometerScanParser';

export type OdometerScanOutcome =
  { readonly ok: true; readonly reading: OdometerReading } | { readonly ok: false; readonly message: string };

/** Injected so tests can drive this without loading Tesseract. */
export interface OdometerScanDeps {
  readonly recognise: (image: Blob) => Promise<OcrResult>;
}

export async function scanOdometerPhoto(
  file: Blob,
  context: ReadOdometerContext,
  deps: Partial<OdometerScanDeps> = {},
): Promise<OdometerScanOutcome> {
  const read = deps.recognise ?? recognise;
  const prepared = await prepareImage(file);
  if (!prepared.ok) return { ok: false, message: describeFailure(prepared.reason) };

  const ocr = await read(prepared.image.forOcr);
  if (!ocr.ok) return { ok: false, message: describeOcrFailure(ocr.reason, ocr.detail) };

  const reading = readOdometer(ocr.lines, context);
  if (reading === null) {
    return {
      ok: false,
      message:
        'No odometer reading found in that photo. Segment-style digits often cannot be read; try a closer, straighter shot, or just type it in.',
    };
  }
  return { ok: true, reading };
}
