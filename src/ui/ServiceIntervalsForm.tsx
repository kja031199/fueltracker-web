import type { ReactElement } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import type { VehicleRecord } from '../data/records';
import { StaleEdit } from '../data/staleEdit';
import { editableText, parseTypedNumber } from '../domain/fillUpForm';
import { SERVICE_KINDS, type ServiceKind } from '../domain/serviceDraft';
import { makeServiceInterval, SUGGESTED_SERVICE_INTERVALS, type ServiceInterval } from '../domain/serviceDue';
import { distance as distanceUnits } from '../domain/units';
import { DecimalField } from './DecimalField';
import { useFuelLog } from './fuelLog';
import { useUnits } from './session';
import { serviceKindLabel } from './words';

interface Row {
  readonly milesText: string;
  readonly monthsText: string;
}

type Rows = Readonly<Record<ServiceKind, Row>>;

/**
 * A car's service intervals (#6): a distance and/or a number of months per
 * kind. The distance is typed in the reader's unit and stored in miles.
 *
 * @trap #6 — Suggested intervals are **offered, never applied silently**: the
 * button fills them into the empty kinds for the reader to read and change,
 * and nothing is stored until they save. Never write them on a car's creation
 * or on a first visit.
 */
export function ServiceIntervalsForm({
  vehicle,
  onDone,
}: {
  readonly vehicle: VehicleRecord;
  readonly onDone: () => void;
}): ReactElement {
  const idBase = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const { units } = useUnits();
  const spec = distanceUnits[units.distance];
  const { setServiceIntervals } = useFuelLog();
  const [rows, setRows] = useState<Rows>(() => rowsFrom(vehicle.serviceIntervals ?? {}, spec.fromMiles));
  const [problem, setProblem] = useState<string | null>(null);

  const parsed = SERVICE_KINDS.map((kind) => [kind, parseRow(rows[kind], spec.toMiles)] as const);
  const canSave = parsed.every(([, row]) => row !== 'invalid');

  function change(kind: ServiceKind, field: keyof Row, text: string): void {
    setRows((current) => ({ ...current, [kind]: { ...current[kind], [field]: text } }));
  }

  function suggest(): void {
    const suggested = rowsFrom(SUGGESTED_SERVICE_INTERVALS, (miles) => Math.round(spec.fromMiles(miles)));
    setRows((current) => {
      const next = { ...current };
      for (const kind of SERVICE_KINDS) {
        const row = current[kind];
        if (row.milesText.trim() === '' && row.monthsText.trim() === '') next[kind] = suggested[kind];
      }
      return next;
    });
  }

  async function save(): Promise<void> {
    const intervals: Partial<Record<ServiceKind, ServiceInterval>> = {};
    for (const [kind, row] of parsed) {
      if (row !== null && row !== 'invalid') intervals[kind] = row;
    }
    setProblem(null);
    try {
      await setServiceIntervals(vehicle.id, intervals);
      onDone();
    } catch (cause) {
      setProblem(cause instanceof StaleEdit ? cause.message : 'Those reminders could not be saved; try again.');
    }
  }

  return (
    <form
      className="card"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      aria-labelledby={`${idBase}-intervals-heading`}
    >
      <h2 className="card__title" id={`${idBase}-intervals-heading`} ref={heading} tabIndex={-1}>
        Reminders for {vehicle.name}
      </h2>
      <p className="note">
        How often each kind of service is due, by distance, by months, or both — whichever comes first. Leave a kind
        empty for no reminder.
      </p>
      <button className="button button--secondary" type="button" onClick={suggest}>
        Fill in suggested intervals
      </button>

      {SERVICE_KINDS.map((kind) => (
        <fieldset className="field space-above-sm" key={kind}>
          <legend className="field__label">{serviceKindLabel(kind)}</legend>
          <DecimalField
            id={`${idBase}-${kind}-miles`}
            label={`Distance (${spec.abbreviation})`}
            value={rows[kind].milesText}
            onChange={(text) => change(kind, 'milesText', text)}
          />
          <DecimalField
            id={`${idBase}-${kind}-months`}
            label="Months"
            value={rows[kind].monthsText}
            onChange={(text) => change(kind, 'monthsText', text)}
          />
        </fieldset>
      ))}

      {!canSave && (
        <p className="warning" role="status">
          A distance must be above zero, and months a whole number above zero.
        </p>
      )}
      {problem !== null && (
        <p className="warning" role="alert">
          {problem}
        </p>
      )}

      <div className="row-actions">
        <button className="button" type="submit" disabled={!canSave}>
          Save reminders
        </button>
        <button className="button button--secondary" type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function rowsFrom(
  intervals: Readonly<Partial<Record<ServiceKind, ServiceInterval>>>,
  fromMiles: (miles: number) => number,
): Rows {
  const rows = {} as Record<ServiceKind, Row>;
  for (const kind of SERVICE_KINDS) {
    const interval = intervals[kind];
    rows[kind] = {
      milesText: editableText(interval?.miles ?? null, fromMiles),
      monthsText: interval?.months == null ? '' : String(interval.months),
    };
  }
  return rows;
}

/** A row's interval; `null` when it is empty; `'invalid'` when what was typed is not one. */
function parseRow(row: Row, toMiles: (value: number) => number): ServiceInterval | null | 'invalid' {
  const milesBlank = row.milesText.trim() === '';
  const monthsBlank = row.monthsText.trim() === '';
  if (milesBlank && monthsBlank) return null;
  const typedMiles = milesBlank ? null : parseTypedNumber(row.milesText);
  const months = monthsBlank ? null : parseTypedNumber(row.monthsText);
  if ((!milesBlank && typedMiles === null) || (!monthsBlank && months === null)) return 'invalid';
  return makeServiceInterval({ miles: typedMiles === null ? null : toMiles(typedMiles), months }) ?? 'invalid';
}
