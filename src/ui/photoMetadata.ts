/**
 * The capture date embedded in a photo.
 *
 * Worth reading because a receipt is usually photographed *after* the fill-up,
 * sometimes days later — so the printed date on the receipt beats the file's,
 * and the file's beats "now". This supplies the middle rung.
 *
 * GPS is deliberately **not** read, even though the metadata often carries it.
 * Location capture was dropped from this port by decision, and quietly
 * harvesting a coordinate from a photo would reintroduce it through the back
 * door — exactly the kind of thing the privacy posture is supposed to prevent.
 * Only the EXIF directory is parsed; the GPS one is switched off.
 *
 * Turning the tags into a date is `domain/scanning/exifDate.ts`, which holds
 * the trap that left every photo dateless until #207.
 */

import { CREATE_DATE, DATE_TIME_ORIGINAL, exifCaptureDate } from '../domain/scanning/exifDate';

/**
 * What the `mini` build is asked for: the two date tags, by number — it has no
 * dictionary to look a name up in — and no other directory.
 */
const OPTIONS = {
  ifd0: false,
  exif: [DATE_TIME_ORIGINAL, CREATE_DATE],
  gps: false,
  interop: false,
  ifd1: false,
};

/**
 * The photo's capture date, or `null`.
 *
 * `exifr` is imported lazily: most fill-ups are typed by hand and never touch
 * this path, so its parser should not sit in the initial bundle.
 */
export async function photoCaptureDate(file: Blob, now: Date = new Date()): Promise<Date | null> {
  try {
    // The `mini` build rather than the default: this needs two date tags, and
    // the full parser is three times the size for formats a fuel receipt will
    // never be in.
    const { parse } = await import('exifr/dist/mini.esm.mjs');
    return exifCaptureDate(await parse(file, OPTIONS), now);
  } catch {
    // No EXIF, an unreadable header, or a browser that would not parse it.
    // A missing capture date is normal, not an error.
    return null;
  }
}
