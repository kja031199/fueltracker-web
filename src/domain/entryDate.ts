/**
 * When a new or edited entry can have happened (#193): from 1 January 1990,
 * local time, up to **one day** after now. The day is for time zones and slow
 * clocks, not the future.
 *
 * One rule, shared by both write gates (`makeFuelEntryDraft`,
 * `makeServiceDraft`) and by the doors that read a date from outside — a link
 * (`data/fillUpLink.ts`), another app's file (`data/foreignCsv.ts`) and a
 * photo's EXIF tags (`scanning/exifDate.ts`).
 *
 * @trap #193 — A row already stored, pulled or restored is **not** refused
 * for its date: the gates take `now: null` for it, so nobody loses data to a
 * clock. Bound only what is being entered or edited, and never pass `null`
 * from a form, a link or an import.
 */

/** The first plausible moment: 1 January 1990, local midnight. */
export const EARLIEST_ENTRY_DATE = new Date(1990, 0, 1);

/** How far ahead of now a date may be: a day. */
export const ENTRY_DATE_SLACK_MS = 24 * 60 * 60 * 1000;

/** True when `date` is a real moment from 1990 up to a day after `now`. */
export function isPlausibleEntryDate(date: Date, now: Date): boolean {
  const time = date.getTime();
  if (!Number.isFinite(time)) return false;
  return time >= EARLIEST_ENTRY_DATE.getTime() && time <= now.getTime() + ENTRY_DATE_SLACK_MS;
}

/**
 * The gates' date check. `now` is a `Date` for an entry being made or edited;
 * `null` for a stored row, whose date need only be a real moment.
 */
export function isAcceptableEntryDate(date: Date, now: Date | null): boolean {
  if (now === null) return Number.isFinite(date.getTime());
  return isPlausibleEntryDate(date, now);
}
