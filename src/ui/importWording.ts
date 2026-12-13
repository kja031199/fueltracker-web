/**
 * The words for importing another app's CSV (#180), and for a backup too
 * large to read (#189). `foreignCsv.ts` speaks in codes; this is where each
 * one becomes a sentence, so a code added there without words here fails the
 * typecheck.
 */

import type { ImportField, MappingProblem, RowProblem, TableProblem } from '../data/foreignCsv';

const TABLE: Record<TableProblem, string> = {
  'too-large': 'That file is too large to import.',
  'too-many-rows': 'That file has too many rows to import.',
  empty: 'That file is empty.',
  'no-rows': 'That file has a header but no rows.',
};

/** A JSON backup over `MAX_BACKUP_FILE_BYTES`, refused before it is read (#189). */
export const BACKUP_TOO_LARGE = 'That backup is over 100 MB, too large to import.';

export const tableProblemText = (problem: TableProblem): string => TABLE[problem];

/** What a column holds, as the mapping step labels it. */
export const FIELD_NAMES: Record<ImportField, string> = {
  date: 'Date',
  odometer: 'Odometer',
  volume: 'Volume',
  pricePerUnit: 'Price per unit',
  totalCost: 'Total cost',
  partial: 'Partial fill-up',
  missed: 'Missed fill-up',
  vehicle: 'Vehicle',
  notes: 'Notes',
};

const MAPPING: Record<MappingProblem, string> = {
  'missing-date': 'Choose the date column.',
  'missing-odometer': 'Choose the odometer column.',
  'missing-volume': 'Choose the volume column.',
  'missing-price': 'Choose a price per unit or a total cost column.',
  'two-prices': 'Choose a price per unit or a total cost column, not both.',
  'column-reused': 'Each column can be used for one thing only.',
};

export const mappingProblemText = (problem: MappingProblem): string => MAPPING[problem];

const ROW: Record<RowProblem, string> = {
  'unreadable-date': 'is not a date it can read',
  'date-out-of-range': 'is before 1990 or in the future',
  'not-a-number': 'is not a number',
  'not-positive': 'is not above zero',
  'unreadable-flag': 'is not yes or no',
};

/** "Row 4: the volume is not above zero." */
export function rowProblemText(line: number, problem: RowProblem, field: ImportField): string {
  return `Row ${line}: the ${FIELD_NAMES[field].toLowerCase()} ${ROW[problem]}.`;
}
