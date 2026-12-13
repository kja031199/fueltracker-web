import { isAcceptableEntryDate } from './entryDate';
import type { FuelGrade } from './fuelGrade';
import { TEXT_LIMITS, boundText } from './textLimits';

/**
 * A validated fill-up ready to be written to the store. Ported from
 * `Shared/Models/FuelEntryDraft.swift`.
 *
 * Every new or edited entry passes through here: construction **fails**
 * (returns `null`) unless the required numeric fields are present, positive and
 * finite, so no code path can insert an unvalidated entry. Any future source of
 * fill-ups — a shared-link submission from another person, an import, a
 * restored backup — builds one of these too, which keeps validation in exactly
 * one place instead of trusting each caller.
 *
 * This is invariant 4 of the original architecture and it carries over intact.
 * Do not add a second write path.
 */
export interface FuelEntryDraft {
  readonly date: Date;
  readonly odometer: number;
  readonly gallons: number;
  readonly pricePerGallon: number;
  readonly isFullTank: boolean;
  readonly missedPreviousFillUp: boolean;
  readonly fuelGrade: FuelGrade;
  readonly station: string;
  readonly notes: string;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly receiptImageData: Uint8Array | null;
}

/**
 * A sanitised receipt is a couple of hundred KB. Anything past this ceiling at
 * the write boundary means the bounded image-intake path was bypassed, so the
 * blob is dropped rather than persisted unbounded.
 *
 * @trap #8 — Receipts have two ceilings, and both drop the photo, never the
 * row: this one on every path that admits a receipt, and
 * `MAX_SYNCED_RECEIPT_BYTES` (700 KB) for sync, against the 1 MiB document cap.
 * An incoming row never *removes* a receipt the local copy has.
 */
export const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;

export interface FuelEntryDraftInput {
  date: Date;
  /**
   * What the date is judged against (#193): now, for an entry being made or
   * edited, which must be from 1990 up to a day ahead; `null` only for a row
   * already stored, pulled or restored, which is not refused for its date.
   * Required, so every caller says which it is.
   */
  now: Date | null;
  odometer: number | null | undefined;
  gallons: number | null | undefined;
  pricePerGallon: number | null | undefined;
  isFullTank?: boolean;
  missedPreviousFillUp?: boolean;
  fuelGrade?: FuelGrade;
  station?: string;
  notes?: string;
  latitude?: number | null;
  longitude?: number | null;
  receiptImageData?: Uint8Array | null;
}

/**
 * Positive **and finite**. `NaN` fails the `> 0` test already; the explicit
 * finite check also rejects `+∞`, which would otherwise slip through as
 * "positive" from a crafted or corrupted record and poison every statistic.
 */
function isValidMeasurement(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Build a validated draft, or `null` when the date is invalid or, for a new or
 * edited entry, implausible (`entryDate.ts`), or when any required measurement
 * is missing, non-positive or non-finite.
 *
 * An oversized receipt is **dropped while the draft still succeeds** — losing
 * the photo is recoverable, losing the fill-up is not.
 */
export function makeFuelEntryDraft(input: FuelEntryDraftInput): FuelEntryDraft | null {
  if (!isAcceptableEntryDate(input.date, input.now)) return null;
  const { odometer, gallons, pricePerGallon } = input;
  if (!isValidMeasurement(odometer)) return null;
  if (!isValidMeasurement(gallons)) return null;
  if (!isValidMeasurement(pricePerGallon)) return null;

  const receipt = input.receiptImageData ?? null;
  const keptReceipt = receipt !== null && receipt.byteLength <= MAX_RECEIPT_BYTES ? receipt : null;

  return {
    date: input.date,
    odometer,
    gallons,
    pricePerGallon,
    isFullTank: input.isFullTank ?? true,
    missedPreviousFillUp: input.missedPreviousFillUp ?? false,
    fuelGrade: input.fuelGrade ?? 'Regular',
    // Bounded here, at the one gate every fill-up passes, so no write path can
    // store text the account would refuse (#50).
    station: boundText(input.station ?? '', TEXT_LIMITS.station),
    notes: boundText(input.notes ?? '', TEXT_LIMITS.notes),
    latitude: input.latitude ?? null,
    longitude: input.longitude ?? null,
    receiptImageData: keptReceipt,
  };
}
