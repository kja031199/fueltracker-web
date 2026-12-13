import { describe, expect, test } from 'vitest';
import { CREATE_DATE, DATE_TIME_ORIGINAL, exifCaptureDate } from './exifDate';

/**
 * The tag-to-date step, on crafted tag objects, without the parser (#196,
 * #207). The tags are what exifr's `mini` build returns: keyed by number, the
 * value the EXIF string as written.
 */

const NOW = new Date(2026, 9, 15, 12, 0, 0);

const read = (tags: unknown) => exifCaptureDate(tags, NOW);

describe('the tag numbers', () => {
  test('are the EXIF standard ones', () => {
    expect(DATE_TIME_ORIGINAL).toBe(36867);
    expect(CREATE_DATE).toBe(36868);
  });
});

describe('what the parser hands back that is not tags', () => {
  test.each([
    ['undefined', undefined],
    ['null', null],
    ['a string', '2026:10:12 08:30:00'],
    ['a number', 1_760_000_000_000],
    ['an array', ['2026:10:12 08:30:00']],
  ])('%s is no date', (_, tags) => {
    expect(read(tags)).toBeNull();
  });
});

describe('a date string', () => {
  test('is read as the local time it was written in', () => {
    expect(read({ 36867: '2026:10:12 08:30:05' })).toEqual(new Date(2026, 9, 12, 8, 30, 5));
  });

  test('padding the camera left after it is ignored', () => {
    expect(read({ 36867: '2026:10:12 08:30:05 ' })).toEqual(new Date(2026, 9, 12, 8, 30, 5));
  });

  test.each([
    ['the blank a camera writes when it has no clock', '0000:00:00 00:00:00'],
    ['blanks', '    :  :     :  :  '],
    ['a month 13', '2026:13:01 08:30:00'],
    ['31 September', '2026:09:31 08:30:00'],
    ['hour 24', '2026:10:12 24:00:00'],
    ['minute 60', '2026:10:12 08:60:00'],
    ['second 60', '2026:10:12 08:30:60'],
    ['ISO dashes', '2026-10-12 08:30:00'],
    ['no time', '2026:10:12'],
    ['text before it', 'x2026:10:12 08:30:00'],
    ['text after it', '2026:10:12 08:30:00x'],
    ['a value that is not a string', 1_760_000_000_000],
    ['a Date (only the full build revives one)', new Date(2026, 9, 12)],
  ])('%s is no date', (_, value) => {
    expect(read({ 36867: value })).toBeNull();
  });
});

describe('the plausibility guard', () => {
  test('a date before 1990 is refused', () => {
    expect(read({ 36867: '1989:12:31 23:59:59' })).toBeNull();
    expect(read({ 36867: '1900:01:01 00:00:00' })).toBeNull();
  });

  test('1 January 1990 is accepted', () => {
    expect(read({ 36867: '1990:01:01 00:00:00' })).toEqual(new Date(1990, 0, 1));
  });

  test('a date two days ahead is refused, and one in 2099', () => {
    expect(read({ 36867: '2026:10:17 12:00:00' })).toBeNull();
    expect(read({ 36867: '2099:01:01 00:00:00' })).toBeNull();
  });

  test('a day of clock skew is allowed', () => {
    expect(read({ 36867: '2026:10:16 11:00:00' })).toEqual(new Date(2026, 9, 16, 11, 0, 0));
  });

  test('just past a day ahead is refused', () => {
    expect(read({ 36867: '2026:10:16 12:00:01' })).toBeNull();
  });
});

describe('which tag wins', () => {
  test('DateTimeOriginal over CreateDate', () => {
    expect(read({ 36867: '2026:10:12 08:30:00', 36868: '2026:10:11 07:00:00' })).toEqual(
      new Date(2026, 9, 12, 8, 30, 0),
    );
  });

  test('CreateDate when DateTimeOriginal is missing', () => {
    expect(read({ 36868: '2026:10:11 07:00:00' })).toEqual(new Date(2026, 9, 11, 7, 0, 0));
  });

  test('CreateDate when DateTimeOriginal is implausible', () => {
    expect(read({ 36867: '2099:01:01 00:00:00', 36868: '2026:10:11 07:00:00' })).toEqual(
      new Date(2026, 9, 11, 7, 0, 0),
    );
  });

  test('CreateDate when DateTimeOriginal is malformed', () => {
    expect(read({ 36867: 'yesterday', 36868: '2026:10:11 07:00:00' })).toEqual(new Date(2026, 9, 11, 7, 0, 0));
  });

  test('no date when both are implausible', () => {
    expect(read({ 36867: '2099:01:01 00:00:00', 36868: '1980:01:01 00:00:00' })).toBeNull();
  });

  test('a tag only inherited is not read', () => {
    const inherited = Object.create({ 36867: '2026:10:12 08:30:00' }) as object;
    expect(read(inherited)).toBeNull();
  });

  test('prototype-shaped keys are ignored', () => {
    const hostile = JSON.parse('{"__proto__": {"36867": "2026:10:12 08:30:00"}, "constructor": "2026:10:12 08:30:00"}');
    expect(read(hostile)).toBeNull();
  });
});
