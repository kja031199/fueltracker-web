import { describe, expect, test } from 'vitest';
import { EARLIEST_ENTRY_DATE, ENTRY_DATE_SLACK_MS, isPlausibleEntryDate } from './entryDate';

/** The one date rule for a new or edited entry (#193). */

const NOW = new Date(2026, 11, 13, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

describe('a plausible entry date', () => {
  test('now and an ordinary past date are plausible', () => {
    expect(isPlausibleEntryDate(NOW, NOW)).toBe(true);
    expect(isPlausibleEntryDate(new Date(2019, 5, 1), NOW)).toBe(true);
  });

  test('exactly one day ahead is accepted: time zones and slow clocks', () => {
    expect(isPlausibleEntryDate(new Date(NOW.getTime() + DAY), NOW)).toBe(true);
  });

  test('one day and one second ahead is refused', () => {
    expect(isPlausibleEntryDate(new Date(NOW.getTime() + DAY + 1000), NOW)).toBe(false);
  });

  test('decades ahead is refused: a typed 2062 for 2026', () => {
    expect(isPlausibleEntryDate(new Date(2062, 11, 13), NOW)).toBe(false);
  });

  test('1 January 1990, local midnight, is the first plausible moment', () => {
    expect(isPlausibleEntryDate(new Date(1990, 0, 1, 0, 0, 0), NOW)).toBe(true);
  });

  test('31 December 1989 is refused, to its last second', () => {
    expect(isPlausibleEntryDate(new Date(1989, 11, 31), NOW)).toBe(false);
    expect(isPlausibleEntryDate(new Date(1989, 11, 31, 23, 59, 59), NOW)).toBe(false);
  });

  test('an invalid date is refused', () => {
    expect(isPlausibleEntryDate(new Date(Number.NaN), NOW)).toBe(false);
  });

  test('the window moves with now', () => {
    const later = new Date(2030, 0, 1);
    expect(isPlausibleEntryDate(new Date(2029, 11, 31), NOW)).toBe(false);
    expect(isPlausibleEntryDate(new Date(2029, 11, 31), later)).toBe(true);
  });

  test('the constants say what the rule says', () => {
    expect(EARLIEST_ENTRY_DATE).toEqual(new Date(1990, 0, 1));
    expect(ENTRY_DATE_SLACK_MS).toBe(DAY);
  });
});
