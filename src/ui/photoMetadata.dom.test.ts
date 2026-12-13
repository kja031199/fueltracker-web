import { describe, expect, test } from 'vitest';
import { photoCaptureDate } from './photoMetadata';
import { exifJpeg } from '../test/exifJpeg';

/**
 * The real parser, on a real EXIF block (#207). Until this file, no test gave
 * the reader a photo with a date in it, and the reader returned `null` for
 * every photo.
 */

const NOW = new Date(2026, 9, 15, 12, 0, 0);

describe('a photo with a capture date', () => {
  test('reads DateTimeOriginal, as the local time it was written in', async () => {
    const photo = exifJpeg({ 36867: '2026:10:12 08:30:00' });
    expect(await photoCaptureDate(photo, NOW)).toEqual(new Date(2026, 9, 12, 8, 30, 0));
  });

  test('prefers DateTimeOriginal to CreateDate', async () => {
    const photo = exifJpeg({ 36867: '2026:10:12 08:30:00', 36868: '2026:10:11 07:00:00' });
    expect(await photoCaptureDate(photo, NOW)).toEqual(new Date(2026, 9, 12, 8, 30, 0));
  });

  test('falls back to CreateDate', async () => {
    const photo = exifJpeg({ 36868: '2026:10:11 07:00:00' });
    expect(await photoCaptureDate(photo, NOW)).toEqual(new Date(2026, 9, 11, 7, 0, 0));
  });
});

describe('a photo whose date cannot be a past fuel purchase', () => {
  test('a date days in the future is refused', async () => {
    expect(await photoCaptureDate(exifJpeg({ 36867: '2026:10:20 08:30:00' }), NOW)).toBeNull();
  });

  test('a date before 1990 is refused', async () => {
    expect(await photoCaptureDate(exifJpeg({ 36867: '1989:12:31 23:59:59' }), NOW)).toBeNull();
  });

  test('the camera-default blank date is refused', async () => {
    expect(await photoCaptureDate(exifJpeg({ 36867: '0000:00:00 00:00:00' }), NOW)).toBeNull();
  });
});

describe('a photo with no usable metadata', () => {
  test('a blank file is no date, not an error', async () => {
    expect(await photoCaptureDate(new Blob([new Uint8Array(2048)], { type: 'image/jpeg' }), NOW)).toBeNull();
  });
});
