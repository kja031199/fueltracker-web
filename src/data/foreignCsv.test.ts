import { describe, expect, test } from 'vitest';
import {
  MAX_FOREIGN_CSV_BYTES,
  MAX_FOREIGN_CSV_CHARS,
  MAX_FOREIGN_CSV_ROWS,
  classifyCsv,
  convertRows,
  dateOrderFor,
  mappingProblems,
  readForeignTable,
  recogniseFuelly,
  vehicleNames,
  withoutDuplicates,
  type ColumnMapping,
  type ForeignTable,
  type ImportOptions,
} from './foreignCsv';
import { makeFuelEntryDraft } from '../domain/fuelEntryDraft';
import { distance, pricePerGallonFrom, volume } from '../domain/units';

/**
 * Importing another app's CSV (#180, part 1: the reading, no screen yet).
 * A file from another app is untrusted input like any other: every row ends
 * at the draft gate, and every refusal names its row and why.
 */

const NOW = new Date(2026, 11, 12, 12, 0).getTime();

function table(text: string): ForeignTable {
  const read = readForeignTable(text);
  if (!('table' in read)) throw new Error(`unreadable: ${read.problem}`);
  return read.table;
}

const FUELLY = [
  'fuelup_date,odometer,gallons,price,partial_fuelup,missed_fuelup,notes',
  '2026-01-05,10000,10.5,3.299,0,0,first',
  '2026-01-19,10320,9.8,3.199,1,0,',
  '2026-02-02,10650,10.1,3.099,0,1,after a gap',
].join('\n');

function fuellyOptions(text: string, overrides: Partial<ImportOptions> = {}): ImportOptions {
  const recognised = recogniseFuelly(table(text).header);
  if (recognised === null) throw new Error('not recognised');
  return {
    mapping: recognised.mapping,
    volume: recognised.units.volume ?? 'gallons',
    distance: recognised.units.distance ?? 'miles',
    dateOrder: null,
    vehicle: null,
    now: NOW,
    ...overrides,
  };
}

describe('reading the table', () => {
  test('an empty file, or one with only blank lines, has no header', () => {
    expect(readForeignTable('')).toEqual({ problem: 'empty' });
    expect(readForeignTable('\n , \r\n')).toEqual({ problem: 'empty' });
  });

  test('a header with no rows is refused', () => {
    expect(readForeignTable('fuelup_date,odometer\n')).toEqual({ problem: 'no-rows' });
  });

  test('rows keep their line in the file, counting the header as line 1', () => {
    const t = table('a,b\n\n1,2\n3,4\n');
    expect(t.header).toEqual(['a', 'b']);
    expect(t.rows.map((row) => row.line)).toEqual([3, 4]);
  });

  test('an oversized file is refused before it is split', () => {
    expect(readForeignTable('x'.repeat(MAX_FOREIGN_CSV_CHARS + 1))).toEqual({ problem: 'too-large' });
    expect('table' in readForeignTable(`a\n${'1'.repeat(MAX_FOREIGN_CSV_CHARS - 10)}`)).toBe(true);
  });

  test('too many rows are refused before they are split', () => {
    const rows = (n: number) => `a\n${'1\n'.repeat(n)}`;
    expect(readForeignTable(rows(MAX_FOREIGN_CSV_ROWS + 1))).toEqual({ problem: 'too-many-rows' });
    expect('table' in readForeignTable(rows(MAX_FOREIGN_CSV_ROWS))).toBe(true);
  });
});

describe('recognising Fuelly', () => {
  test('its documented columns map, case-insensitively, with units from the header', () => {
    const recognised = recogniseFuelly(['Fuelup_Date', 'Miles', 'Litres', 'Price', 'Partial_Fuelup', 'Missed_Fuelup']);
    expect(recognised).toEqual({
      source: 'fuelly',
      mapping: { date: 0, odometer: 1, volume: 2, pricePerUnit: 3, partial: 4, missed: 5 },
      units: { distance: 'miles', volume: 'liters' },
    });
  });

  test('an odometer column says nothing about its unit; gallons do', () => {
    expect(recogniseFuelly(['fuelup_date', 'odometer', 'gallons', 'price'])?.units).toEqual({ volume: 'gallons' });
    expect(recogniseFuelly(['fuelup_date', 'odometer', 'liters', 'price'])?.units).toEqual({ volume: 'liters' });
  });

  test('odometer is preferred over miles when both are present', () => {
    expect(recogniseFuelly(['fuelup_date', 'miles', 'odometer', 'gallons', 'price'])?.mapping.odometer).toBe(2);
  });

  test('a file without a required column is not Fuelly, and goes to the mapping step', () => {
    expect(recogniseFuelly(['date', 'odometer', 'gallons', 'price'])).toBeNull();
    expect(recogniseFuelly(['fuelup_date', 'gallons', 'price'])).toBeNull();
    expect(recogniseFuelly(['fuelup_date', 'odometer', 'price'])).toBeNull();
    expect(recogniseFuelly(['fuelup_date', 'odometer', 'gallons'])).toBeNull();
    // FuelTracker's own export is not Fuelly.
    expect(
      recogniseFuelly(['id', 'vehicle_id', 'date_iso', 'odometer_miles', 'gallons', 'price_per_gallon']),
    ).toBeNull();
  });
});

