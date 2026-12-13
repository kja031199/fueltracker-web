/**
 * How things are put into words on screen (#94).
 *
 * These were in `domain/format.ts`, which made the domain layer the place
 * English sentences were built: "just now", "partial fill", "the fill-up of …".
 * The domain now hands over values, and the screens phrase them here — which
 * is what would let them be translated. Numbers, money and dates are still
 * formatted by `domain/format.ts`, which has no words in it.
 *
 * @trap #94 — `domain/` returns numbers and the UI writes the words: the KPIs
 * (`kpiText.ts`), the weekday insight (`insightText.ts`), chart summaries
 * (`charts/chartSummary.ts`) and the fill-up and vehicle phrasing here. Each
 * phraser defaults to US units and `US_STYLE`, reproducing the old strings byte
 * for byte.
 */

import type { UnitPreferences } from '../domain/units';
import { countOf, distance, formatDate, US_STYLE, volume } from '../domain/format';
import type { ServiceKind } from '../domain/serviceDraft';
import type { ServiceDue } from '../domain/serviceDue';
import { serviceKindLabel } from './words';

/**
 * "3 minutes ago", falling back to a date once it stops being recent — the
 * last sync, the last backup. A time ahead of the clock (a skewed device)
 * reads as "just now", never a negative age. Moved from Settings (#93).
 */
export function describeSince(at: number | null, now: number = Date.now(), locale = US_STYLE.locale): string {
  // Not a number reads as never, rather than as "Invalid Date".
  if (at === null || !Number.isFinite(at)) return 'not yet';
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return countOf(minutes, { one: '# minute ago', other: '# minutes ago' }, locale);
  const hours = Math.round(minutes / 60);
  if (hours < 24) return countOf(hours, { one: '# hour ago', other: '# hours ago' }, locale);
  return formatDate(at, locale);
}

/** "2021 Honda Civic" under a car's name, or nothing when only the year is known. Moved from Vehicles (#93). */
export function vehicleSubtitle(vehicle: {
  readonly year: number;
  readonly make: string;
  readonly model: string;
}): string {
  const parts = [String(vehicle.year), vehicle.make, vehicle.model].filter((p) => p !== '');
  const joined = parts.join(' ');
  return joined === String(vehicle.year) ? '' : joined;
}

/**
 * Who a person is shown as (#93): their name, else their email, else the
 * fallback. Trimmed, so a name of only spaces shows the email instead of a
 * blank. Written four times as `name || email` before.
 */
export function displayName(person: { readonly name: string; readonly email: string }, fallback = 'someone'): string {
  return person.name.trim() || person.email.trim() || fallback;
}

/**
 * Who a person who shares a car is (#81): the name they chose, **with** the
 * email Google verified — `Sam (sam@example.com)`.
 *
 * A name is whatever a person typed, so a member could call themselves the
 * owner and their rows would read as the owner's. The email can't be chosen:
 * the rules let a member join only with their own verified address. So it is
 * always shown, and a name never stands in for it — not even one that looks
 * like an email. Just the email when the name is blank or the same address.
 */
export function verifiedName(person: { readonly name: string; readonly email: string }, fallback = 'someone'): string {
  const name = person.name.trim();
  const email = person.email.trim();
  if (email === '') return name || fallback;
  if (name === '' || name.toLowerCase() === email.toLowerCase()) return email;
  return `${name} (${email})`;
}

/**
 * The grey line under a fill-up (#93): volume, distance and grade in the
 * reader's units, then what is unusual about it. "Missed previous" only where
 * asked — it is a fact about the reader's own log, which a fill-up sent by
 * link does not have.
 */
export function fillUpFacts(
  entry: {
    readonly gallons: number;
    readonly odometer: number;
    readonly fuelGrade: string;
    readonly isFullTank: boolean;
    readonly missedPreviousFillUp?: boolean;
  },
  units: UnitPreferences,
  options: { readonly missed?: boolean; readonly locale?: string } = {},
): string[] {
  const locale = options.locale ?? US_STYLE.locale;
  const facts = [
    volume(entry.gallons, units.volume, true, locale),
    distance(entry.odometer, units.distance, true, locale),
    entry.fuelGrade,
  ];
  if (!entry.isFullTank) facts.push('partial fill');
  if (options.missed === true && entry.missedPreviousFillUp === true) facts.push('missed previous');
  return facts;
}

