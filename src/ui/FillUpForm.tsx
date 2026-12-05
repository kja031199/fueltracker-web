import type { ReactElement } from 'react';
import { useEffect, useId, useRef } from 'react';
import { datetimeLocalValue } from '../domain/fillUpForm';
import { FUEL_GRADES } from '../domain/fuelGrade';
import type { FuelGrade } from '../domain/fuelGrade';
import { currency, distance as formatDistance } from '../domain/format';
import { distance, pricePerGallonFrom, volume } from '../domain/units';
import type { FillUpRecord, FillUpSummary } from '../data/records';
import { TEXT_LIMITS } from '../domain/textLimits';
import type { FuelEntryDraft } from '../domain/fuelEntryDraft';
import { LINK_TEXT_LIMITS } from '../data/fillUpLink';
import { useFillUpForm } from './useFillUpForm';
import { ReceiptScanField } from './ReceiptScanField';
import { OdometerScanField } from './OdometerScanField';
import { DecimalField } from './DecimalField';
import { useDisplay, useUnits } from './session';
import { gradeLabel, volumeWords } from './words';

interface Props {
  readonly vehicleId: string;
  /** Existing fill-ups on this vehicle, for the odometer sanity check. */
  /** Only odometers are read from these, so summaries are enough. */
  readonly existing: readonly FillUpSummary[];
  /** The record being edited, or null when creating. */
  readonly editing: FillUpRecord | null;
  readonly onSaved: () => Promise<void>;
  readonly onCancel: () => void;
  /**
   * Put focus on the form's heading when it opens (#95) — where the form
   * replaces the list it was opened from, so the button pressed is gone.
   */
  readonly focusHeading?: boolean;
  /**
   * Filling in a fill-up for someone else's car, to send back by link (#3):
   * the draft goes to `onDraft` and nothing is written here. A link carries
   * text only and nothing about the owner's log, so there is no photo, no
   * "missed the previous fill-up", and no odometer check against a history
   * this reader cannot see; text is held to the link's limits as it is typed
   * rather than shortened unseen on the way out.
   */
  readonly forLink?: {
    readonly title: string;
    readonly onDraft: (draft: FuelEntryDraft) => Promise<void>;
  };
}

/**
 * The fill-up form.
 *
 * ## Units convert at the boundary, and only here
 *
 * State is held in canonical miles, US gallons and price-per-gallon. Each field
 * converts on the way out and back on the way in, so a reader typing litres
 * still stores gallons and every statistic is computed on one consistent set of
 * numbers. This is the mirror of the chart rule: convert the value, never
 * relabel it.
 *
 * ## Photos fill blanks; they never overwrite
 *
 * A receipt photo can be attached and read (`importReceipt.ts`): its gallons,
 * price, date and station go into fields that are still empty, and only when
 * the numbers corroborate each other. An odometer photo (#143,
 * `scanOdometer.ts`) is the one exception to "blanks only": its reading is
 * offered with a yes and a no, and taken only on the yes. Manual entry stays
 * the complete path — scanning saves typing, it is never required. There is no live camera or pump
 * scanning; `docs/port.md` says why.
 */
