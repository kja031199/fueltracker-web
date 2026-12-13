import { describe, expect, test } from 'vitest';
import { addMonths } from './dashboardTimeRange';
import {
  latestKnownOdometer,
  makeServiceInterval,
  makeServiceIntervals,
  serviceDue,
  serviceDueList,
  SUGGESTED_SERVICE_INTERVALS,
} from './serviceDue';

const DAY = 24 * 60 * 60 * 1000;
const OIL = makeServiceInterval({ miles: 5000, months: 6 })!;

describe('an interval (#6)', () => {
  test('holds a distance, a number of months, or both', () => {
    expect(makeServiceInterval({ miles: 5000 })).toEqual({ miles: 5000, months: null });
    expect(makeServiceInterval({ months: 12 })).toEqual({ miles: null, months: 12 });
    expect(OIL).toEqual({ miles: 5000, months: 6 });
  });

  test('needs at least one', () => {
    expect(makeServiceInterval({})).toBeNull();
    expect(makeServiceInterval({ miles: null, months: null })).toBeNull();
  });

  test('refuses a zero, negative or non-finite distance', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(makeServiceInterval({ miles: bad, months: 6 }), String(bad)).toBeNull();
    }
  });

  test('refuses months that are not a positive whole number', () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(makeServiceInterval({ miles: 5000, months: bad }), String(bad)).toBeNull();
    }
  });
});

describe('the latest known odometer', () => {
  test('is the highest of the fill-ups and the service records', () => {
    expect(latestKnownOdometer([10_000, 12_000], [{ odometer: 12_500 }, { odometer: null }])).toBe(12_500);
    expect(latestKnownOdometer([10_000, 12_000], [{ odometer: 11_000 }])).toBe(12_000);
  });

  test('is null with nothing to read', () => {
    expect(latestKnownOdometer([], [])).toBeNull();
    expect(latestKnownOdometer([], [{ odometer: null }])).toBeNull();
  });

  test('ignores readings no gate would have let in', () => {
    expect(latestKnownOdometer([Number.POSITIVE_INFINITY, Number.NaN, -5, 0, 9_000], [])).toBe(9_000);
  });
});