describe('a mapping chosen by hand', () => {
  test('names each missing required column', () => {
    expect(mappingProblems({})).toEqual(['missing-date', 'missing-odometer', 'missing-volume', 'missing-price']);
    expect(mappingProblems({ date: 0, odometer: 1, volume: 2, totalCost: 3 })).toEqual([]);
    expect(mappingProblems({ date: 0, odometer: 1, volume: 2, pricePerUnit: 3 })).toEqual([]);
  });

  test('one column cannot be two fields', () => {
    expect(mappingProblems({ date: 0, odometer: 1, volume: 1, pricePerUnit: 3 })).toEqual(['column-reused']);
  });

  test('a price per unit and a total are not both allowed', () => {
    expect(mappingProblems({ date: 0, odometer: 1, volume: 2, pricePerUnit: 3, totalCost: 4 })).toEqual(['two-prices']);
  });
});

describe('the date order', () => {
  test('ISO dates need no order', () => {
    expect(dateOrderFor(['2026-01-05', '2026-12-31'])).toBeNull();
  });

  test('a day past 12 settles it', () => {
    expect(dateOrderFor(['1/5/26', '1/19/26'])).toBe('mdy');
    expect(dateOrderFor(['5/1/26', '19/1/26'])).toBe('dmy');
  });

  test('when every row reads both ways, it asks; it never guesses', () => {
    expect(dateOrderFor(['1/5/26', '2/6/2026', '12/12/26'])).toBe('ask');
  });

  test('rows that disagree with each other ask too', () => {
    expect(dateOrderFor(['13/1/26', '1/13/26'])).toBe('ask');
  });
});

