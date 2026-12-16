import { describe, expect, test, vi } from 'vitest';
import { preferredColorScheme, watchColorScheme } from './theme';

/**
 * Following the system's dark mode (#195), with `matchMedia` stubbed: a
 * media query list that can say "dark" and announce a change, through either
 * the current `addEventListener` or the older `addListener` some engines
 * still only have.
 */
type Handler = (event: { matches: boolean }) => void;

function mediaQuery(matches: boolean, modern: boolean) {
  const handlers = new Set<Handler>();
  const list = {
    matches,
    addListener: vi.fn((h: Handler) => void handlers.add(h)),
    removeListener: vi.fn((h: Handler) => void handlers.delete(h)),
    ...(modern
      ? {
          addEventListener: vi.fn((_: string, h: Handler) => void handlers.add(h)),
          removeEventListener: vi.fn((_: string, h: Handler) => void handlers.delete(h)),
        }
      : {}),
  };
  const change = (dark: boolean): void => {
    for (const h of handlers) h({ matches: dark });
  };
  return { list, change, handlers };
}

function stubSystem(matches: boolean, modern = true) {
  const query = mediaQuery(matches, modern);
  const matchMedia = vi.fn(() => query.list);
  vi.stubGlobal('window', { matchMedia });
  return { ...query, matchMedia };
}

describe('the colour scheme the system asks for', () => {
  test('is dark when the system is dark', () => {
    const { matchMedia } = stubSystem(true);
    expect(preferredColorScheme()).toBe('dark');
    expect(matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
  });

  test('is light when the system is light', () => {
    stubSystem(false);
    expect(preferredColorScheme()).toBe('light');
  });

  test('is light where there is no matchMedia', () => {
    vi.stubGlobal('window', {});
    expect(preferredColorScheme()).toBe('light');
  });
});

describe.each([
  ['addEventListener', true],
  ['the older addListener', false],
])('following a change of system scheme, through %s', (_, modern) => {
  test('reports each change, and stops after unsubscribing', () => {
    const system = stubSystem(false, modern);
    const seen: string[] = [];
    const stop = watchColorScheme((scheme) => seen.push(scheme));

    system.change(true);
    system.change(false);
    expect(seen).toEqual(['dark', 'light']);

    stop();
    expect(system.handlers.size).toBe(0);
    system.change(true);
    expect(seen).toEqual(['dark', 'light']);
  });

  test('uses the listener the engine has', () => {
    const system = stubSystem(false, modern);
    watchColorScheme(() => {});
    expect(system.list.addListener).toHaveBeenCalledTimes(modern ? 0 : 1);
  });
});

test('watching where there is no matchMedia does nothing, and stops cleanly', () => {
  vi.stubGlobal('window', {});
  const onChange = vi.fn();
  const stop = watchColorScheme(onChange);
  expect(() => stop()).not.toThrow();
  expect(onChange).not.toHaveBeenCalled();
});
