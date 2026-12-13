import type { ReactElement } from 'react';
import { useId, useState } from 'react';
import { useFuelLog } from '../fuelLog';

/** What has to be typed before anything is deleted. Compared without case or surrounding spaces. */
const CONFIRMATION = 'DELETE';

/**
 * Settings → Delete my data (#185): a backup offered first, then a typed
 * confirmation, then the account's copy and this device's database are
 * deleted and the session ends (`eraseAccount`, from `bootstrap.ts`).
 *
 * A failure is said as it is: the deletion may have begun, and pressing again
 * finishes it, because every step is safe to repeat.
 */
export function DeleteDataSection({ onErase }: { readonly onErase: () => Promise<void> }): ReactElement {
  // One base per rendering, so a component shown twice never repeats an id (#95).
  const idBase = useId();
  const { saveBackup } = useFuelLog();
  const [typed, setTyped] = useState('');
  const [erasing, setErasing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [backedUp, setBackedUp] = useState(false);
  const confirmed = typed.trim().toUpperCase() === CONFIRMATION;

  async function erase(): Promise<void> {
    setErasing(true);
    setFailed(false);
    try {
      await onErase();
    } catch {
      setFailed(true);
    } finally {
      setErasing(false);
    }
  }

  return (
    <section className="card" aria-labelledby={`${idBase}-heading`}>
      <h2 className="card__title" id={`${idBase}-heading`}>
        Delete my data
      </h2>
      <p className="stack-sm">
        Deletes every car, fill-up, service, receipt photo and location in your account — in the cloud and on this
        device — and signs you out. Your other devices empty themselves the next time they sync. It cannot be undone.
      </p>
      <p className="stack-sm">
        Cars of yours that you share stop being shared. Cars shared with you stay with their owners, with every fill-up
        on them; you are taken off their member list.
      </p>

      <p className="stack">
        <button
          className="button button--secondary"
          type="button"
          onClick={() => void saveBackup().then(() => setBackedUp(true))}
        >
          Save a backup first
        </button>
      </p>
      {backedUp && (
        <p className="stack-sm" role="status">
          Backup saved.
        </p>
      )}

      <label className="field" htmlFor={`${idBase}-confirm`}>
        <span className="field__label">Type DELETE to confirm</span>
        <input
          id={`${idBase}-confirm`}
          type="text"
          autoComplete="off"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
      </label>

      <button
        className="button button--danger"
        type="button"
        disabled={!confirmed || erasing}
        onClick={() => void erase()}
      >
        {erasing ? 'Deleting…' : 'Delete my data'}
      </button>

      {failed && (
        <p className="warning after-sm" role="alert">
          The deletion did not finish — it may have begun. Nothing is lost by trying again: press Delete my data to
          finish it.
        </p>
      )}
    </section>
  );
}
