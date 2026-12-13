import { describe, expect, test } from 'vitest';
import { LOG_NUDGE_GAP_FACTOR, LOG_NUDGE_MIN_DAYS, logNudge, logNudgeThreshold, usualFillUpGap } from './logNudge';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 13, 12);

/** Fill-ups `gapDays` apart, the last one `ageDays` before NOW. */
function every(gapDays: number, count: number, ageDays: number): number[] {
  return Array.from({ length: count }, (_, i) => NOW - (ageDays + (count - 1 - i) * gapDays) * DAY);
}

describe('the usual gap between fill-ups (#181)', () => {
  test('is the median of the gaps, in any order of input', () => {
    expect(usualFillUpGap([0, 10 * DAY, 20 * DAY, 60 * DAY])).toBe(10 * DAY);
    expect(usualFillUpGap([60 * DAY, 0, 20 * DAY, 10 * DAY])).toBe(10 * DAY);
  });

  test('averages the middle two of an even number of gaps', () => {
    expect(usualFillUpGap([0, 10 * DAY, 30 * DAY])).toBe(15 * DAY);
  });

  test('is unknown with fewer than two fill-ups', () => {
    expect(usualFillUpGap([])).toBeNull();
    expect(usualFillUpGap([NOW])).toBeNull();
  });

  test('ignores dates no gate would have let in', () => {
    expect(usualFillUpGap([Number.NaN, 0, Number.POSITIVE_INFINITY, 10 * DAY])).toBe(10 * DAY);
  });
});

describe('when the log nudge starts', () => {
  test('is three weeks for a car with little or frequent history', () => {
    expect(LOG_NUDGE_MIN_DAYS).toBe(21);
    expect(logNudgeThreshold([])).toBe(21 * DAY);
    expect(logNudgeThreshold([NOW])).toBe(21 * DAY);
    expect(logNudgeThreshold(every(7, 5, 0))).toBe(21 * DAY);
  });

  test('is one and a half usual gaps for a car filled up less often', () => {
    expect(LOG_NUDGE_GAP_FACTOR).toBe(1.5);
    expect(logNudgeThreshold(every(20, 5, 0))).toBe(30 * DAY);
  });

  test('is three weeks exactly where 1.5 gaps is also three weeks', () => {
    expect(logNudgeThreshold(every(14, 5, 0))).toBe(21 * DAY);
  });
});

describe('the log nudge (#181)', () => {
  test('says nothing for a car with no fill-ups', () => {
    expect(logNudge([], null, NOW)).toBeNull();
  });

  test('names the last fill-up once it is older than the threshold, not before', () => {
    const atThreshold = [NOW - 21 * DAY];
    expect(logNudge(atThreshold, null, NOW)).toBeNull();
    const justOver = [NOW - 21 * DAY - 1];
    expect(logNudge(justOver, null, NOW)).toBe(justOver[0]);
  });

  test('with one fill-up, three weeks is enough', () => {
    expect(logNudge([NOW - 22 * DAY], null, NOW)).toBe(NOW - 22 * DAY);
  });

  test('waits longer for a car filled up every three weeks', () => {
    const history = every(21, 4, 25); // usual 21 days → 31.5 days
    expect(logNudge(history, null, NOW)).toBeNull();
    expect(logNudge(every(21, 4, 32), null, NOW)).toBe(NOW - 32 * DAY);
  });

  test('a fill-up dated ahead of the clock counts as just logged, never as a negative age', () => {
    expect(logNudge([NOW - 90 * DAY, NOW + 2 * DAY], null, NOW)).toBeNull();
    // However far ahead: a date a year out is not "a year late".
    expect(logNudge([NOW + 365 * DAY], null, NOW)).toBeNull();
  });

  test('ignores dates no gate would have let in', () => {
    expect(logNudge([Number.NaN, NOW - 30 * DAY], null, NOW)).toBe(NOW - 30 * DAY);
    expect(logNudge([Number.NaN], null, NOW)).toBeNull();
  });

  describe('"Not now"', () => {
    const last = NOW - 40 * DAY;

    test('hides it while the last fill-up is the one it was dismissed at', () => {
      expect(logNudge([last], last, NOW)).toBeNull();
    });

    test('lasts until the next fill-up, which starts the count again', () => {
      const next = NOW - 30 * DAY;
      expect(logNudge([last, next], last, NOW)).toBe(next);
    });

    test('a fill-up logged with an earlier date does not bring it back', () => {
      expect(logNudge([NOW - 60 * DAY, last], last, NOW)).toBeNull();
    });
  });
});
