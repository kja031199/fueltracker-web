/**
 * The log nudge's "Not now" (#181), kept per account through `preferences.ts`.
 *
 * The decision is in `domain/logNudge.ts`; this is only storage and React
 * wiring, the split `backupNudge.ts` makes over `exportReminder.ts`. What is
 * stored is, per car, the date of the last fill-up when the nudge was
 * dismissed, so it stays hidden until a later fill-up is logged.
 *
 * A missing or hand-edited value reads as "never dismissed", which errs toward
 * showing the nudge; a refused write degrades the same way on the next load.
 */

import { useCallback, useMemo } from 'react';
import { logNudge } from '../domain/logNudge';
import { accountPreference, jsonCodec, useAccountPreference } from './preferences';

type Dismissals = Readonly<Record<string, number>>;

function isDismissals(value: unknown): value is Dismissals {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return Object.values(value).every((date) => typeof date === 'number' && Number.isFinite(date));
}

const DISMISSED = accountPreference('logNudgeDismissed', jsonCodec(isDismissals));

const NONE: Dismissals = {};

export interface LogNudge {
  /** The last fill-up's date when the nudge shows, or null. */
  readonly since: number | null;
  /** "Not now": hide it until the next fill-up. */
  readonly dismiss: () => void;
}

export function useLogNudge(vehicleId: string | null, fillUpDates: readonly number[], uid: string | null): LogNudge {
  const [dismissals, setDismissals] = useAccountPreference(DISMISSED, uid, NONE);
  const dismissedAt =
    vehicleId === null ? null : ((Object.hasOwn(dismissals, vehicleId) ? dismissals[vehicleId] : null) ?? null);
  const since = useMemo(
    () => (vehicleId === null ? null : logNudge(fillUpDates, dismissedAt, Date.now())),
    [vehicleId, fillUpDates, dismissedAt],
  );
  const dismiss = useCallback(() => {
    if (vehicleId === null || since === null) return;
    setDismissals({ ...dismissals, [vehicleId]: since });
  }, [vehicleId, since, dismissals, setDismissals]);
  return { since, dismiss };
}
