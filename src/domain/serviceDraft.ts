import { MAX_RECEIPT_BYTES } from './fuelEntryDraft';
import { TEXT_LIMITS, boundText } from './textLimits';

/**
 * A validated service record — maintenance or a repair — ready to be written
 * (#6). The service counterpart of `FuelEntryDraft`, and built the same way:
 * `makeServiceDraft` is the only constructor, and it returns `null` rather
 * than a record it cannot vouch for. Every source of service records — the
 * form, a backup, a pulled row — builds one of these.
 *
 * The stored `kind` is an identifier, never words: the screen names it
 * through `ui/words.ts` (#94).
 *
 * @trap #6 — `title` and `shop` are bounded by `TEXT_LIMITS.name` and
 * `TEXT_LIMITS.station` until the rules give the `services` collection its own
 * labels: a `TEXT_LIMITS` key the rules do not enforce fails
 * `rulesLimits.test.ts`. The pull request that adds those labels adds `title`
 * and `shop` there and switches these two lines to them.
 */
export const SERVICE_KINDS = [
  'oil',
  'tyres',
  'brakes',
  'battery',
  'inspection',
  'registration',
  'repair',
  'other',
] as const;

export type ServiceKind = (typeof SERVICE_KINDS)[number];

/** Kinds too broad to stand without a description. */
const NEEDS_TITLE: ReadonlySet<ServiceKind> = new Set(['repair', 'other']);

/**
 * The kind a stored value names, or `null`. Unlike a fuel grade, an unknown
 * kind does not degrade to `other`: `other` needs a title the row would not
 * have, and a guessed kind would start or reset the wrong reminder.
 */
export function serviceKindFromRaw(raw: unknown): ServiceKind | null {
  return (SERVICE_KINDS as readonly unknown[]).includes(raw) ? (raw as ServiceKind) : null;
}

export interface ServiceDraft {
  readonly date: Date;
  readonly kind: ServiceKind;
  /** `null` when the service has no reading: a registration renewal. */
  readonly odometer: number | null;
  readonly title: string;
  /** What it cost. Zero is allowed — warranty work. */
  readonly cost: number;
  readonly shop: string;
  readonly notes: string;
  readonly receiptImageData: Uint8Array | null;
}

export interface ServiceDraftInput {
  date: Date;
  kind: unknown;
  odometer?: number | null | undefined;
  cost: number | null | undefined;
  title?: string;
  shop?: string;
  notes?: string;
  receiptImageData?: Uint8Array | null;
}

/**
 * Build a validated draft, or `null` when the date is invalid, the kind is not
 * a stored one, the cost is missing, negative or non-finite, the odometer is
 * present but not positive and finite, or a `repair` or `other` has no title.
 *
 * As at the fill-up gate, text is **shortened**, never refused (#50), and an
 * oversized receipt is dropped while the record still succeeds (#8).
 */
export function makeServiceDraft(input: ServiceDraftInput): ServiceDraft | null {
  if (!Number.isFinite(input.date.getTime())) return null;

  const kind = serviceKindFromRaw(input.kind);
  if (kind === null) return null;

  const { cost } = input;
  if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) return null;

  const odometer = input.odometer ?? null;
  if (odometer !== null && !(Number.isFinite(odometer) && odometer > 0)) return null;

  const title = boundText(input.title ?? '', TEXT_LIMITS.name);
  if (NEEDS_TITLE.has(kind) && title.trim() === '') return null;

  const receipt = input.receiptImageData ?? null;
  const keptReceipt = receipt !== null && receipt.byteLength <= MAX_RECEIPT_BYTES ? receipt : null;

  return {
    date: input.date,
    kind,
    odometer,
    title,
    // `-0` is a zero the form could print as "-0.00".
    cost: cost === 0 ? 0 : cost,
    shop: boundText(input.shop ?? '', TEXT_LIMITS.station),
    notes: boundText(input.notes ?? '', TEXT_LIMITS.notes),
    receiptImageData: keptReceipt,
  };
}
