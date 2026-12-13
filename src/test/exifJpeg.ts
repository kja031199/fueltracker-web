/**
 * A JPEG with an EXIF block, built byte by byte (#207).
 *
 * The receipt tests used blank photos, which have no EXIF, so the capture date
 * was `null` whether or not the reader worked — and it did not work: every
 * photo came back without a date and no test noticed. A photo from this
 * builder goes through the real parser.
 *
 * The layout is the smallest that is a real EXIF file: the JPEG start marker,
 * an APP1 segment holding `Exif\0\0` and a little-endian TIFF header, IFD0 with
 * one entry (the pointer to the EXIF directory), the EXIF directory with one
 * ASCII entry per tag, the strings, and the end marker. Tags are by number:
 * 36867 is DateTimeOriginal, 36868 CreateDate.
 */
export function exifJpeg(tags: Readonly<Record<number, string>>): Blob {
  const entries = Object.entries(tags).map(([tag, text]) => ({
    tag: Number(tag),
    bytes: new TextEncoder().encode(`${text}\0`),
  }));
  const ifd0At = 8;
  const exifAt = ifd0At + 2 + 12 + 4;
  let stringAt = exifAt + 2 + 12 * entries.length + 4;
  const size = stringAt + entries.reduce((sum, { bytes }) => sum + bytes.length, 0);

  const tiff = new Uint8Array(size);
  const view = new DataView(tiff.buffer);
  view.setUint16(0, 0x4949); // "II": little-endian
  view.setUint16(2, 42, true);
  view.setUint32(4, ifd0At, true);

  view.setUint16(ifd0At, 1, true);
  view.setUint16(ifd0At + 2, 0x8769, true); // the EXIF directory's pointer
  view.setUint16(ifd0At + 4, 4, true); // LONG
  view.setUint32(ifd0At + 6, 1, true);
  view.setUint32(ifd0At + 10, exifAt, true);
  view.setUint32(ifd0At + 14, 0, true); // no next directory

  view.setUint16(exifAt, entries.length, true);
  entries.forEach(({ tag, bytes }, index) => {
    const entry = exifAt + 2 + 12 * index;
    view.setUint16(entry, tag, true);
    view.setUint16(entry + 2, 2, true); // ASCII
    view.setUint32(entry + 4, bytes.length, true);
    view.setUint32(entry + 8, stringAt, true);
    tiff.set(bytes, stringAt);
    stringAt += bytes.length;
  });
  view.setUint32(exifAt + 2 + 12 * entries.length, 0, true);

  const header = new TextEncoder().encode('Exif\0\0');
  const segmentLength = 2 + header.length + tiff.length;
  return new Blob(
    [
      new Uint8Array([0xff, 0xd8, 0xff, 0xe1, segmentLength >> 8, segmentLength & 0xff]),
      header,
      tiff,
      new Uint8Array([0xff, 0xd9]),
    ],
    { type: 'image/jpeg' },
  );
}
