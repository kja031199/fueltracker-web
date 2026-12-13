import { addMonths } from './dashboardTimeRange';
import { ENTRY_DATE_SLACK_MS } from './entryDate';
import { SERVICE_KINDS, type ServiceKind } from './serviceDraft';

/**
 * When a service is next due (#6), measured in-app only: the web cannot
 * remind anyone while the app is closed without a server (#4).
 *
 * An interval is a distance (canonical miles), a number of months, or both —
 * "oil: 5,000 mi or 6 months". Due is measured from the **latest** service of
 * that kind, against the vehicle's latest known odometer: the highest reading
 * among its fill-ups and its service records, so logging a service advances it.
 *
 * - **Overdue** once the odometer reaches the distance, or the months have
 *   passed.
 * - **Due soon** within 10% of the distance, or within 10% of the months or
 *   two weeks, whichever window is longer.
 * - The worse of the two measures wins.
 *
 * @trap #193 — A service dated **more than a day after now** is never "last".
 * The gates refuse such a date on entry, but a row already stored or pulled
 * keeps its date (`entryDate.ts`), and one typed as 2062 for 2026 — or written
 * by a shared car's member on purpose — would push the due date decades out
 * and silence that kind's reminders.
 */
export interface ServiceInterval {
  readonly miles: number | null;
  readonly months: number | null;
}

/** An interval, or `null` without at least one positive, finite measure. */
export function makeServiceInterval(input: { miles?: number | null; months?: number | null }): ServiceInterval | null {
  const miles = input.miles ?? null;
  const months = input.months ?? null;
  if (miles === null && months === null) return null;
  if (miles !== null && !(Number.isFinite(miles) && miles > 0)) return null;
  if (months !== null && !(Number.isInteger(months) && months > 0)) return null;
  return { miles, months };
}

/** A car's intervals, by kind; a kind with none is absent. */
export type ServiceIntervals = Readonly<Partial<Record<ServiceKind, ServiceInterval>>>;

/**
 * The gate for a car's intervals: every known kind whose interval
 * `makeServiceInterval` accepts, and nothing else. What the store writes and
 * the decoder reads, so a stored set always passes it.
 */
export function makeServiceIntervals(
  input: Readonly<Partial<Record<ServiceKind, { miles?: number | null; months?: number | null }>>>,
): ServiceIntervals {
  const intervals: Partial<Record<ServiceKind, ServiceInterval>> = {};
  for (const kind of SERVICE_KINDS) {
    const raw = input[kind];
    const interval = raw === undefined ? null : makeServiceInterval(raw);
    if (interval !== null) intervals[kind] = interval;
  }
  return intervals;
}

/**
 * Intervals the app offers for a car (#6): common advice, in canonical miles
 * and months. Offered, never applied silently — the reader fills them into the
 * form, can change them, and saves. A repair or "other" has no schedule.
 */
export const SUGGESTED_SERVICE_INTERVALS: ServiceIntervals = {
  oil: { miles: 5_000, months: 6 },
  tyres: { miles: 6_000, months: null },
  brakes: { miles: null, months: 12 },
  battery: { miles: null, months: 48 },
  inspection: { miles: null, months: 12 },
  registration: { miles: null, months: 12 },
};

/** A positive, finite reading: what a gate would have let in. */
function isReading(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value > 0;
}

/** The highest reading among the fill-ups and the service records. */
export function latestKnownOdometer(
  fillUpOdometers: readonly number[],
  services: readonly { readonly odometer: number | null }[],
): number | null {
  let latest: number | null = null;
  for (const reading of [...fillUpOdometers, ...services.map((s) => s.odometer)]) {
    if (isReading(reading) && (latest === null || reading > latest)) latest = reading;
  }
  return latest;
}

export interface ServiceHistoryEntry {
  readonly kind: ServiceKind;
  readonly date: Date;
  readonly odometer: number | null;
}

/** Most urgent first; the list sorts on it. */
export const DUE_STATUSES = ['overdue', 'dueSoon', 'ok', 'noHistory'] as const;
export type DueStatus = (typeof DUE_STATUSES)[number];

export interface ServiceDue {
  readonly kind: ServiceKind;
  readonly status: DueStatus;
  /** The reading it is due at, or `null` when distance cannot be measured. */
  readonly dueOdometer: number | null;
  readonly dueDate: Date | null;
  /** Miles until `dueOdometer`, negative once past; `null` when unknown. */
  readonly milesLeft: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const SOON_FRACTION = 0.1;
const SOON_MIN_MS = 14 * DAY_MS;

function worse(a: DueStatus, b: DueStatus): DueStatus {
  return DUE_STATUSES.indexOf(a) <= DUE_STATUSES.indexOf(b) ? a : b;
}

/** The due state of one kind, from every service record of the vehicle. */
export function serviceDue(
  kind: ServiceKind,
  interval: ServiceInterval,
  services: readonly ServiceHistoryEntry[],
  latestOdometer: number | null,
  now: Date,
): ServiceDue {
  let last: ServiceHistoryEntry | null = null;
  for (const s of services) {
    if (s.kind !== kind || !Number.isFinite(s.date.getTime())) continue;
    if (s.date.getTime() > now.getTime() + ENTRY_DATE_SLACK_MS) continue;
    if (last === null || s.date.getTime() > last.date.getTime()) last = s;
  }
  if (last === null) return { kind, status: 'noHistory', dueOdometer: null, dueDate: null, milesLeft: null };

  let status: DueStatus = 'ok';

  let dueOdometer: number | null = null;
  let milesLeft: number | null = null;
  if (interval.miles !== null && isReading(last.odometer)) {
    dueOdometer = last.odometer + interval.miles;
    if (isReading(latestOdometer)) {
      milesLeft = dueOdometer - latestOdometer;
      if (milesLeft <= 0) status = worse(status, 'overdue');
      else if (milesLeft <= interval.miles * SOON_FRACTION) status = worse(status, 'dueSoon');
    }
  }

  let dueDate: Date | null = null;
  if (interval.months !== null) {
    dueDate = addMonths(last.date, interval.months);
    const left = dueDate.getTime() - now.getTime();
    const window = Math.max(SOON_MIN_MS, (dueDate.getTime() - last.date.getTime()) * SOON_FRACTION);
    if (left <= 0) status = worse(status, 'overdue');
    else if (left <= window) status = worse(status, 'dueSoon');
  }

  return { kind, status, dueOdometer, dueDate, milesLeft };
}

/** One row per kind with an interval, most urgent first, then in kind order. */
export function serviceDueList(
  intervals: ServiceIntervals,
  services: readonly ServiceHistoryEntry[],
  latestOdometer: number | null,
  now: Date,
): ServiceDue[] {
  const rows: ServiceDue[] = [];
  for (const kind of SERVICE_KINDS) {
    const interval = intervals[kind];
    if (interval !== undefined) rows.push(serviceDue(kind, interval, services, latestOdometer, now));
  }
  // A stable sort keeps kind order within a status.
  return rows.sort((a, b) => DUE_STATUSES.indexOf(a.status) - DUE_STATUSES.indexOf(b.status));
}
