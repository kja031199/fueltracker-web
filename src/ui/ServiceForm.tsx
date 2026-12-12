import type { ReactElement } from 'react';
import { useEffect, useId, useRef } from 'react';
import type { ServiceRecord } from '../data/records';
import { datetimeLocalValue } from '../domain/fillUpForm';
import { SERVICE_KINDS } from '../domain/serviceDraft';
import type { ServiceKind } from '../domain/serviceDraft';
import { TEXT_LIMITS } from '../domain/textLimits';
import { distance } from '../domain/units';
import { DecimalField } from './DecimalField';
import { useDisplay, useUnits } from './session';
import { useServiceForm } from './useServiceForm';
import { serviceKindLabel } from './words';

/**
 * The service form (#6): a new service, or one being edited.
 *
 * The odometer is typed in the reader's unit and stored in miles, as on the
 * fill-up form; the cost is in the reader's currency. A receipt photo is
 * kept, never read: a workshop invoice is not a pump receipt.
 */
export function ServiceForm({
  vehicleId,
  editing,
  onSaved,
  onCancel,
}: {
  readonly vehicleId: string;
  /** The whole record, photo included, or null when creating. */
  readonly editing: ServiceRecord | null;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}): ReactElement {
  // One base per rendering, so a component shown twice never repeats an id (#95).
  const idBase = useId();
  // The form replaces the list it was opened from, so the button pressed is
  // gone: focus goes to the form's heading (#95).
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const { units } = useUnits();
  const { style } = useDisplay();
  const photoInput = useRef<HTMLInputElement>(null);
  const { form, update, attachPhoto, photoBusy, photoNote, save, saveProblem, canSave } = useServiceForm({
    vehicleId,
    units,
    editing,
    onSaved,
  });
  const needsTitle = form.kind === 'repair' || form.kind === 'other';

  return (
    <form
      className="card"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      aria-labelledby={`${idBase}-service-form-heading`}
    >
      <h2 className="card__title" id={`${idBase}-service-form-heading`} ref={heading} tabIndex={-1}>
        {editing === null ? 'New service' : 'Edit service'}
      </h2>

      <div className="field">
        <label className="field__label" htmlFor={`${idBase}-service-kind`}>
          Kind
        </label>
        <select
          id={`${idBase}-service-kind`}
          value={form.kind}
          onChange={(event) => update('kind', event.target.value as ServiceKind)}
        >
          {SERVICE_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {serviceKindLabel(kind)}
            </option>
          ))}
        </select>
      </div>

      <div className="field">
        <label className="field__label" htmlFor={`${idBase}-service-title`}>
          {needsTitle ? 'Description' : 'Description (optional)'}
        </label>
        <input
          id={`${idBase}-service-title`}
          maxLength={TEXT_LIMITS.title}
          value={form.title}
          required={needsTitle}
          onChange={(event) => update('title', event.target.value)}
        />
      </div>

      <div className="field">
        <label className="field__label" htmlFor={`${idBase}-service-date`}>
          Date
        </label>
        <input
          id={`${idBase}-service-date`}
          type="datetime-local"
          value={datetimeLocalValue(form.date)}
          onChange={(event) => {
            const parsed = new Date(event.target.value);
            if (!Number.isNaN(parsed.getTime())) update('date', parsed);
          }}
        />
      </div>

      <DecimalField
        id={`${idBase}-service-odometer`}
        label={`Odometer (${distance[units.distance].abbreviation}, optional)`}
        value={form.odometerText}
        onChange={(text) => update('odometerText', text)}
      />

      <DecimalField
        id={`${idBase}-service-cost`}
        label="Cost"
        value={form.costText}
        onChange={(text) => update('costText', text)}
      />
      <p className="note flush-top">In {style.currency}. Zero is fine for work done under warranty.</p>

      <div className="field">
        <label className="field__label" htmlFor={`${idBase}-service-shop`}>
          Shop (optional)
        </label>
        <input
          id={`${idBase}-service-shop`}
          maxLength={TEXT_LIMITS.shop}
          value={form.shop}
          onChange={(event) => update('shop', event.target.value)}
        />
      </div>

      <div className="field">
        <label className="field__label" htmlFor={`${idBase}-service-notes`}>
          Notes (optional)
        </label>
        <textarea
          id={`${idBase}-service-notes`}
          maxLength={TEXT_LIMITS.notes}
          rows={2}
          value={form.notes}
          onChange={(event) => update('notes', event.target.value)}
        />
      </div>

      <div className="field">
        {form.receiptImageData === null ? (
          <button
            className="button button--secondary"
            type="button"
            onClick={() => photoInput.current?.click()}
            disabled={photoBusy}
          >
            {photoBusy ? 'Preparing the photo…' : 'Attach a receipt photo'}
          </button>
        ) : (
          <div className="row-actions">
            <span className="note flush">Receipt photo attached.</span>
            <button className="button button--secondary" type="button" onClick={() => update('receiptImageData', null)}>
              Remove photo
            </button>
          </div>
        )}
        <input
          ref={photoInput}
          type="file"
          accept="image/*"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file !== undefined) void attachPhoto(file);
          }}
        />
        {photoNote !== null && (
          <p className="warning space-above-sm" role="status">
            {photoNote}
          </p>
        )}
      </div>

      {saveProblem !== null && (
        <p className="warning" role="alert">
          {saveProblem}
        </p>
      )}

      <div className="row-actions">
        <button className="button" type="submit" disabled={!canSave}>
          {editing === null ? 'Save service' : 'Save changes'}
        </button>
        <button className="button button--secondary" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