describe('when a service is due', () => {
  const now = new Date(2026, 6, 1);
  const lastOil = { kind: 'oil' as const, date: new Date(2026, 3, 1), odometer: 40_000 };

  test('with no service of that kind, there is nothing to measure from', () => {
    const due = serviceDue('oil', OIL, [{ ...lastOil, kind: 'brakes' }], 41_000, now);
    expect(due.status).toBe('noHistory');
    expect(due.dueOdometer).toBeNull();
    expect(due.dueDate).toBeNull();
  });

  test('is measured from the latest service of the kind, by distance and by months', () => {
    const older = { ...lastOil, date: new Date(2025, 9, 1), odometer: 35_000 };
    const due = serviceDue('oil', OIL, [older, lastOil], 41_000, now);
    expect(due.status).toBe('ok');
    expect(due.dueOdometer).toBe(45_000);
    expect(due.dueDate).toEqual(new Date(2026, 9, 1));
    expect(due.milesLeft).toBe(4_000);
  });

  test('the order of the records does not matter', () => {
    const older = { ...lastOil, date: new Date(2025, 9, 1), odometer: 35_000 };
    expect(serviceDue('oil', OIL, [lastOil, older], 41_000, now).dueOdometer).toBe(45_000);
  });

  test('is overdue once the odometer reaches the distance', () => {
    expect(serviceDue('oil', OIL, [lastOil], 45_000, now).status).toBe('overdue');
    expect(serviceDue('oil', OIL, [lastOil], 44_999, now).status).toBe('dueSoon');
  });

  test('is due soon within 10% of the distance', () => {
    expect(serviceDue('oil', OIL, [lastOil], 44_500, now).status).toBe('dueSoon');
    expect(serviceDue('oil', OIL, [lastOil], 44_499, now).status).toBe('ok');
  });

  test('is overdue once the months have passed', () => {
    const due = new Date(2026, 9, 1);
    expect(serviceDue('oil', OIL, [lastOil], 40_100, due).status).toBe('overdue');
    expect(serviceDue('oil', OIL, [lastOil], 40_100, new Date(due.getTime() - 1)).status).toBe('dueSoon');
  });

  test('is due soon within 10% of the months, or two weeks when that is longer', () => {
    // Six months from 1 April is 183 days; 10% of that is over 18 days.
    const sixMonths = new Date(2026, 9, 1);
    expect(serviceDue('oil', OIL, [lastOil], 40_100, new Date(sixMonths.getTime() - 18 * DAY)).status).toBe('dueSoon');
    expect(serviceDue('oil', OIL, [lastOil], 40_100, new Date(sixMonths.getTime() - 19 * DAY)).status).toBe('ok');
    // One month is 30 days; 10% is three, so the two weeks win.
    const monthly = makeServiceInterval({ months: 1 })!;
    const inAMonth = new Date(2026, 4, 1);
    expect(serviceDue('oil', monthly, [lastOil], null, new Date(inAMonth.getTime() - 14 * DAY)).status).toBe('dueSoon');
    expect(serviceDue('oil', monthly, [lastOil], null, new Date(inAMonth.getTime() - 15 * DAY)).status).toBe('ok');
  });

  test('the worse of distance and time wins', () => {
    // Far on distance, past on time.
    expect(serviceDue('oil', OIL, [lastOil], 40_100, new Date(2026, 11, 1)).status).toBe('overdue');
    // Fine on time, past on distance.
    expect(serviceDue('oil', OIL, [lastOil], 46_000, now).status).toBe('overdue');
  });

  test('a month interval clamps the day, as the time ranges do', () => {
    const endOfAugust = { ...lastOil, date: new Date(2026, 7, 31) };
    // Measured in September: a service dated after now is not "last" (#193).
    const september = new Date(2026, 8, 1);
    expect(serviceDue('oil', OIL, [endOfAugust], null, september).dueDate).toEqual(new Date(2027, 1, 28));
  });

  test('a last service with no odometer measures time only', () => {
    const due = serviceDue('oil', OIL, [{ ...lastOil, odometer: null }], 99_000, now);
    expect(due.dueOdometer).toBeNull();
    expect(due.milesLeft).toBeNull();
    expect(due.status).toBe('ok');
  });

  test('an unknown current odometer measures time only', () => {
    const due = serviceDue('oil', OIL, [lastOil], null, now);
    expect(due.dueOdometer).toBe(45_000);
    expect(due.milesLeft).toBeNull();
    expect(due.status).toBe('ok');
  });

  test('a distance-only interval never goes due on time', () => {
    const tyres = makeServiceInterval({ miles: 6000 })!;
    const due = serviceDue('tyres', tyres, [{ ...lastOil, kind: 'tyres' }], 41_000, new Date(2040, 0, 1));
    expect(due.dueDate).toBeNull();
    expect(due.status).toBe('ok');
  });

  test('a record with an invalid date is not a service to measure from', () => {
    const broken = { ...lastOil, date: new Date(Number.NaN) };
    expect(serviceDue('oil', OIL, [broken], 41_000, now).status).toBe('noHistory');
  });

  test('a service dated more than a day ahead is not "last": it would silence the reminder (#193)', () => {
    // A 2062 typed for 2026, or a member writing it on purpose, would push the
    // due date decades out. The real latest service still counts.
    const typo = { ...lastOil, date: new Date(2062, 3, 1), odometer: 40_500 };
    const due = serviceDue('oil', OIL, [lastOil, typo], 41_000, new Date(2026, 9, 2));
    expect(due.dueDate).toEqual(new Date(2026, 9, 1));
    expect(due.dueOdometer).toBe(45_000);
    expect(due.status).toBe('overdue');
  });

  test('only future-dated services of a kind leave nothing to measure from (#193)', () => {
    const typo = { ...lastOil, date: new Date(2062, 3, 1) };
    expect(serviceDue('oil', OIL, [typo], 41_000, now).status).toBe('noHistory');
  });

  test('a service up to a day ahead still counts: time zones and slow clocks (#193)', () => {
    const aDayAhead = { ...lastOil, date: new Date(now.getTime() + DAY) };
    const justPast = { ...lastOil, date: new Date(now.getTime() + DAY + 1000) };
    expect(serviceDue('oil', OIL, [lastOil, aDayAhead], 41_000, now).dueDate).toEqual(addMonths(aDayAhead.date, 6));
    expect(serviceDue('oil', OIL, [lastOil, justPast], 41_000, now).dueDate).toEqual(new Date(2026, 9, 1));
  });

  test("a current odometer below the last service's reads as the whole interval and more, never overdue (#193)", () => {
    // A mistyped service reading above every fill-up: due is measured from it,
    // and the distance left is more than the interval rather than negative.
    const due = serviceDue('oil', OIL, [lastOil], 39_000, now);
    expect(due.dueOdometer).toBe(45_000);
    expect(due.milesLeft).toBe(6_000);
    expect(due.status).toBe('ok');
  });
});

describe('the due list', () => {
  const now = new Date(2026, 6, 1);
  const services = [
    { kind: 'oil' as const, date: new Date(2026, 3, 1), odometer: 40_000 },
    { kind: 'inspection' as const, date: new Date(2025, 5, 1), odometer: null },
    { kind: 'tyres' as const, date: new Date(2026, 3, 1), odometer: 40_000 },
  ];

  test('has one row per kind with an interval, the most urgent first', () => {
    const list = serviceDueList(
      {
        brakes: makeServiceInterval({ months: 24 })!,
        tyres: makeServiceInterval({ miles: 6000 })!,
        oil: OIL,
        inspection: makeServiceInterval({ months: 12 })!,
      },
      services,
      44_600,
      now,
    );
    expect(list.map((row) => [row.kind, row.status])).toEqual([
      ['inspection', 'overdue'],
      ['oil', 'dueSoon'],
      ['tyres', 'ok'],
      ['brakes', 'noHistory'],
    ]);
  });

  test('is empty with no intervals', () => {
    expect(serviceDueList({}, services, 44_600, now)).toEqual([]);
  });
});

describe('adding months', () => {
  test('clamps to the last day of a shorter month, and handles years', () => {
    expect(addMonths(new Date(2026, 0, 31), 1)).toEqual(new Date(2026, 1, 28));
    expect(addMonths(new Date(2028, 1, 29), 12)).toEqual(new Date(2029, 1, 28));
    expect(addMonths(new Date(2026, 10, 15), 3)).toEqual(new Date(2027, 1, 15));
  });
});

describe('the suggested intervals', () => {
  test('pass the gate unchanged, so saving them stores exactly what was offered', () => {
    expect(makeServiceIntervals(SUGGESTED_SERVICE_INTERVALS)).toEqual(SUGGESTED_SERVICE_INTERVALS);
  });

  test('suggest nothing for a repair or "other", which have no schedule', () => {
    expect(SUGGESTED_SERVICE_INTERVALS).not.toHaveProperty('repair');
    expect(SUGGESTED_SERVICE_INTERVALS).not.toHaveProperty('other');
  });
});
