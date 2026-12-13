import { describe, expect, test } from 'vitest';
import { MAX_RECEIPT_BYTES } from './fuelEntryDraft';
import { SERVICE_KINDS, makeServiceDraft, serviceKindFromRaw } from './serviceDraft';
import { TEXT_LIMITS } from './textLimits';

const valid = () => ({
  date: new Date('2026-07-19T12:00:00Z'),
  now: new Date('2026-07-19T12:00:00Z') as Date | null,
  kind: 'oil',
  odometer: 42150,
  cost: 89.5,
});

describe('the service write gate (#6)', () => {
  test('a complete valid input produces a draft that preserves its values', () => {
    const d = makeServiceDraft(valid())!;
    expect(d).not.toBeNull();
    expect(d.kind).toBe('oil');
    expect(d.odometer).toBe(42150);
    expect(d.cost).toBe(89.5);
    expect(d.date).toEqual(new Date('2026-07-19T12:00:00Z'));
  });

  test('defaults: no odometer, no text, no receipt', () => {
    const d = makeServiceDraft({ date: new Date(2026, 0, 1), now: null, kind: 'registration', cost: 120 })!;
    expect(d.odometer).toBeNull();
    expect(d.title).toBe('');
    expect(d.shop).toBe('');
    expect(d.notes).toBe('');
    expect(d.receiptImageData).toBeNull();
  });

  test('a cost of zero is allowed: warranty work', () => {
    expect(makeServiceDraft({ ...valid(), cost: 0 })?.cost).toBe(0);
  });

  test('a negative zero cost is stored as zero', () => {
    expect(Object.is(makeServiceDraft({ ...valid(), cost: -0 })?.cost, 0)).toBe(true);
  });

  test('rejects a missing, negative or non-finite cost', () => {
    for (const bad of [null, undefined, -0.01, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(makeServiceDraft({ ...valid(), cost: bad }), String(bad)).toBeNull();
    }
  });

  test('an absent odometer is allowed: a registration renewal has none', () => {
    expect(makeServiceDraft({ ...valid(), odometer: null })?.odometer).toBeNull();
    expect(makeServiceDraft({ ...valid(), odometer: undefined })?.odometer).toBeNull();
  });

  test('rejects a zero, negative or non-finite odometer', () => {
    for (const bad of [0, -1, -0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(makeServiceDraft({ ...valid(), odometer: bad }), String(bad)).toBeNull();
    }
  });

  test('rejects an invalid date', () => {
    expect(makeServiceDraft({ ...valid(), date: new Date(Number.NaN) })).toBeNull();
  });

  test('rejects a kind that is not one of the stored identifiers', () => {
    for (const bad of ['', 'Oil', 'OIL', 'tires', 'toString', '__proto__', 'constructor']) {
      expect(makeServiceDraft({ ...valid(), kind: bad }), bad).toBeNull();
    }
  });

  test('accepts every stored kind', () => {
    for (const kind of SERVICE_KINDS) {
      const title = kind === 'repair' || kind === 'other' ? 'Alternator' : '';
      expect(makeServiceDraft({ ...valid(), kind, title })?.kind).toBe(kind);
    }
  });

  test.each(['repair', 'other'] as const)('%s needs a title', (kind) => {
    expect(makeServiceDraft({ ...valid(), kind })).toBeNull();
    expect(makeServiceDraft({ ...valid(), kind, title: '' })).toBeNull();
    expect(makeServiceDraft({ ...valid(), kind, title: '   \n\t' })).toBeNull();
    expect(makeServiceDraft({ ...valid(), kind, title: 'Alternator' })?.title).toBe('Alternator');
  });

  test('a title is optional for the named kinds', () => {
    expect(makeServiceDraft({ ...valid(), kind: 'oil', title: '' })).not.toBeNull();
    expect(makeServiceDraft({ ...valid(), kind: 'oil', title: '5W-30' })?.title).toBe('5W-30');
  });
});

describe('the stored kinds', () => {
  test('are the eight identifiers the record stores, in picker order', () => {
    expect(SERVICE_KINDS).toEqual([
      'oil',
      'tyres',
      'brakes',
      'battery',
      'inspection',
      'registration',
      'repair',
      'other',
    ]);
  });

  test('a raw value round-trips, and anything else is null rather than a guess', () => {
    for (const kind of SERVICE_KINDS) expect(serviceKindFromRaw(kind)).toBe(kind);
    for (const bad of ['', 'Oil', 'hasOwnProperty', 'valueOf', 42, null, undefined, {}]) {
      expect(serviceKindFromRaw(bad)).toBeNull();
    }
  });
});

describe('text is bounded at the gate (#50)', () => {
  test('title, shop and notes one past their limit are shortened, and the record still saves', () => {
    const d = makeServiceDraft({
      ...valid(),
      kind: 'repair',
      title: 't'.repeat(TEXT_LIMITS.name + 1),
      shop: 's'.repeat(TEXT_LIMITS.station + 1),
      notes: 'n'.repeat(TEXT_LIMITS.notes + 1),
    })!;
    expect(d.title).toHaveLength(TEXT_LIMITS.name);
    expect(d.shop).toHaveLength(TEXT_LIMITS.station);
    expect(d.notes).toHaveLength(TEXT_LIMITS.notes);
  });

  test('text within the limit is kept exactly', () => {
    const d = makeServiceDraft({ ...valid(), shop: 'Kwik Fit', notes: 'n'.repeat(TEXT_LIMITS.notes) })!;
    expect(d.shop).toBe('Kwik Fit');
    expect(d.notes).toHaveLength(TEXT_LIMITS.notes);
  });
});

describe('the receipt ceiling drops the photo, never the record (#8)', () => {
  test('a blob at the ceiling is kept', () => {
    const receipt = new Uint8Array(MAX_RECEIPT_BYTES);
    expect(makeServiceDraft({ ...valid(), receiptImageData: receipt })?.receiptImageData).toBe(receipt);
  });

  test('one byte over drops the photo but keeps the record', () => {
    const d = makeServiceDraft({ ...valid(), receiptImageData: new Uint8Array(MAX_RECEIPT_BYTES + 1) });
    expect(d).not.toBeNull();
    expect(d!.receiptImageData).toBeNull();
    expect(d!.cost).toBe(89.5);
  });
});

describe('the date is bounded at the gate (#193)', () => {
  const NOW = new Date(2026, 11, 13, 12, 0, 0);
  const DAY = 24 * 60 * 60 * 1000;
  const at = (date: Date) => makeServiceDraft({ ...valid(), date, now: NOW });

  test('exactly one day ahead is accepted', () => {
    expect(at(new Date(NOW.getTime() + DAY))).not.toBeNull();
  });

  test('one day and one second ahead is refused', () => {
    expect(at(new Date(NOW.getTime() + DAY + 1000))).toBeNull();
  });

  test('a service typed as 2062 for 2026 is refused', () => {
    expect(at(new Date(2062, 11, 13))).toBeNull();
  });

  test('31 December 1989 is refused, 1 January 1990 accepted', () => {
    expect(at(new Date(1989, 11, 31))).toBeNull();
    expect(at(new Date(1990, 0, 1))).not.toBeNull();
  });

  test('a stored record is not refused for its date, but an invalid date still is', () => {
    expect(makeServiceDraft({ ...valid(), date: new Date(2062, 0, 1), now: null })).not.toBeNull();
    expect(makeServiceDraft({ ...valid(), date: new Date(Number.NaN), now: null })).toBeNull();
  });
});
