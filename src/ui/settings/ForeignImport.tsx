import type { ReactElement } from 'react';
import { useId, useMemo, useState } from 'react';
import {
  convertRows,
  dateOrderFor,
  mappingProblems,
  recogniseFuelly,
  vehicleNames,
  type ColumnMapping,
  type DateOrder,
  type ForeignTable,
} from '../../data/foreignCsv';
import { countOf, formatDate } from '../../domain/format';
import { DISTANCE_UNITS, VOLUME_UNITS, type DistanceUnit, type VolumeUnit } from '../../domain/units';
import { useFuelLog } from '../fuelLog';
import { rowProblemText } from '../importWording';
import { ColumnMappingStep, PREVIEW_ROWS } from './ColumnMappingStep';
import { useDisplay, useUnits } from '../session';
import { fillUpFacts } from '../wording';
import { distanceWords, volumeWords } from '../words';

/**
 * The preview for another app's CSV (#180): recognised or mapped by hand,
 * units and date order settled, a car chosen — and nothing written until the
 * reader presses Import. Every row is converted by `convertRows`, so what the
 * preview shows is what is imported.
 *
 * @trap #180 — Only cars of your own are offered. A shared car stays in its
 * owner's tree (invariant 9), and a member pouring a whole history into it is
 * the owner's call, not this screen's.
 */

/** The destination value that means "a new car". */
const NEW_CAR = '';
/** Refused rows listed by name; the rest are counted. */
const LISTED_REFUSALS = 10;

export interface ForeignImportProps {
  readonly table: ForeignTable;
  /** Imported: what to say. */
  readonly onDone: (message: string) => void;
  readonly onCancel: () => void;
}

