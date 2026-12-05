import type { ReactElement } from 'react';
import { useRef } from 'react';
import type { OdometerScanState } from './useFillUpForm';

/**
 * "Read the odometer from a photo" (#143): the button, the hidden file
 * picker, and the reading on offer with a yes and a no.
 *
 * @trap #143 — The reading is **offered, never filled**: a plausible wrong
 * mileage stretches or squashes a tank's economy without anyone noticing.
 * Taken, it goes into the field like a typed one, so the backwards and
 * missed-fill-up checks below the field judge it the same way.
 */
export function OdometerScanField({
  state,
  abbreviation,
  onFile,
  onAccept,
  onDiscard,
}: {
  readonly state: OdometerScanState;
  /** The reader's distance unit, as the field's label shows it. */
  readonly abbreviation: string;
  readonly onFile: (file: File) => void;
  readonly onAccept: () => void;
  readonly onDiscard: () => void;
}): ReactElement {
  const photoInput = useRef<HTMLInputElement>(null);
  const { reading } = state;
  return (
    <div className="field">
      <button
        className="button button--secondary"
        type="button"
        onClick={() => photoInput.current?.click()}
        disabled={state.scanning}
      >
        {state.scanning ? 'Reading the photo…' : 'Read the odometer from a photo'}
      </button>
      <input
        ref={photoInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file !== undefined) onFile(file);
        }}
      />
      {reading !== null && (
        <div className="space-above-sm" role="status">
          <p className="flush">
            The photo reads <strong>{`${reading.shown} ${abbreviation}`}</strong>. Check it against the dashboard.
          </p>
          {reading.validation.kind === 'implausiblyFar' && (
            <p className="warning">That is far beyond the last reading — possibly a misread.</p>
          )}
          {reading.validation.kind === 'belowLastReading' && (
            <p className="warning">That is below the last reading — almost certainly a misread.</p>
          )}
          <div className="row-actions">
            <button className="button" type="button" onClick={onAccept}>
              Use this reading
            </button>
            <button className="button button--secondary" type="button" onClick={onDiscard}>
              Discard
            </button>
          </div>
        </div>
      )}
      {state.note !== null && (
        <p className="warning space-above-sm" role="status">
          {state.note}
        </p>
      )}
    </div>
  );
}
