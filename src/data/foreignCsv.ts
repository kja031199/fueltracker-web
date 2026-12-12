/**
 * Reading another app's CSV into fill-up drafts (#180).
 *
 * FuelTracker's own CSV (`CSV_COLUMNS`) is read by `parseCsv` in
 * `backupFormat.ts`. This reads everything else: a file from Fuelly, which is
 * recognised by its documented column names, or any other file once the user
 * has said which column holds what. It is pure — no store, no DOM, no clock
 * (`now` is passed in) — and it speaks in codes, not sentences: the screen
 * words every refusal.
 *
 * The steps, each its own export so a preview can stop between them:
 *
 * 1. `readForeignTable` — size and row caps, checked **before** splitting;
 * 2. `recogniseFuelly`, or a hand-made `ColumnMapping` checked by
 *    `mappingProblems`;
 * 3. `dateOrderFor` — whether slash dates are month- or day-first, or `'ask'`;
 * 4. `convertRows` — every row to a `FuelEntryDraft` or a refusal with its line;
 * 5. `withoutDuplicates` — what the car already has, skipped and counted.
 *
 * @trap #180 — Every imported row ends at `makeFuelEntryDraft`, after its
 * values are converted to canonical with the same `units.ts` functions the
 * form uses. A row with any field unreadable is refused whole — never imported
 * half right — and a slash date with no order chosen is refused, never guessed.
 *
 * @trap #180 — Fuelio's and Drivvo's column names are not published. Do not
 * add aliases for them until a real export is attached to #180; until then they
 * go through the mapping step.
 */

import { makeFuelEntryDraft, type FuelEntryDraft } from '../domain/fuelEntryDraft';
import { distance as distances, pricePerGallonFrom, volume as volumes } from '../domain/units';
import type { DistanceUnit, VolumeUnit } from '../domain/units';
import { CSV_REQUIRED_COLUMNS, splitCsv, unguardCsvCell } from './backupFormat';

/** Longest file read, in characters: far past any real history, short of a frozen tab. */
export const MAX_FOREIGN_CSV_CHARS = 5_000_000;
/**
 * Largest file read, in bytes, checked on the file's size before it is read
 * (#180). A UTF-16 character is at most three bytes of UTF-8, so a file over
 * this is over the character cap too, and nothing the character cap allows is
 * refused here.
 */
export const MAX_FOREIGN_CSV_BYTES = 3 * MAX_FOREIGN_CSV_CHARS;
/** Most data rows read. Thirty years of weekly fill-ups is about 1,600. */
export const MAX_FOREIGN_CSV_ROWS = 10_000;

/** What a column can be mapped to. */
export type ImportField =
  'date' | 'odometer' | 'volume' | 'pricePerUnit' | 'totalCost' | 'partial' | 'missed' | 'vehicle' | 'notes';

/** Which column (by position in the header) holds each field. */
export type ColumnMapping = Partial<Record<ImportField, number>>;

export interface ForeignRow {
  /** The row's line in the file, the header being line 1. */
  readonly line: number;
  readonly cells: readonly string[];
}

export interface ForeignTable {
  readonly header: readonly string[];
  readonly rows: readonly ForeignRow[];
}

export type TableProblem = 'too-large' | 'too-many-rows' | 'empty' | 'no-rows';

const isBlank = (cells: readonly string[]): boolean => cells.every((cell) => cell.trim() === '');

/**
 * The file as a header and rows, or why not.
 *
 * Both caps are checked on the raw text, so an oversized file is refused
 * before a single cell is allocated. Counting line breaks over-counts a file
 * with newlines inside quoted cells, which is the safe direction.
 */
export function readForeignTable(text: string): { table: ForeignTable } | { problem: TableProblem } {
  if (text.length > MAX_FOREIGN_CSV_CHARS) return { problem: 'too-large' };
  let breaks = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charCodeAt(i);
    // A CRLF pair is one break: count its LF only.
    if (char === 10 || (char === 13 && text.charCodeAt(i + 1) !== 10)) breaks += 1;
  }
  // The header plus the rows, plus a trailing newline.
  if (breaks > MAX_FOREIGN_CSV_ROWS + 1) return { problem: 'too-many-rows' };

  const lines = splitCsv(text);
  const headerAt = lines.findIndex((cells) => !isBlank(cells));
  if (headerAt === -1) return { problem: 'empty' };
  const header = lines[headerAt]!.map((cell) => unguardCsvCell(cell.trim()));
  const rows: ForeignRow[] = [];
  for (let i = headerAt + 1; i < lines.length; i += 1) {
    const cells = lines[i]!;
    if (!isBlank(cells)) rows.push({ line: i + 1, cells });
  }
  if (rows.length === 0) return { problem: 'no-rows' };
  return { table: { header, rows } };
}