export function ForeignImport({ table, onDone, onCancel }: ForeignImportProps): ReactElement {
  const idBase = useId();
  const { vehicles, selectedVehicleId, sharing, addVehicle, importFillUps } = useFuelLog();
  const { units } = useUnits();
  const { locale } = useDisplay().style;
  const fillUps = (n: number): string => countOf(n, { one: '# fill-up', other: '# fill-ups' }, locale);

  const recognised = useMemo(() => recogniseFuelly(table.header), [table]);
  const [mapping, setMapping] = useState<ColumnMapping>(recognised?.mapping ?? {});
  const [volume, setVolume] = useState<VolumeUnit>(recognised?.units.volume ?? units.volume);
  const [distance, setDistance] = useState<DistanceUnit>(recognised?.units.distance ?? units.distance);
  const [chosenOrder, setChosenOrder] = useState<DateOrder | null>(null);
  const [vehicle, setVehicle] = useState('');
  const own = vehicles.filter((car) => sharing.membershipFor(car.id) === undefined);
  const [destination, setDestination] = useState<string>(
    own.find((car) => car.id === selectedVehicleId)?.id ?? own[0]?.id ?? NEW_CAR,
  );
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problems = mappingProblems(mapping);
  const foundOrder = useMemo(
    () => (mapping.date === undefined ? null : dateOrderFor(table.rows.map((row) => row.cells[mapping.date!] ?? ''))),
    [table, mapping.date],
  );
  const dateOrder = foundOrder === 'ask' ? chosenOrder : foundOrder;
  const names = useMemo(
    () => (mapping.vehicle === undefined ? [] : vehicleNames(table, mapping.vehicle)),
    [table, mapping.vehicle],
  );
  const ready =
    problems.length === 0 && (foundOrder !== 'ask' || chosenOrder !== null) && (names.length === 0 || vehicle !== '');

  const [now] = useState(() => Date.now());
  const conversion = useMemo(
    () =>
      ready
        ? convertRows(table, {
            mapping,
            volume,
            distance,
            dateOrder,
            vehicle: names.length === 0 ? null : vehicle,
            now,
          })
        : null,
    [ready, table, mapping, volume, distance, dateOrder, names.length, vehicle, now],
  );
  const count = conversion?.drafts.length ?? 0;
  const destinationName = destination === NEW_CAR ? newName.trim() : own.find((car) => car.id === destination)?.name;
  const canImport =
    conversion !== null && count > 0 && destinationName !== undefined && destinationName !== '' && !busy;

  async function confirm(): Promise<void> {
    if (conversion === null || destinationName === undefined) return;
    setBusy(true);
    setError(null);
    try {
      const vehicleId = destination === NEW_CAR ? (await addVehicle({ name: destinationName })).id : destination;
      const { written, duplicates } = await importFillUps(
        conversion.drafts.map((row) => row.draft),
        vehicleId,
      );
      const parts = [`Imported ${fillUps(written)} into ${destinationName}.`];
      if (duplicates > 0) {
        parts.push(`${countOf(duplicates, { one: '# was', other: '# were' }, locale)} already there, and skipped.`);
      }
      if (conversion.refused.length > 0) {
        parts.push(
          `${countOf(conversion.refused.length, { one: '# row was', other: '# rows were' }, locale)} not imported.`,
        );
      }
      onDone(parts.join(' '));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The import failed, and nothing was imported.');
      setBusy(false);
    }
  }

  // The first rows, converted or refused, in file order.
  const previewRows =
    conversion === null
      ? []
      : [
          ...conversion.drafts.map((row) => ({ line: row.line, draft: row.draft })),
          ...conversion.refused.map((row) => ({ line: row.line, draft: null })),
        ]
          .sort((a, b) => a.line - b.line)
          .slice(0, PREVIEW_ROWS);

  return (
    <section className="space-above" aria-labelledby={`${idBase}-heading`}>
      <h3 id={`${idBase}-heading`}>Import from another app</h3>
      <p className="stack-sm">
        {recognised === null
          ? 'This file is not one FuelTracker recognises. Say which column holds what; nothing is imported until you confirm.'
          : 'Recognised as a Fuelly export. Nothing is imported until you confirm.'}
      </p>

      {recognised === null && <ColumnMappingStep table={table} mapping={mapping} onChange={setMapping} />}

      <div className="field">
        <label className="field__label" htmlFor={`${idBase}-volume`}>
          Volume in the file (and price per)
        </label>
        <select id={`${idBase}-volume`} value={volume} onChange={(e) => setVolume(e.target.value as VolumeUnit)}>
          {VOLUME_UNITS.map((unit) => (
            <option key={unit} value={unit}>
              {volumeWords[unit].name}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label className="field__label" htmlFor={`${idBase}-distance`}>
          Distance in the file
        </label>
        <select
          id={`${idBase}-distance`}
          value={distance}
          onChange={(e) => setDistance(e.target.value as DistanceUnit)}
        >
          {DISTANCE_UNITS.map((unit) => (
            <option key={unit} value={unit}>
              {distanceWords[unit].name}
            </option>
          ))}
        </select>
      </div>

      {foundOrder === 'ask' && (
        <fieldset className="field">
          <legend className="field__label">Dates in this file</legend>
          <p className="muted flush">Every date in this file reads both ways, so say which.</p>
          {(['mdy', 'dmy'] as const).map((order) => (
            <label key={order} className="choice">
              <input
                type="radio"
                name={`${idBase}-order`}
                checked={chosenOrder === order}
                onChange={() => setChosenOrder(order)}
              />{' '}
              {order === 'mdy' ? 'Month first (MM/DD/YYYY)' : 'Day first (DD/MM/YYYY)'}
            </label>
          ))}
        </fieldset>
      )}

      {names.length > 0 && (
        <div className="field">
          <label className="field__label" htmlFor={`${idBase}-vehicle`}>
            Vehicle in the file
          </label>
          <select id={`${idBase}-vehicle`} value={vehicle} onChange={(e) => setVehicle(e.target.value)}>
            <option value="">Choose…</option>
            {names.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="field">
        <label className="field__label" htmlFor={`${idBase}-destination`}>
          Import into
        </label>
        <select id={`${idBase}-destination`} value={destination} onChange={(e) => setDestination(e.target.value)}>
          {own.map((car) => (
            <option key={car.id} value={car.id}>
              {car.name}
            </option>
          ))}
          <option value={NEW_CAR}>A new car</option>
        </select>
      </div>
      {destination === NEW_CAR && (
        <div className="field">
          <label className="field__label" htmlFor={`${idBase}-new-name`}>
            New car&apos;s name
          </label>
          <input id={`${idBase}-new-name`} type="text" value={newName} onChange={(e) => setNewName(e.target.value)} />
        </div>
      )}

      {conversion !== null && (
        <>
          <ul className="indent-list">
            {previewRows.map((row) => (
              <li key={row.line}>
                {row.draft === null
                  ? `Row ${row.line}: not imported (below).`
                  : `Row ${row.line}: ${formatDate(row.draft.date.getTime(), locale)} — ${fillUpFacts(
                      { ...row.draft, fuelGrade: '' },
                      units,
                      { missed: true, locale },
                    )
                      .filter((fact) => fact !== '')
                      .join(', ')}`}
              </li>
            ))}
          </ul>
          <p className="stack-sm">
            <strong>{fillUps(count)} ready to import.</strong>
            {conversion.otherVehicles > 0 &&
              ` ${countOf(conversion.otherVehicles, { one: '# row is', other: '# rows are' }, locale)} for another vehicle.`}
          </p>
          {conversion.refused.length > 0 && (
            <div className="warning">
              <strong>
                {countOf(conversion.refused.length, { one: '# row', other: '# rows' }, locale)} will not be imported:
              </strong>
              <ul className="indent-list">
                {conversion.refused.slice(0, LISTED_REFUSALS).map((row) => (
                  <li key={row.line}>{rowProblemText(row.line, row.problem, row.field)}</li>
                ))}
              </ul>
              {conversion.refused.length > LISTED_REFUSALS && (
                <p className="flush">…and {conversion.refused.length - LISTED_REFUSALS} more.</p>
              )}
            </div>
          )}
        </>
      )}

      {error !== null && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}

      <div className="row-actions">
        <button className="button" type="button" disabled={!canImport} onClick={() => void confirm()}>
          Import {fillUps(count)}
        </button>
        <button className="button button--secondary" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </section>
  );
}
