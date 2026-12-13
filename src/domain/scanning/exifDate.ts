/**
 * The capture date in a photo's EXIF tags (#207).
 *
 * The reader (`ui/photoMetadata.ts`) uses exifr's `mini` build, which has no
 * tag dictionary and no value revivers: it hands back tags by number, each
 * date as the string the camera wrote (`2026:10:12 08:30:00`). This turns
 * those into a `Date`, or `null`, and is pure so it can be tested with crafted
 * tags (#196).
 *
 * An EXIF date carries no zone: it is the camera's wall-clock time, so it is
 * read as local time, as exifr's full build would.
 *
 * @trap #207 — The `mini` build throws when asked for a tag by name, and the
 * reader turns any throw into "no date". Asking for `DateTimeOriginal` by name
 * made every photo dateless, silently. Read tags by number here,
 * and test the reader on a real EXIF file (`src/test/exifJpeg.ts`), never only
 * on a stub or a blank photo.
 */

/** EXIF 0x9003: when the picture was taken. */
export const DATE_TIME_ORIGINAL = 36867;
/** EXIF 0x9004: when it was stored; the fallback. */
export const CREATE_DATE = 36868;

/** A day of clock skew, matching the receipt parser's own allowance. */
const SKEW_MS = 86_400_000;

const EARLIEST_YEAR = 1990;

const EXIF_DATE = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})\s*$/;

/** `YYYY:MM:DD HH:MM:SS` as local time, or `null` when it names no real moment. */
function parseExifDate(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const match = EXIF_DATE.exec(value);
  if (match === null) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const date = new Date(year, month - 1, day, hour, minute, second);
  // `Date` rolls an overflow into the next unit (31 September is 1 October);
  // a field that did not survive the round trip was not a real date.
  const exact =
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day &&
    date.getHours() === hour &&
    date.getMinutes() === minute &&
    date.getSeconds() === second;
  return exact ? date : null;
}

/** Rejects a date that cannot be a photo of a past fuel purchase. */
function plausible(date: Date, now: Date): boolean {
  if (date.getTime() > now.getTime() + SKEW_MS) return false;
  return date.getFullYear() >= EARLIEST_YEAR;
}

/** The photo's capture date from its tags, or `null`. */
export function exifCaptureDate(tags: unknown, now: Date): Date | null {
  if (typeof tags !== 'object' || tags === null || Array.isArray(tags)) return null;
  for (const tag of [DATE_TIME_ORIGINAL, CREATE_DATE]) {
    if (!Object.hasOwn(tags, tag)) continue;
    const date = parseExifDate((tags as Record<number, unknown>)[tag]);
    if (date !== null && plausible(date, now)) return date;
  }
  return null;
}