/**
 * A CSV somebody chose, sorted (#180): FuelTracker's own — every column
 * `parseCsv` requires, matched as it matches them — is left to `parseCsv`, as
 * it always was; anything else is another app's, read as a table or refused.
 */
export function classifyCsv(text: string): { own: true } | { table: ForeignTable } | { problem: TableProblem } {
  const header = firstRow(text);
  if (header !== null) {
    const names = new Set(header.map((name) => name.trim().toLowerCase()));
    if (CSV_REQUIRED_COLUMNS.every((name) => names.has(name))) return { own: true };
  }
  return readForeignTable(text);
}

/** The first non-blank line's cells, read without splitting the whole file. */
function firstRow(text: string): string[] | null {
  let start = 0;
  while (start < text.length) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = text.length;
    const cells = splitCsv(text.slice(start, end))[0];
    if (cells !== undefined && !isBlank(cells)) return cells;
    start = end + 1;
  }
  return null;
}

// MARK: - Recognising a source

export interface Recognised {
  readonly source: 'fuelly';
  readonly mapping: ColumnMapping;
  /** The units the header names; the rest the user chooses. */
  readonly units: { readonly volume?: VolumeUnit; readonly distance?: DistanceUnit };
}

/**
 * A Fuelly export, by its documented columns (#180), or `null`.
 *
 * `odometer` is preferred to `miles`, and says nothing about its unit; `miles`,
 * `gallons` and `litres` do.
 */
export function recogniseFuelly(header: readonly string[]): Recognised | null {
  const names = header.map((name) => name.trim().toLowerCase());
  const at = (...aliases: string[]): number | undefined => {
    for (const alias of aliases) {
      const position = names.indexOf(alias);
      if (position !== -1) return position;
    }
    return undefined;
  };

  const date = at('fuelup_date');
  const odometer = at('odometer', 'miles');
  const volume = at('gallons', 'litres', 'liters');
  const price = at('price');
  if (date === undefined || odometer === undefined || volume === undefined || price === undefined) return null;

  const mapping: ColumnMapping = { date, odometer, volume, pricePerUnit: price };
  const partial = at('partial_fuelup');
  const missed = at('missed_fuelup');
  const notes = at('notes');
  if (partial !== undefined) mapping.partial = partial;
  if (missed !== undefined) mapping.missed = missed;
  if (notes !== undefined) mapping.notes = notes;

  const units: { volume?: VolumeUnit; distance?: DistanceUnit } = {};
  if (names[odometer] === 'miles') units.distance = 'miles';
  units.volume = names[volume] === 'gallons' ? 'gallons' : 'liters';
  return { source: 'fuelly', mapping, units };
}

export type MappingProblem =
  'missing-date' | 'missing-odometer' | 'missing-volume' | 'missing-price' | 'two-prices' | 'column-reused';

/** What stops a mapping being used; empty when it can be. */
export function mappingProblems(mapping: ColumnMapping): MappingProblem[] {
  const problems: MappingProblem[] = [];
  if (mapping.date === undefined) problems.push('missing-date');
  if (mapping.odometer === undefined) problems.push('missing-odometer');
  if (mapping.volume === undefined) problems.push('missing-volume');
  if (mapping.pricePerUnit === undefined && mapping.totalCost === undefined) problems.push('missing-price');
  if (mapping.pricePerUnit !== undefined && mapping.totalCost !== undefined) problems.push('two-prices');
  const columns = Object.values(mapping);
  if (new Set(columns).size !== columns.length) problems.push('column-reused');
  return problems;
}

/** The distinct, non-empty names in a vehicle column, in order of appearance. */
export function vehicleNames(table: ForeignTable, column: number): string[] {
  const names = new Set<string>();
  for (const row of table.rows) {
    const name = cellAt(row, column);
    if (name !== '') names.add(name);
  }
  return [...names];
}

// MARK: - Dates

/** Month-first (US) or day-first. */
export type DateOrder = 'mdy' | 'dmy';

