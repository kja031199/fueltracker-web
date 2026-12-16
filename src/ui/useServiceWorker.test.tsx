import { describe, expect, test, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useServiceWorker } from './useServiceWorker';

/**
 * The update prompt and applying an update (#195), with the PWA plugin's
 * register function stubbed: the test plays the service worker, announcing a
 * new version or an offline-ready cache, and sees what the hook offers.
 */
interface Callbacks {
  onNeedRefresh?: () => void;
  onOfflineReady?: () => void;
}

const sw = vi.hoisted(() => ({
  callbacks: null as Callbacks | null,
  updateSW: null as null | ((reload?: boolean) => Promise<void>),
}));

vi.mock('virtual:pwa-register', () => ({
  registerSW: (options: Callbacks) => {
    sw.callbacks = options;
    return (reload?: boolean) => sw.updateSW!(reload);
  },
}));

async function registered() {
  sw.callbacks = null;
  sw.updateSW = vi.fn(async () => {});
  const hook = renderHook(() => useServiceWorker());
  await waitFor(() => expect(sw.callbacks).not.toBeNull());
  return { hook, callbacks: sw.callbacks!, updateSW: sw.updateSW };
}

describe('the service worker hook', () => {
  test('offers nothing until the worker says so', async () => {
    const { hook } = await registered();
    expect(hook.result.current.updateReady).toBe(false);
    expect(hook.result.current.offlineReady).toBe(false);
  });

  test('says a new version is ready, and waits to be asked', async () => {
    const { hook, callbacks, updateSW } = await registered();
    act(() => callbacks.onNeedRefresh!());
    expect(hook.result.current.updateReady).toBe(true);
    expect(updateSW).not.toHaveBeenCalled();
  });

  test('applies the waiting version, reloading, when asked', async () => {
    const { hook, callbacks, updateSW } = await registered();
    act(() => callbacks.onNeedRefresh!());
    await waitFor(() => expect(hook.result.current.updateReady).toBe(true));
    act(() => hook.result.current.update());
    expect(updateSW).toHaveBeenCalledExactlyOnceWith(true);
  });

  test('says when it will work offline, and can be told to stop saying it', async () => {
    const { hook, callbacks } = await registered();
    act(() => callbacks.onOfflineReady!());
    expect(hook.result.current.offlineReady).toBe(true);
    act(() => hook.result.current.dismissOfflineReady());
    expect(hook.result.current.offlineReady).toBe(false);
  });
});