/**
 * Which fill-up a row's buttons are for (#95): "the fill-up of 05/01/2026 at
 * 10,000 mi". A list of buttons all named "Edit" is a list of guesses to a
 * screen reader. The odometer reading is part of it so that two fill-ups on
 * one day are still two names.
 */
export function fillUpName(
  entry: { readonly date: number; readonly odometer: number },
  units: UnitPreferences,
  locale = US_STYLE.locale,
): string {
  return `the fill-up of ${formatDate(entry.date, locale)} at ${distance(entry.odometer, units.distance, true, locale)}`;
}

/**
 * Which service a row's buttons are for (#6, #95's rule): "the oil change of
 * 03/01/2025 at 12,000 mi". A service may have no odometer reading — a
 * registration renewal — and is then named by its kind and date alone.
 */
export function serviceName(
  entry: { readonly date: number; readonly kind: ServiceKind; readonly odometer: number | null },
  units: UnitPreferences,
  locale = US_STYLE.locale,
): string {
  const at = entry.odometer === null ? '' : ` at ${distance(entry.odometer, units.distance, true, locale)}`;
  return `the ${serviceKindLabel(entry.kind).toLowerCase()} of ${formatDate(entry.date, locale)}${at}`;
}

/** A service's grey facts line: its reading, where it was done, and whether a receipt is kept. */
export function serviceFacts(
  entry: { readonly odometer: number | null; readonly shop: string; readonly hasReceipt: boolean },
  units: UnitPreferences,
  locale = US_STYLE.locale,
): string[] {
  const facts: string[] = [];
  if (entry.odometer !== null) facts.push(distance(entry.odometer, units.distance, true, locale));
  if (entry.shop !== '') facts.push(entry.shop);
  if (entry.hasReceipt) facts.push('receipt kept');
  return facts;
}

/**
 * When a reminder falls due (#6): "Due at 15,000 mi or by Jun 1, 2026" —
 * whichever measures the interval has — or why it cannot say.
 */
export function serviceDueWhen(due: ServiceDue, units: UnitPreferences, locale = US_STYLE.locale): string {
  if (due.status === 'noHistory') return `Log a ${serviceKindLabel(due.kind).toLowerCase()} to start counting.`;
  const parts: string[] = [];
  if (due.dueOdometer !== null) parts.push(`at ${distance(due.dueOdometer, units.distance, true, locale)}`);
  if (due.dueDate !== null) parts.push(`by ${formatDate(due.dueDate.getTime(), locale)}`);
  if (parts.length === 0) return 'Its last one has no odometer reading to count from.';
  return `${due.status === 'overdue' ? 'Was due' : 'Due'} ${parts.join(' or ')}.`;
}

/**
 * A reminder in brief, for the dashboard's card (#181): "1,000 mi over · due
 * Jun 1, 2026" — the distance left or over and/or the due date, whichever the
 * interval measures. A date already past reads "was due".
 */
export function serviceDueBrief(
  due: ServiceDue,
  units: UnitPreferences,
  locale = US_STYLE.locale,
  now: number = Date.now(),
): string {
  const parts: string[] = [];
  if (due.milesLeft !== null) {
    const amount = distance(Math.abs(due.milesLeft), units.distance, true, locale);
    parts.push(due.milesLeft > 0 ? `${amount} left` : `${amount} over`);
  }
  if (due.dueDate !== null) {
    const at = due.dueDate.getTime();
    parts.push(`${at <= now ? 'was due' : 'due'} ${formatDate(at, locale)}`);
  }
  return parts.join(' · ');
}

/** The log nudge (#181): "No fill-up logged since Nov 2, 2026." */
export function logNudgeText(since: number, locale = US_STYLE.locale): string {
  return `No fill-up logged since ${formatDate(since, locale)}.`;
}

/**
 * Rows kept with a date before 1990 or in the future (#193), after a restore
 * or a sync: "1 row from your account is dated … — check its date". Kept, so
 * nothing is lost; said, because a 2062 service silences its reminder.
 */
export function datedOutOfRangeText(count: number, fromAccount: boolean, locale = US_STYLE.locale): string {
  const from = fromAccount ? ' from your account' : '';
  return countOf(
    count,
    {
      one: `# row${from} is dated before 1990 or in the future and was kept as it is — check its date`,
      other: `# rows${from} are dated before 1990 or in the future and were kept as they are — check their dates`,
    },
    locale,
  );
}
