/**
 * Whether to nudge the reader to log a fill-up (#181, option 1 of #4), as a
 * pure decision.
 *
 * Mirrors `exportReminder.ts`: no storage, no UI, so the rule is tested at its
 * edges rather than inferred from a render. The dashboard's "Due and overdue"
 * card shows the nudge; `ui/logNudge.ts` stores its dismissal.
 *
 * ## The rule
 *
 * The selected car's last fill-up is "overdue" once it is older than **the
 * larger of 21 days and 1.5 × the car's usual gap between fill-ups**. The usual
 * gap is the median gap, so one long holiday does not stretch it. Three weeks
 * is the floor: a car filled up weekly should not be nudged after ten days.
 *
 * - **No fill-ups:** nothing to nudge about. The dashboard already says how to
 *   log the first one.
 * - **One fill-up:** there is no gap yet, so the floor applies.
 * - **A date ahead of the clock** (a skewed device, or one synced from such a
 *   device) counts as just logged: its age is negative, which never exceeds
 *   a threshold, so no clamp is needed.
 * - **"Not now"** records the last fill-up's date. The nudge stays hidden while
 *   no later fill-up exists, so it returns only after the next one is logged
 *   and has itself grown old. A fill-up entered with an earlier date does not
 *   count as the next.
 *
 * In-app only, like the service reminders: measured when the dashboard draws,
 * so it reaches nobody while the app is closed (#4).
 */

/** Never nudge sooner than this. */
export const LOG_NUDGE_MIN_DAYS = 21;

/** Or this many usual gaps, whichever is longer. */
export const LOG_NUDGE_GAP_FACTOR = 1.5;

const DAY_MS = 24 * 60 * 60 * 1000;

function finiteSorted(dates: readonly number[]): number[] {
  return dates.filter((date) => Number.isFinite(date)).sort((a, b) => a - b);
}

/** The median gap between consecutive fill-ups in ms, or null with fewer than two. */
export function usualFillUpGap(dates: readonly number[]): number | null {
  const sorted = finiteSorted(dates);
  if (sorted.length < 2) return null;
  const gaps = sorted.slice(1).map((date, i) => date - (sorted[i] ?? date));
  gaps.sort((a, b) => a - b);
  const middle = Math.floor(gaps.length / 2);
  const upper = gaps[middle] ?? 0;
  return gaps.length % 2 === 1 ? upper : (upper + (gaps[middle - 1] ?? upper)) / 2;
}

/** How old the last fill-up may get, in ms, before the nudge shows. */
export function logNudgeThreshold(dates: readonly number[]): number {
  const usual = usualFillUpGap(dates);
  const floor = LOG_NUDGE_MIN_DAYS * DAY_MS;
  return usual === null ? floor : Math.max(floor, usual * LOG_NUDGE_GAP_FACTOR);
}

/**
 * The last fill-up's date when the nudge should show, or null.
 *
 * @param dismissedAt the last fill-up's date when "Not now" was pressed, or null.
 */
export function logNudge(dates: readonly number[], dismissedAt: number | null, now: number): number | null {
  const sorted = finiteSorted(dates);
  const last = sorted.at(-1);
  if (last === undefined) return null;
  if (dismissedAt !== null && last <= dismissedAt) return null;
  return now - last > logNudgeThreshold(sorted) ? last : null;
}