describe('converting rows', () => {
  test('a Fuelly export becomes drafts, with its partial and missed flags', () => {
    const { drafts, refused } = convertRows(table(FUELLY), fuellyOptions(FUELLY));
    expect(refused).toEqual([]);
    expect(drafts.map((d) => d.line)).toEqual([2, 3, 4]);
    expect(drafts.map((d) => [d.draft.isFullTank, d.draft.missedPreviousFillUp])).toEqual([
      [true, false],
      [false, false],
      [true, true],
    ]);
    expect(drafts[0]!.draft).toMatchObject({ odometer: 10000, gallons: 10.5, pricePerGallon: 3.299, notes: 'first' });
    expect(drafts[0]!.draft.date.getTime()).toBe(new Date(2026, 0, 5).getTime());
  });

  test('M/D/YY reads the same as ISO', () => {
    const text = FUELLY.replace('2026-01-05', '1/5/26')
      .replace('2026-01-19', '1/19/26')
      .replace('2026-02-02', '2/2/26');
    const { drafts } = convertRows(table(text), fuellyOptions(text, { dateOrder: 'mdy' }));
    const iso = convertRows(table(FUELLY), fuellyOptions(FUELLY)).drafts;
    expect(drafts.map((d) => d.draft.date.getTime())).toEqual(iso.map((d) => d.draft.date.getTime()));
  });

  test('the chosen order decides an ambiguous date', () => {
    const text = 'fuelup_date,odometer,gallons,price\n3/4/2026,100,10,3';
    const date = (dateOrder: 'mdy' | 'dmy') =>
      convertRows(table(text), fuellyOptions(text, { dateOrder })).drafts[0]!.draft.date.getTime();
    expect(date('mdy')).toBe(new Date(2026, 2, 4).getTime());
    expect(date('dmy')).toBe(new Date(2026, 3, 3).getTime());
  });

  test('a slash date with no order chosen is refused, not guessed', () => {
    const text = 'fuelup_date,odometer,gallons,price\n3/4/2026,100,10,3';
    expect(convertRows(table(text), fuellyOptions(text)).refused).toEqual([
      { line: 2, problem: 'unreadable-date', field: 'date' },
    ]);
  });

  test('a time after the date is kept', () => {
    const text = 'fuelup_date,odometer,gallons,price\n2026-03-04 17:45,100,10,3';
    expect(convertRows(table(text), fuellyOptions(text)).drafts[0]!.draft.date.getTime()).toBe(
      new Date(2026, 2, 4, 17, 45).getTime(),
    );
  });

  test('metric values are stored canonical, the same as a hand-typed fill-up', () => {
    const text = 'date,odo km,litres,per litre\n2026-03-04,16093.44,40,1.85';
    const mapping: ColumnMapping = { date: 0, odometer: 1, volume: 2, pricePerUnit: 3 };
    const { drafts } = convertRows(table(text), {
      mapping,
      volume: 'liters',
      distance: 'kilometers',
      dateOrder: null,
      vehicle: null,
      now: NOW,
    });
    // What the form builds from the same typed values.
    const typed = makeFuelEntryDraft({
      now: null,
      date: new Date(2026, 2, 4),
      odometer: distance.kilometers.toMiles(16093.44),
      gallons: volume.liters.toGallons(40),
      pricePerGallon: pricePerGallonFrom(1.85, 'liters'),
    });
    expect(drafts[0]!.draft).toEqual(typed);
    expect(drafts[0]!.draft.odometer).toBeCloseTo(10000, 6);
  });

  test('a total is turned into a price per unit, then canonical', () => {
    const text = 'date,odometer,volume,total\n2026-03-04,100,40,74';
    const { drafts } = convertRows(table(text), {
      mapping: { date: 0, odometer: 1, volume: 2, totalCost: 3 },
      volume: 'liters',
      distance: 'miles',
      dateOrder: null,
      vehicle: null,
      now: NOW,
    });
    expect(drafts[0]!.draft.pricePerGallon).toBeCloseTo(pricePerGallonFrom(1.85, 'liters'), 9);
  });

  test('only the chosen vehicle is imported; the others are counted, not refused', () => {
    const text =
      'car,date,odometer,gallons,price\nCivic,2026-01-01,100,10,3\nVan,2026-01-02,200,10,3\nCivic,2026-01-03,300,10,3';
    const options: ImportOptions = {
      mapping: { vehicle: 0, date: 1, odometer: 2, volume: 3, pricePerUnit: 4 },
      volume: 'gallons',
      distance: 'miles',
      dateOrder: null,
      vehicle: 'Civic',
      now: NOW,
    };
    expect(vehicleNames(table(text), 0)).toEqual(['Civic', 'Van']);
    const result = convertRows(table(text), options);
    expect(result.drafts.map((d) => d.line)).toEqual([2, 4]);
    expect(result.otherVehicles).toBe(1);
    expect(result.refused).toEqual([]);
  });

  describe('hostile rows are refused with their line and reason, never a crash', () => {
    const header = 'fuelup_date,odometer,gallons,price,partial_fuelup';
    const cases: [string, string, object][] = [
      ['NaN', '2026-01-05,NaN,10,3,0', { problem: 'not-a-number', field: 'odometer' }],
      ['infinity', '2026-01-05,100,Infinity,3,0', { problem: 'not-a-number', field: 'volume' }],
      ['∞', '2026-01-05,100,10,∞,0', { problem: 'not-a-number', field: 'pricePerUnit' }],
      ['an overflowing exponent', '2026-01-05,1e999,10,3,0', { problem: 'not-a-number', field: 'odometer' }],
      ['text', '2026-01-05,lots,10,3,0', { problem: 'not-a-number', field: 'odometer' }],
      ['a currency sign', '2026-01-05,100,10,$3,0', { problem: 'not-a-number', field: 'pricePerUnit' }],
      ['hex', '2026-01-05,0x10,10,3,0', { problem: 'not-a-number', field: 'odometer' }],
      ['empty', '2026-01-05,,10,3,0', { problem: 'not-a-number', field: 'odometer' }],
      ['negative', '2026-01-05,100,-10,3,0', { problem: 'not-positive', field: 'volume' }],
      ['zero', '2026-01-05,100,10,0,0', { problem: 'not-positive', field: 'pricePerUnit' }],
      ['a formula', '2026-01-05,=1+1,10,3,0', { problem: 'not-a-number', field: 'odometer' }],
      ['a formula date', '=TODAY(),100,10,3,0', { problem: 'unreadable-date', field: 'date' }],
      ['a date before 1990', '1989-12-31,100,10,3,0', { problem: 'date-out-of-range', field: 'date' }],
      ['a date in the future', '2026-12-14,100,10,3,0', { problem: 'date-out-of-range', field: 'date' }],
      ['an impossible date', '2026-02-30,100,10,3,0', { problem: 'unreadable-date', field: 'date' }],
      ['a month 13', '2026-13-01,100,10,3,0', { problem: 'unreadable-date', field: 'date' }],
      ['an unreadable flag', '2026-01-05,100,10,3,maybe', { problem: 'unreadable-flag', field: 'partial' }],
      ['a short row', '2026-01-05,100', { problem: 'not-a-number', field: 'volume' }],
    ];
    test.each(cases)('%s', (_name, row, refusal) => {
      const text = `${header}\n${row}`;
      expect(convertRows(table(text), fuellyOptions(text))).toEqual({
        drafts: [],
        refused: [{ line: 2, ...refusal }],
        otherVehicles: 0,
      });
    });

    test('a guarded number from a spreadsheet loses its apostrophe and reads', () => {
      const text = `${header}\n2026-01-05,100,10,'+3,0`;
      expect(convertRows(table(text), fuellyOptions(text)).drafts[0]!.draft.pricePerGallon).toBe(3);
    });

    test('a day ahead is a time zone, not the future', () => {
      const text = `${header}\n2026-12-13,100,10,3,0`;
      expect(convertRows(table(text), fuellyOptions(text)).refused).toEqual([]);
    });

    test('a bad row does not cost the good ones', () => {
      const text = `${header}\n2026-01-05,100,10,3,0\n2026-01-06,oops,10,3,0\n2026-01-07,300,10,3,0`;
      const result = convertRows(table(text), fuellyOptions(text));
      expect(result.drafts.map((d) => d.line)).toEqual([2, 4]);
      expect(result.refused).toEqual([{ line: 3, problem: 'not-a-number', field: 'odometer' }]);
    });
  });
});

