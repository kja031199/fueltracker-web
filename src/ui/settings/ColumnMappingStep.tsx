import type { ReactElement } from 'react';
import { useId } from 'react';
import { mappingProblems, type ColumnMapping, type ForeignTable, type ImportField } from '../../data/foreignCsv';
import { FIELD_NAMES, mappingProblemText } from '../importWording';

/**
 * The mapping step for a CSV FuelTracker does not recognise (#180): the first
 * rows as they are in the file, and a column picker for each field. What is
 * still missing is listed under it; the preview converts nothing until the
 * mapping has no problems.
 */

/** Rows shown before importing. */
export const PREVIEW_ROWS = 5;

const FIELDS: readonly ImportField[] = [
  'date',
  'odometer',
  'volume',
  'pricePerUnit',
  'totalCost',
  'partial',
  'missed',
  'vehicle',
  'notes',
];

export interface ColumnMappingStepProps {
  readonly table: ForeignTable;
  readonly mapping: ColumnMapping;
  readonly onChange: (mapping: ColumnMapping) => void;
}

export function ColumnMappingStep({ table, mapping, onChange }: ColumnMappingStepProps): ReactElement {
  const idBase = useId();
  const problems = mappingProblems(mapping);

  function mapColumn(field: ImportField, value: string): void {
    const next = { ...mapping };
    if (value === '') delete next[field];
    else next[field] = Number(value);
    onChange(next);
  }

  return (
    <>
      <div className="table-scroll stack-sm">
        <table>
          <thead>
            <tr>
              {table.header.map((name, column) => (
                <th key={column} scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.slice(0, PREVIEW_ROWS).map((row) => (
              <tr key={row.line}>
                {table.header.map((_, column) => (
                  <td key={column}>{row.cells[column] ?? ''}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {FIELDS.map((field) => (
        <div className="field" key={field}>
          <label className="field__label" htmlFor={`${idBase}-column-${field}`}>
            {FIELD_NAMES[field]} column
          </label>
          <select
            id={`${idBase}-column-${field}`}
            value={mapping[field] === undefined ? '' : String(mapping[field])}
            onChange={(event) => mapColumn(field, event.target.value)}
          >
            <option value="">—</option>
            {table.header.map((name, column) => (
              <option key={column} value={String(column)}>
                {name}
              </option>
            ))}
          </select>
        </div>
      ))}
      {problems.length > 0 && (
        <ul className="indent-list">
          {problems.map((problem) => (
            <li key={problem}>{mappingProblemText(problem)}</li>
          ))}
        </ul>
      )}
    </>
  );
}
