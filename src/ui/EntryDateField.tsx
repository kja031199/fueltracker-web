import { datetimeLocalValue } from '../domain/fillUpForm';
import { isPlausibleEntryDate } from '../domain/entryDate';

/**
 * The date of a fill-up or a service, as both forms ask for it (#193).
 *
 * The gate refuses a date before 1990 or more than a day ahead, which leaves
 * the save button disabled; this says why, beside the field, so a 2062 typed
 * for 2026 is not a silent dead end.
 */
export function EntryDateField({
  id,
  date,
  onChange,
}: {
  readonly id: string;
  readonly date: Date;
  readonly onChange: (date: Date) => void;
}) {
  const implausible = !isPlausibleEntryDate(date, new Date());
  const hintId = `${id}-range`;
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        Date
      </label>
      <input
        id={id}
        type="datetime-local"
        value={datetimeLocalValue(date)}
        aria-invalid={implausible || undefined}
        aria-describedby={implausible ? hintId : undefined}
        onChange={(event) => {
          const parsed = new Date(event.target.value);
          if (!Number.isNaN(parsed.getTime())) onChange(parsed);
        }}
      />
      {implausible && (
        <p className="warning" id={hintId} role="status">
          Pick a date from 1990 up to today.
        </p>
      )}
    </div>
  );
}