describe('duplicates', () => {
  const existing = [{ date: new Date(2026, 0, 5, 9, 30).getTime(), odometer: 10000, gallons: 10.5 }];

  test('importing the same file twice adds nothing, and counts what it skipped', () => {
    const { drafts } = convertRows(table(FUELLY), fuellyOptions(FUELLY));
    const first = withoutDuplicates(drafts, []);
    expect(first.fresh).toHaveLength(3);
    expect(first.duplicates).toBe(0);
    const stored = first.fresh.map(({ draft }) => ({ ...draft, date: draft.date.getTime() }));
    expect(withoutDuplicates(drafts, stored)).toEqual({ fresh: [], duplicates: 3 });
  });

  test('same day, odometer within 1 and volume within 0.5% is a duplicate', () => {
    const at = (odometer: number, gallons: number, day = 5) =>
      withoutDuplicates(
        [
          {
            line: 2,
            draft: makeFuelEntryDraft({
              now: null,
              date: new Date(2026, 0, day),
              odometer,
              gallons,
              pricePerGallon: 3,
            })!,
          },
        ],
        existing,
      ).duplicates;
    expect(at(10001, 10.5)).toBe(1);
    expect(at(9999, 10.5 * 1.0049)).toBe(1);
    expect(at(10001.5, 10.5)).toBe(0);
    expect(at(10000, 10.5 * 1.006)).toBe(0);
    expect(at(10000, 10.5 * 0.994)).toBe(0);
    expect(at(10000, 10.5, 6)).toBe(0);
  });

  test('a row repeated within one file is imported once', () => {
    const text = `${FUELLY}\n2026-01-05,10000,10.5,3.299,0,0,first`;
    const { drafts } = convertRows(table(text), fuellyOptions(text));
    expect(withoutDuplicates(drafts, [])).toMatchObject({ duplicates: 1 });
  });
});

describe('telling a foreign CSV from our own (#180, part 2)', () => {
  test("FuelTracker's own CSV is left to parseCsv", () => {
    const own =
      'id,vehicle_id,date_iso,odometer_miles,gallons,price_per_gallon\nf1,v1,2025-01-15T00:00:00Z,10000,10,3.5\n';
    expect(classifyCsv(own)).toEqual({ own: true });
    // Matched by name, any case and order, after blank lines.
    expect(classifyCsv('\n\nPRICE_PER_GALLON,Gallons,odometer_miles,date_iso,vehicle_id,id\n')).toEqual({ own: true });
  });

  test('anything else is read as a foreign table', () => {
    const read = classifyCsv(FUELLY);
    expect('table' in read && read.table.rows).toHaveLength(3);
  });

  test('an own-looking header missing one required column is foreign, not own', () => {
    const read = classifyCsv('id,vehicle_id,date_iso,odometer_miles,gallons\nf1,v1,2025-01-15,1,1\n');
    expect('table' in read).toBe(true);
  });

  test("a foreign file meets the table's caps and refusals", () => {
    expect(classifyCsv('')).toEqual({ problem: 'empty' });
    expect(classifyCsv('date,odo\n')).toEqual({ problem: 'no-rows' });
    expect(classifyCsv(`date,odo\n${'2026-01-01,1\n'.repeat(MAX_FOREIGN_CSV_ROWS + 1)}`)).toEqual({
      problem: 'too-many-rows',
    });
  });

  test('the byte cap is never below what the character cap allows', () => {
    // A character is at most three bytes of UTF-8 (a pair of UTF-16 units,
    // four), so a file over this many bytes is over the character cap too.
    expect(MAX_FOREIGN_CSV_BYTES).toBe(3 * MAX_FOREIGN_CSV_CHARS);
  });
});