export function FillUpForm({
  vehicleId,
  existing,
  editing,
  onSaved,
  onCancel,
  forLink,
  focusHeading = false,
}: Props): ReactElement {
  // One base per rendering, so a component shown twice never repeats an id (#95).
  const idBase = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusHeading) heading.current?.focus();
  }, [focusHeading]);
  const { units } = useUnits();
  const { style } = useDisplay();
  const {
    form,
    numericText,
    update,
    typeNumber,
    pickDate,
    importPhoto,
    odometerScan,
    scanOdometer,
    acceptOdometerScan,
    discardOdometerScan,
    save,
    scanning,
    scanNote,
    saveProblem,
    previous,
    odometerWarning,
    jump,
    total,
    canSave,
  } = useFillUpForm({ vehicleId, units, existing, editing, onSaved, onDraft: forLink?.onDraft });
  const volumeSpec = volume[units.volume];
  const distanceSpec = distance[units.distance];

  return (
    <form
      className="card"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      aria-labelledby={`${idBase}-fillup-form-heading`}
    >
      <h2 className="card__title" id={`${idBase}-fillup-form-heading`} ref={heading} tabIndex={-1}>
        {forLink?.title ?? (editing === null ? 'New fill-up' : 'Edit fill-up')}
      </h2>

      {forLink === undefined && (
        <ReceiptScanField scanning={scanning} note={scanNote} onFile={(file) => void importPhoto(file)} />
      )}

      <div className="field">
        <label className="field__label" htmlFor={`${idBase}-fillup-date`}>
          Date
        </label>
        <input
          id={`${idBase}-fillup-date`}
          type="datetime-local"
          value={datetimeLocalValue(form.date)}
          onChange={(event) => {
            const parsed = new Date(event.target.value);
            if (!Number.isNaN(parsed.getTime())) pickDate(parsed);
          }}
        />
      </div>

      <DecimalField
        id={`${idBase}-fillup-odometer`}
        label={`Odometer (${distanceSpec.abbreviation})`}
        value={numericText.odometer}
        onChange={(text) => typeNumber('odometer', text, distanceSpec.toMiles)}
        describedBy={
          odometerWarning ? `${idBase}-odometer-warning` : jump !== null ? `${idBase}-odometer-gap-warning` : undefined
        }
      />

      {forLink === undefined && (
        <OdometerScanField
          state={odometerScan}
          abbreviation={distanceSpec.abbreviation}
          onFile={(file) => void scanOdometer(file)}
          onAccept={acceptOdometerScan}
          onDiscard={discardOdometerScan}
        />
      )}

      {odometerWarning && previous !== null && (
        // A warning, not a block: this is usually a typo, but it can be a
        // replaced cluster or a correction, and the app cannot tell which.
        <p className="warning" id={`${idBase}-odometer-warning`} role="status">
          That is at or below the last reading ({formatDistance(previous, units.distance, true)}). Double-check before
          saving.
        </p>
      )}

      {jump !== null && (
        // A hint, not a block: a long trip between fill-ups is real. But one
        // that nobody logged — easy when two people share a car — stretches
        // the next MPG over two tanks, and this is the box that prevents it.
        <p className="warning" id={`${idBase}-odometer-gap-warning`} role="status">
          That is {formatDistance(jump.distance, units.distance, true)} since the last fill-up — more than twice the
          usual {formatDistance(jump.usual, units.distance, true)}. If a fill-up was not logged, tick &ldquo;Missed
          logging a fill before this one&rdquo; so the economy is not stretched across two tanks.
        </p>
      )}

      <DecimalField
        id={`${idBase}-fillup-volume`}
        label={volumeWords[units.volume].name}
        value={numericText.gallons}
        onChange={(text) => typeNumber('gallons', text, volumeSpec.toGallons)}
      />

      <DecimalField
        id={`${idBase}-fillup-price`}
        label={`Price per ${volumeWords[units.volume].noun}`}
        value={numericText.price}
        onChange={(text) => typeNumber('price', text, (typed) => pricePerGallonFrom(typed, units.volume))}
      />

      <p className="stack">
        <span className="field__label">Total cost </span>
        <strong style={{ color: total > 0 ? 'var(--text-primary)' : 'var(--text-secondary)' }}>
          {currency(total, style)}
        </strong>
      </p>

      <div className="field field--inline">
        <input
          className="checkbox"
          id={`${idBase}-fillup-full`}
          type="checkbox"
          checked={form.isFullTank}
          onChange={(event) => update('isFullTank', event.target.checked)}
        />
        <label className="field__label" htmlFor={`${idBase}-fillup-full`}>
          Filled the tank completely
        </label>
      </div>

      {forLink === undefined && (
        <div className="field field--inline">
          <input
            className="checkbox"
            id={`${idBase}-fillup-missed`}
            type="checkbox"
            checked={form.missedPreviousFillUp}
            onChange={(event) => update('missedPreviousFillUp', event.target.checked)}
          />
          <label className="field__label" htmlFor={`${idBase}-fillup-missed`}>
            Missed logging a fill before this one
          </label>
        </div>
      )}

      <p className="note flush-top">
        Marking full tanks is what lets the app work out exact economy between fills. Leave it off for a partial fill —
        those gallons still count toward the next full tank. Marking a missed fill keeps an impossible-looking segment
        out of your stats while the fuel still counts toward spending.
      </p>

      <div className="field">
        <label className="field__label" htmlFor={`${idBase}-fillup-grade`}>
          Fuel grade
        </label>
        <select
          id={`${idBase}-fillup-grade`}
          value={form.fuelGrade}
          onChange={(event) => update('fuelGrade', event.target.value as FuelGrade)}
        >
          {FUEL_GRADES.map((grade) => (
            <option key={grade} value={grade}>
              {gradeLabel(grade)}
            </option>
          ))}
        </select>
      </div>

      <div className="field">
        <label className="field__label" htmlFor={`${idBase}-fillup-station`}>
          Gas station (optional)
        </label>
        <input
          id={`${idBase}-fillup-station`}
          maxLength={forLink === undefined ? TEXT_LIMITS.station : LINK_TEXT_LIMITS.station}
          value={form.station}
          onChange={(event) => update('station', event.target.value)}
        />
      </div>

      <div className="field">
        <label className="field__label" htmlFor={`${idBase}-fillup-notes`}>
          Notes (optional)
        </label>
        <textarea
          id={`${idBase}-fillup-notes`}
          maxLength={forLink === undefined ? TEXT_LIMITS.notes : LINK_TEXT_LIMITS.notes}
          rows={2}
          value={form.notes}
          onChange={(event) => update('notes', event.target.value)}
        />
      </div>

      {saveProblem !== null && (
        <p className="warning" role="alert">
          {saveProblem}
        </p>
      )}

      <div className="row-actions">
        <button className="button" type="submit" disabled={!canSave}>
          {forLink !== undefined ? 'Create link' : editing === null ? 'Save fill-up' : 'Save changes'}
        </button>
        <button className="button button--secondary" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
