import type { ReactElement } from 'react';
import { useId, useRef, useState } from 'react';
import { countOf } from '../../domain/format';
import { datedOutOfRangeText, describeSince } from '../wording';
import { useBackupStatus, useFuelLog } from '../fuelLog';
import { useDisplay } from '../session';
import type { ForeignTable } from '../../data/foreignCsv';
import { ForeignImport } from './ForeignImport';

/**
 * Settings → Backup and restore. Backup, restore and sync all go through the
 * fuel log (#56): an import refreshes the screens and schedules a sync, and a
 * backup is recorded for the reminder (#93), without this section asking.
 */
export function BackupSection(): ReactElement {
  // One base per rendering, so a component shown twice never repeats an id (#95).
  const idBase = useId();
  const { saveBackup, exportCsv, importFile } = useFuelLog();
  const { lastBackupAt } = useBackupStatus();
  const { locale } = useDisplay().style;
  const fillUps = (n: number): string => countOf(n, { one: '# fill-up', other: '# fill-ups' }, locale);
  const vehicles = (n: number): string => countOf(n, { one: '# vehicle', other: '# vehicles' }, locale);
  const fileInput = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [problems, setProblems] = useState<readonly string[]>([]);
  // Another app's CSV, waiting in its preview (#180); a new file starts a new one.
  const [foreign, setForeign] = useState<{ readonly table: ForeignTable; readonly key: number } | null>(null);

  async function exportJson(): Promise<void> {
    const saved = await saveBackup();
    setProblems([]);
    setStatus(`Saved a backup of ${vehicles(saved.vehicles)} and ${fillUps(saved.fillUps)}.`);
  }

  async function exportSpreadsheet(): Promise<void> {
    const count = await exportCsv();
    setProblems([]);
    setStatus(`Saved ${fillUps(count)} as CSV.`);
  }

  async function chooseFile(file: File): Promise<void> {
    const { summary, problems: found, foreign: table } = await importFile(file);
    setForeign(table === undefined ? null : { table, key: Date.now() });
    setStatus(
      summary === null
        ? null
        : `Imported ${fillUps(summary.fillUpsWritten)} and ${vehicles(summary.vehiclesWritten)}. ` +
            `${countOf(summary.skippedOlder, { one: '# row was', other: '# rows were' }, locale)} already up to date.` +
            // #193: kept, not refused, so it is said here or not at all.
            (summary.datedOutOfRange > 0 ? ` ${datedOutOfRangeText(summary.datedOutOfRange, false, locale)}.` : ''),
    );
    setProblems(found);
  }

  return (
    <section className="card" aria-labelledby={`${idBase}-backup-heading`}>
      <h2 className="card__title" id={`${idBase}-backup-heading`}>
        Backup and restore
      </h2>

      <p className="stack-sm">
        Last backup: <strong>{describeSince(lastBackupAt, Date.now(), locale)}</strong>.
      </p>
      <p className="stack muted">
        Only the JSON export counts as a backup. The CSV is fill-ups only — no vehicles, no deletions, no receipt photos
        — so it is for spreadsheets, not for restoring.
      </p>

      <div className="row-actions">
        <button className="button" type="button" onClick={() => void exportJson()}>
          Export backup (JSON)
        </button>
        <button className="button button--secondary" type="button" onClick={() => void exportSpreadsheet()}>
          Export spreadsheet (CSV)
        </button>
        <button className="button button--secondary" type="button" onClick={() => fileInput.current?.click()}>
          Import a file
        </button>
      </div>

      <input
        ref={fileInput}
        type="file"
        accept=".json,.csv,application/json,text/csv"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Reset first, so choosing the same file twice fires again.
          event.target.value = '';
          if (file !== undefined) void chooseFile(file);
        }}
      />

      {status !== null && (
        <p className="flush-bottom" role="status">
          {status}
        </p>
      )}

      {foreign !== null && (
        <ForeignImport
          key={foreign.key}
          table={foreign.table}
          onDone={(message) => {
            setForeign(null);
            setStatus(message);
          }}
          onCancel={() => setForeign(null)}
        />
      )}

      {problems.length > 0 && (
        <div className="warning space-above">
          <strong>{countOf(problems.length, { one: '# row', other: '# rows' }, locale)} could not be imported:</strong>
          <ul className="indent-list">
            {problems.slice(0, 10).map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
          {problems.length > 10 && <p className="flush">…and {problems.length - 10} more.</p>}
        </div>
      )}

      <p className="note flush-bottom">
        The JSON backup is the complete one — every vehicle, every fill-up, and the deletions too — and importing it
        merges rather than replaces, so restoring an old backup will not wipe out newer entries. The CSV is for
        spreadsheets: fill-ups only, in miles and US gallons whatever you have selected above, with the unit named in
        each column heading.
      </p>
    </section>
  );
}
