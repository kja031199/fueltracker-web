import type { ReactElement } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ServiceRecord } from '../data/records';
import { countOf, formatDate } from '../domain/format';
import { ConfirmButton } from './ConfirmButton';
import { FillUpSummary } from './FillUpSummary';
import { useFuelLog } from './fuelLog';
import { ServiceForm } from './ServiceForm';
import { useDisplay, useUnits } from './session';
import { useEnteredByNames } from './useEnteredByNames';
import { serviceFacts, serviceName } from './wording';
import { serviceKindLabel } from './words';

/**
 * The Service tab (#6): the selected car's maintenance and repairs, newest
 * first, with add, edit and delete — the Fill-ups tab's shape.
 *
 * Writes go through the fuel log (`useFuelLog()`, invariant 8), which
 * refreshes the list and syncs. A shared car's services are its owner's, and
 * a member adds to them as they add fill-ups; who entered each one is shown
 * on a shared car, as on the fill-up list.
 */
export function ServiceScreen(): ReactElement {
  const idBase = useId();
  const { units } = useUnits();
  const { locale } = useDisplay().style;
  const { selectedVehicleId: vehicleId, services, loadService, removeService } = useFuelLog();
  const enteredByName = useEnteredByNames(vehicleId, services);
  // The **whole** row, receipt included — never a list row, which has no
  // photo bytes (#53's rule): the form saves what it was given.
  const [editing, setEditing] = useState<ServiceRecord | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  // Closing the form puts focus on the list it returns to (#95).
  const formOpen = adding || editing !== null;
  const listHeading = useRef<HTMLHeadingElement>(null);
  const shownOpen = useRef(formOpen);
  useEffect(() => {
    if (shownOpen.current === formOpen) return;
    shownOpen.current = formOpen;
    if (!formOpen) listHeading.current?.focus();
  }, [formOpen]);

  if (vehicleId === null) {
    return <p className="empty">Add a vehicle first — a service belongs to one.</p>;
  }

  if (formOpen) {
    const close = (): void => {
      setAdding(false);
      setEditing(null);
    };
    return <ServiceForm vehicleId={vehicleId} editing={editing} onSaved={close} onCancel={close} />;
  }

  async function edit(id: string): Promise<void> {
    // Gone since the list was drawn: `loadService` refreshes the list instead.
    const whole = await loadService(id);
    if (whole !== undefined) setEditing(whole);
  }

  async function remove(id: string): Promise<void> {
    await removeService(id);
    setConfirmingId(null);
  }

  return (
    <div>
      <button className="button" type="button" onClick={() => setAdding(true)}>
        Log a service
      </button>

      <section className="space-above" aria-labelledby={`${idBase}-services-heading`}>
        <h2 className="card__title" id={`${idBase}-services-heading`} ref={listHeading} tabIndex={-1}>
          {countOf(services.length, { one: '# service', other: '# services' }, locale)}
        </h2>

        {services.length === 0 ? (
          <p className="empty">
            No services yet. Log an oil change, a repair or a renewal to keep the car&rsquo;s history in one place.
          </p>
        ) : (
          <ul className="list-plain">
            {services.map((record) => {
              const name = serviceName(record, units, locale);
              const kind = serviceKindLabel(record.kind);
              return (
                <li className="card" key={record.id}>
                  <FillUpSummary
                    title={formatDate(record.date, locale)}
                    subtitle={record.title === '' ? kind : `${kind}: ${record.title}`}
                    facts={serviceFacts(record, units, locale)}
                    notes={record.notes}
                    cost={record.cost}
                  >
                    {enteredByName !== null && record.enteredBy != null && enteredByName.has(record.enteredBy) && (
                      <div className="note">Entered by {enteredByName.get(record.enteredBy)}</div>
                    )}
                  </FillUpSummary>
                  <div className="row-actions space-above-sm">
                    <button
                      className="button button--secondary"
                      type="button"
                      onClick={() => void edit(record.id)}
                      aria-label={`Edit ${name}`}
                    >
                      Edit
                    </button>
                    <ConfirmButton
                      asking={confirmingId === record.id}
                      onAsk={() => setConfirmingId(record.id)}
                      onCancel={() => setConfirmingId(null)}
                      onConfirm={() => void remove(record.id)}
                      label="Delete"
                      confirmLabel="Delete this service"
                      cancelLabel="Keep"
                      labelSuffix={name}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
