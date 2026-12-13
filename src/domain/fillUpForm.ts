/**
 * The rules behind the fill-up form, ported from
 * `Shared/Support/FillUpFormModel.swift`.
 *
 * Upstream this is an observable class that owns both the field state and the
 * rules. Here the state lives in React, because that is what React is for, and
 * only the **rules** port — as pure functions that take values and return
 * answers. That split is what makes them testable without rendering a form, and
 * it is the same reasoning that kept statistics out of the views.
 *
 * Saving is not here either. The form produces a `FuelEntryDraft`; the store
 * writes it. There is still exactly one write path.
 */

import { totalCost } from './models';
import type { FuelEntryDraft } from './fuelEntryDraft';
import { makeFuelEntryDraft } from './fuelEntryDraft';
import type { FuelGrade } from './fuelGrade';

/** The form's fields, in **canonical** units — miles, US gallons, per gallon. */
export interface FillUpFormState {
  readonly date: Date;
  readonly odometer: number | null;
  readonly gallons: number | null;
  readonly pricePerGallon: number | null;
  readonly isFullTank: boolean;
  readonly missedPreviousFillUp: boolean;
  readonly fuelGrade: FuelGrade;
  readonly station: string;
  readonly notes: string;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly receiptImageData: Uint8Array | null;
}

export function emptyFillUpForm(now: Date = new Date()): FillUpFormState {
  return {
    date: now,
    odometer: null,
    gallons: null,
    pricePerGallon: null,
    isFullTank: true,
    missedPreviousFillUp: false,
    fuelGrade: 'Regular',
    station: '',
    notes: '',
    latitude: null,
    longitude: null,
    receiptImageData: null,
  };
}

/**
 * Live total, shown as the reader types.
 *
 * A missing field counts as zero rather than blanking the line, so the total
 * appears as soon as both numbers exist and never flickers between a value and
 * nothing while one is being edited.
 */
export function formTotalCost(state: Pick<FillUpFormState, 'gallons' | 'pricePerGallon'>): number {
  return totalCost({ gallons: state.gallons ?? 0, pricePerGallon: state.pricePerGallon ?? 0 });
}

/**
 * The draft this form would save, or `null` if it cannot be saved yet.
 *
 * The single point where loose form state becomes something writable. All the
 * validation lives in `makeFuelEntryDraft` rather than being restated here;
 * `now` bounds the date, new or edited (#193).
 */
export function draftFromForm(state: FillUpFormState, now: Date): FuelEntryDraft | null {
  return makeFuelEntryDraft({
    date: state.date,
    now,
    odometer: state.odometer,
    gallons: state.gallons,
    pricePerGallon: state.pricePerGallon,
    isFullTank: state.isFullTank,
    missedPreviousFillUp: state.missedPreviousFillUp,
    fuelGrade: state.fuelGrade,
    station: state.station,
    notes: state.notes,
    latitude: state.latitude,
    longitude: state.longitude,
    receiptImageData: state.receiptImageData,
  });
}

export function canSaveForm(state: FillUpFormState, now: Date): boolean {
  return draftFromForm(state, now) !== null;
}

/**
 * The highest odometer already logged, for sanity-checking a new entry.
 *
 * `null` while **editing**, and that exception matters: correcting an old
 * fill-up legitimately has a reading below the latest one, and warning about it
 * would train the reader to ignore the warning.
 */
export function previousOdometer(existingOdometers: readonly number[], isEditing: boolean): number | null {
  if (isEditing || existingOdometers.length === 0) return null;
  return Math.max(...existingOdometers);
}

/**
 * Whether the entered odometer is at or below the last one recorded.
 *
 * A **warning, not a block**. An odometer that went backwards is usually a
 * typo, but it can also be a replaced cluster or a genuine correction, and the
 * app does not know which — so it says so and lets the person decide.
 */
export function odometerLooksWrong(odometer: number | null, previous: number | null): boolean {
  if (odometer === null || previous === null) return false;
  return odometer <= previous;
}

/**
 * Parses a typed number, treating blank and nonsense alike as "not entered".
 *
 * Returning `null` rather than `NaN` is what keeps the draft's validation the
 * only thing deciding whether a form can be saved — a `NaN` odometer would
 * otherwise have to be caught twice.
 */
export function parseTypedNumber(text: string): number | null {
  if (text.trim() === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/**
 * A canonical value rendered as editable text.
 *
 * Only used to seed a field when editing an existing record — never to re-render
 * text the reader is in the middle of typing. See the note on `numericText`.
 */
export function editableText(value: number | null, toDisplay: (canonical: number) => number): string {
  if (value === null) return '';
  // Conversion produces long tails (10 gal → 37.854117839999996); three
  // decimals is the precision a pump prints and what the entry boundary keeps.
  return String(Math.round(toDisplay(value) * 1000) / 1000);
}

/**
 * A receipt scan applied **into blanks only** (#93: moved out of the form).
 *
 * What somebody typed outranks what a camera guessed. A scanner that
 * overwrites a hand-entered price is worse than one that does nothing,
 * because the correction is invisible — the field just quietly holds a
 * different number than the person put there. So gallons, price and station
 * fill only where empty (a typed zero is not empty), the date only if it was
 * never set by hand, and the photo is always the scan's: it is what was read.
 */
export function applyScan(
  form: FillUpFormState,
  scan: {
    readonly gallons: number | null;
    readonly pricePerGallon: number | null;
    readonly date: Date | null;
    readonly station: string | null;
    readonly receiptImageData: Uint8Array;
  },
  options: { readonly dateTouched: boolean },
): FillUpFormState {
  return {
    ...form,
    gallons: form.gallons ?? scan.gallons,
    pricePerGallon: form.pricePerGallon ?? scan.pricePerGallon,
    station: form.station === '' ? (scan.station ?? '') : form.station,
    receiptImageData: scan.receiptImageData,
    ...(scan.date !== null && !options.dateTouched ? { date: scan.date } : {}),
  };
}

/** A date as the local wall-clock string a `datetime-local` input wants — not an ISO instant. */
export function datetimeLocalValue(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
