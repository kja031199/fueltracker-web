/**
 * The dashboard's "Due and overdue" card (#181), for the selected car.
 *
 * - **Service items:** what is Overdue or Due soon from `useServiceDue()`,
 *   most urgent first, each linking to the Service tab. They cannot be
 *   dismissed: servicing the car clears them.
 * - **The log nudge:** "No fill-up logged since …" once the last fill-up is
 *   past `domain/logNudge.ts`'s threshold. "Not now" hides it until the next
 *   fill-up, per account (`logNudge.ts`).
 * - **Nothing due, nothing to nudge:** the card does not render. No "all
 *   good" filler.
 *
 * Read-only over existing data, and in-app only (#4): the card says so.
 */
import type { ReactElement } from 'react';
import { useId, useMemo } from 'react';
import { useFuelLog } from './fuelLog';
import { useDisplay, useUnits } from './session';
import { useServiceDue } from './useServiceDue';
import { useLogNudge } from './logNudge';
import { hashFor } from './useTabRoute';
import { dueStatusLabel, serviceKindLabel } from './words';
import { logNudgeText, serviceDueBrief } from './wording';

export function DueCard(): ReactElement | null {
  const idBase = useId();
  const { units } = useUnits();
  const { locale } = useDisplay().style;
  const { selectedVehicleId, fillUps, me } = useFuelLog();
  const due = useServiceDue().filter((row) => row.status === 'overdue' || row.status === 'dueSoon');
  const dates = useMemo(() => fillUps.map((record) => record.date), [fillUps]);
  const nudge = useLogNudge(selectedVehicleId, dates, me);

  if (due.length === 0 && nudge.since === null) return null;

  const headingId = `${idBase}-due-heading`;
  return (
    <section className="card space-above" aria-labelledby={headingId}>
      <h2 className="card__title" id={headingId}>
        Due and overdue
      </h2>
      {due.length > 0 && (
        <ul className="list-plain">
          {due.map((row) => (
            <li key={row.kind} className={row.status === 'overdue' ? 'warning' : undefined}>
              <a href={hashFor('service')}>
                <strong>{serviceKindLabel(row.kind)}</strong> — {dueStatusLabel(row.status)}.
              </a>{' '}
              <span className="note flush">{serviceDueBrief(row, units, locale)}</span>
            </li>
          ))}
        </ul>
      )}
      {nudge.since !== null && (
        <p>
          {logNudgeText(nudge.since, locale)}{' '}
          {/* Named for what it hides: the backup banner has a "Not now" too (#95). */}
          <button
            className="button button--secondary"
            type="button"
            aria-label="Not now: hide until the next fill-up"
            onClick={nudge.dismiss}
          >
            Not now
          </button>
        </p>
      )}
      <p className="note">Reminders appear only when you open the app.</p>
    </section>
  );
}