const ISO_DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const SLASH_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?: +(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

/**
 * The order the file's slash dates are written in: `null` when it has none,
 * the one order every one of them fits, or `'ask'` — when every row reads
 * both ways, or the rows disagree. It never guesses.
 */
export function dateOrderFor(values: readonly string[]): DateOrder | 'ask' | null {
  let slashes = 0;
  let mdy = true;
  let dmy = true;
  for (const value of values) {
    const match = SLASH_DATE.exec(unguardCsvCell(value.trim()));
    if (match === null) continue;
    slashes += 1;
    if (Number(match[1]) > 12) mdy = false;
    if (Number(match[2]) > 12) dmy = false;
  }
  if (slashes === 0) return null;
  if (mdy && !dmy) return 'mdy';
  if (dmy && !mdy) return 'dmy';
  return 'ask';
}

/** A two-digit year: 90–99 are the 1900s, the rest this century. */
const fullYear = (text: string): number => {
  const year = Number(text);
  if (text.length === 4) return year;
  return year >= 90 ? 1900 + year : 2000 + year;
};

/** A local date from its parts, or `null` if it is not a real day and time. */
function localDate(year: number, month: number, day: number, hours = 0, minutes = 0, seconds = 0): Date | null {
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  const date = new Date(year, month - 1, day, hours, minutes, seconds);
  // `Date` rolls 30 February over into March; refuse instead.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

const time = (match: RegExpExecArray): [number, number, number] => [
  Number(match[4] ?? 0),
  Number(match[5] ?? 0),
  Number(match[6] ?? 0),
];

function parseDate(text: string, order: DateOrder | null): Date | null {
  const iso = ISO_DATE.exec(text);
  if (iso !== null) return localDate(Number(iso[1]), Number(iso[2]), Number(iso[3]), ...time(iso));
  const slash = SLASH_DATE.exec(text);
  if (slash === null || order === null) return null;
  const [month, day] = order === 'mdy' ? [slash[1], slash[2]] : [slash[2], slash[1]];
  return localDate(fullYear(slash[3]!), Number(month), Number(day), ...time(slash));
}

/** Dates before this are a misread, not a fill-up (as `fillUpLink.ts`). */
const EARLIEST_DATE = new Date(1990, 0, 1).getTime();
/** A day of slack ahead of now: time zones and wrong clocks, not the future. */
const FUTURE_SLACK_MS = 24 * 60 * 60 * 1000;

// MARK: - Rows

export interface ImportOptions {
  readonly mapping: ColumnMapping;
  /** The unit of the volume and price columns. */
  readonly volume: VolumeUnit;
  /** The unit of the odometer column. */
  readonly distance: DistanceUnit;
  /** How slash dates read; `null` refuses them. */
  readonly dateOrder: DateOrder | null;
  /** With a vehicle column, the one vehicle to import; other rows are counted. */
  readonly vehicle: string | null;
  /** Now, in milliseconds; a later date is refused. */
  readonly now: number;
}

export type RowProblem = 'unreadable-date' | 'date-out-of-range' | 'not-a-number' | 'not-positive' | 'unreadable-flag';

export interface RefusedRow {
  readonly line: number;
  readonly problem: RowProblem;
  readonly field: ImportField;
}

export interface ImportedDraft {
  readonly line: number;
  readonly draft: FuelEntryDraft;
}

export interface Conversion {
  readonly drafts: readonly ImportedDraft[];
  readonly refused: readonly RefusedRow[];
  /** Rows that belong to another vehicle in the file. */
  readonly otherVehicles: number;
}

/** A cell, trimmed and with a spreadsheet's formula guard taken off (#29). */
function cellAt(row: ForeignRow, column: number | undefined): string {
  if (column === undefined) return '';
  return unguardCsvCell((row.cells[column] ?? '').trim());
}

/** Plain decimal notation only: no currency signs, no hex, no thousands separators. */
const DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

const TRUE_FLAG = /^(?:1|true|yes|y)$/i;
const FALSE_FLAG = /^(?:0|false|no|n|)$/i;

/** Thrown inside one row's conversion, and caught as its refusal. */
class Refusal {
  constructor(
    readonly problem: RowProblem,
    readonly field: ImportField,
  ) {}
}

function numberIn(row: ForeignRow, column: number | undefined, field: ImportField): number {
  const text = cellAt(row, column);
  const value = DECIMAL.test(text) ? Number(text) : Number.NaN;
  if (!Number.isFinite(value)) throw new Refusal('not-a-number', field);
  if (value <= 0) throw new Refusal('not-positive', field);
  return value;
}

function flagIn(row: ForeignRow, column: number | undefined, field: ImportField): boolean {
  const text = cellAt(row, column);
  if (TRUE_FLAG.test(text)) return true;
  if (FALSE_FLAG.test(text)) return false;
  throw new Refusal('unreadable-flag', field);
}

function convertRow(row: ForeignRow, options: ImportOptions): FuelEntryDraft {
  const { mapping } = options;
  const date = parseDate(cellAt(row, mapping.date), options.dateOrder);
  if (date === null) throw new Refusal('unreadable-date', 'date');
  if (date.getTime() < EARLIEST_DATE || date.getTime() > options.now + FUTURE_SLACK_MS) {
    throw new Refusal('date-out-of-range', 'date');
  }
  const odometer = numberIn(row, mapping.odometer, 'odometer');
  const amount = numberIn(row, mapping.volume, 'volume');
  const pricePerUnit =
    mapping.totalCost === undefined
      ? numberIn(row, mapping.pricePerUnit, 'pricePerUnit')
      : numberIn(row, mapping.totalCost, 'totalCost') / amount;
  const partial = flagIn(row, mapping.partial, 'partial');
  const missed = flagIn(row, mapping.missed, 'missed');

  // The same conversions the form makes from typed values (#93), then the gate.
  const draft = makeFuelEntryDraft({
    date,
    odometer: distances[options.distance].toMiles(odometer),
    gallons: volumes[options.volume].toGallons(amount),
    pricePerGallon: pricePerGallonFrom(pricePerUnit, options.volume),
    isFullTank: !partial,
    missedPreviousFillUp: missed,
    notes: cellAt(row, mapping.notes),
  });
  // Only reachable if a conversion turns a positive, finite value into one
  // that is not (a total over a huge volume rounding to zero).
  if (draft === null) throw new Refusal('not-positive', 'pricePerUnit');
  return draft;
}

/** Every row as a draft or a refusal with its line and reason. */
export function convertRows(table: ForeignTable, options: ImportOptions): Conversion {
  const drafts: ImportedDraft[] = [];
  const refused: RefusedRow[] = [];
  let otherVehicles = 0;
  for (const row of table.rows) {
    if (options.vehicle !== null && cellAt(row, options.mapping.vehicle) !== options.vehicle) {
      otherVehicles += 1;
      continue;
    }
    try {
      drafts.push({ line: row.line, draft: convertRow(row, options) });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      refused.push({ line: row.line, problem: error.problem, field: error.field });
    }
  }
  return { drafts, refused, otherVehicles };
}

// MARK: - Duplicates

/** The parts of a stored fill-up a duplicate is judged by. */
export interface FillUpFingerprint {
  readonly date: number;
  readonly odometer: number;
  readonly gallons: number;
}

/** Odometer slack, in miles: a rounded reading is the same reading. */
const ODOMETER_SLACK = 1;
/** Volume slack, as a fraction: litres rounded to two places, converted back. */
const VOLUME_SLACK = 0.005;

const sameDay = (a: number, b: number): boolean => {
  const x = new Date(a);
  const y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
};

const isSame = (draft: FuelEntryDraft, stored: FillUpFingerprint): boolean =>
  sameDay(draft.date.getTime(), stored.date) &&
  Math.abs(draft.odometer - stored.odometer) <= ODOMETER_SLACK &&
  Math.abs(draft.gallons - stored.gallons) <= stored.gallons * VOLUME_SLACK;

/**
 * The drafts the car does not already have, and how many it does — so
 * importing the same file twice adds nothing. A row repeated within the file
 * is imported once.
 */
export function withoutDuplicates(
  drafts: readonly ImportedDraft[],
  existing: readonly FillUpFingerprint[],
): { fresh: ImportedDraft[]; duplicates: number } {
  const seen: FillUpFingerprint[] = [...existing];
  const fresh: ImportedDraft[] = [];
  let duplicates = 0;
  for (const imported of drafts) {
    if (seen.some((stored) => isSame(imported.draft, stored))) {
      duplicates += 1;
      continue;
    }
    fresh.push(imported);
    seen.push({ ...imported.draft, date: imported.draft.date.getTime() });
  }
  return { fresh, duplicates };
}
