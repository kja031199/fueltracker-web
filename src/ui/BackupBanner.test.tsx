import { describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BackupBanner } from './BackupBanner';

/** Each reason the backup prompt gives, as the reader sees it (#195). */
describe('the backup banner', () => {
  const noop = (): void => {};

  test('shows nothing without a reason', () => {
    const { container } = render(<BackupBanner reason={null} onBackUp={noop} onDismiss={noop} />);
    expect(container).toBeEmptyDOMElement();
  });

  test('says when no backup has ever been saved', () => {
    render(<BackupBanner reason="never" onBackUp={noop} onDismiss={noop} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'You have never saved a backup. It is the only copy that does not depend on your Google account.',
    );
  });

  test('says when the last backup is over a month old', () => {
    render(<BackupBanner reason="stale" onBackUp={noop} onDismiss={noop} />);
    expect(screen.getByRole('status')).toHaveTextContent('It has been over a month since your last backup.');
  });

  test('says how many fill-ups have been added since the last backup', () => {
    render(<BackupBanner reason="manyNewEntries" onBackUp={noop} onDismiss={noop} />);
    expect(screen.getByRole('status')).toHaveTextContent('You have added 25 or more fill-ups since your last backup.');
  });

  test('saves a backup or steps aside when asked', async () => {
    const user = userEvent.setup();
    const onBackUp = vi.fn();
    const onDismiss = vi.fn();
    render(<BackupBanner reason="stale" onBackUp={onBackUp} onDismiss={onDismiss} />);
    await user.click(screen.getByRole('button', { name: 'Save a backup' }));
    expect(onBackUp).toHaveBeenCalledOnce();
    expect(onDismiss).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
