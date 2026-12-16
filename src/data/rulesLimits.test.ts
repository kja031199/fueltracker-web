import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { TEXT_LIMITS } from '../domain/textLimits';
import { SERVICE_KINDS } from '../domain/serviceDraft';
import { MAX_ID_LENGTH } from './recordId';
import { MAX_EMAIL_LENGTH } from './sharing';
import {
  SCHEMA_VERSION,
  type FillUpRecord,
  type PendingFillUpRecord,
  type ServiceRecord,
  type VehicleRecord,
} from './records';
import type { Invite, Member, Membership } from './sharing';
import type { ErasureMarker } from './erasure';

/**
 * The client's text limits and the rules' must be the same numbers (#50).
 *
 * They drifted once already, in the worst direction: the rules bounded text and
 * the client did not, so the account refused what the app had happily saved.
 * This reads the limits out of `firestore.rules` itself — the way
 * `rules.emulator.test.ts` reads the allowlist — so changing one side alone
 * fails here, without needing the emulator.
 */
const RULES = readFileSync('firestore.rules', 'utf8');
const LABELS = [...RULES.matchAll(/label\(request\.resource\.data\.(\w+),\s*(\d+)\)/g)].map((match) => ({
  field: match[1]!,
  max: Number(match[2]),
}));

describe('the rules and the client agree on text limits', () => {
  test('a service’s title and shop have limits of their own (#6)', () => {
    expect(LABELS.map((label) => label.field)).toEqual(expect.arrayContaining(['title', 'shop']));
    expect(TEXT_LIMITS).toHaveProperty('title');
    expect(TEXT_LIMITS).toHaveProperty('shop');
  });

  test('there are limits to compare, so a passing suite means something', () => {
    // Nine today: three vehicle fields, three shared by fill-ups and
    // submissions, the submitter's name, and vehicleId twice.
    expect(LABELS.length).toBeGreaterThanOrEqual(9);
  });

  test.each(LABELS)('rules bound $field at $max, and so does the client', ({ field, max }) => {
    if (field === 'vehicleId') {
      // A vehicle id is an id: the id rule bounds it, not the text table.
      expect(max).toBe(MAX_ID_LENGTH);
      return;
    }
    expect(TEXT_LIMITS).toHaveProperty(field);
    expect(TEXT_LIMITS[field as keyof typeof TEXT_LIMITS]).toBe(max);
  });

  test.each(Object.keys(TEXT_LIMITS))('the client limit for %s is one the rules enforce', (field) => {
    // The other direction: a client limit the rules have never heard of is a
    // number nobody is checking against.
    expect(LABELS.map((label) => label.field)).toContain(field);
  });
});

describe('the rules and the client agree on how far ahead a stamp may be (#79)', () => {
  // The client adopts another device's stamp up to MAX_ADOPTED_SKEW_MS ahead
  // of its own clock, so the rules must accept at least that, plus slack for a
  // device whose own clock is a little fast — and not much more, or a stamp
  // far enough ahead to lock a fill-up gets through.
  const bound = /function maxAheadMs\(\)\s*\{\s*return\s+(\d+);\s*\}/.exec(RULES)?.[1];

  test('the rules name the bound in one function, as a plain number', () => {
    expect(bound).toBeDefined();
  });

  test('it is the client constant', async () => {
    const { MAX_ACCEPTED_AHEAD_MS } = await import('./syncClock');
    expect(Number(bound)).toBe(MAX_ACCEPTED_AHEAD_MS);
  });

  test('it is above what an honest device adopts, so none is ever refused for it', async () => {
    const { MAX_ACCEPTED_AHEAD_MS, MAX_ADOPTED_SKEW_MS } = await import('./syncClock');
    expect(MAX_ACCEPTED_AHEAD_MS).toBeGreaterThan(MAX_ADOPTED_SKEW_MS);
    expect(MAX_ACCEPTED_AHEAD_MS - MAX_ADOPTED_SKEW_MS).toBeLessThanOrEqual(7 * 24 * 60 * 60 * 1000);
  });

  // #188: a member stamping at the 31-day bound sat beyond the 30 days the
  // owner's client adopts, so the owner could never outbid them.
  const memberBound = /function memberAheadMs\(\)\s*\{\s*return\s+(\d+);\s*\}/.exec(RULES)?.[1];

  test('a member’s bound is the client constant, inside what the owner adopts (#188)', async () => {
    const { MAX_MEMBER_AHEAD_MS, MAX_ADOPTED_SKEW_MS } = await import('./syncClock');
    expect(memberBound).toBeDefined();
    expect(Number(memberBound)).toBe(MAX_MEMBER_AHEAD_MS);
    expect(MAX_MEMBER_AHEAD_MS).toBeLessThan(MAX_ADOPTED_SKEW_MS);
  });

  test('every member write to a fill-up or service checks it (#188)', () => {
    for (const name of ['memberCreate', 'memberUpdate']) expect(functionBody(name)).toMatch(/memberStamp\(\)/);
    expect(functionBody('memberStamp')).toMatch(
      /updatedAt\s*<=\s*request\.time\.toMillis\(\)\s*\+\s*memberAheadMs\(\)/,
    );
  });

  // #191: the member clauses were written out twice, once per collection, so
  // a fix to one copy could miss the other. Now each is one function, and
  // both collections call it.
  test('a member’s writes are defined once, and both collections use them (#191)', () => {
    const memberClauses = [...RULES.matchAll(/allow (?:create|update): if .*member.*$/gm)].map((m) => m[0].trim());
    expect(memberClauses).toEqual([
      'allow create: if memberCreate()',
      'allow update: if memberUpdate()',
      'allow create: if memberCreate()',
      'allow update: if memberUpdate()',
    ]);
    expect(RULES.match(/!owner\(\)/g)).toHaveLength(2);
    expect(RULES.match(/memberOf\(uid, request\.resource\.data\.vehicleId\)/g)).toHaveLength(2);
    for (const name of ['memberCreate', 'memberUpdate']) expect(functionBody(name)).toMatch(/!owner\(\)/);
  });

  test('the stamp is checked in the one place every row passes through', () => {
    expect(RULES).toMatch(/updatedAt\s*<=\s*request\.time\.toMillis\(\)\s*\+\s*maxAheadMs\(\)/);
    expect(RULES).toMatch(
      /resource\s*==\s*null\s*\|\|\s*request\.resource\.data\.updatedAt\s*>=\s*resource\.data\.updatedAt/,
    );
  });
});

/**
 * The rules' function definitions, by name, with their bodies — read the way
 * the rest of this file reads the rules: as text, so it needs no emulator.
 */
function functionBody(name: string): string | undefined {
  const start = RULES.search(new RegExp(`function ${name}\\(`));
  if (start === -1) return undefined;
  let depth = 0;
  for (let i = RULES.indexOf('{', start); i < RULES.length; i += 1) {
    if (RULES[i] === '{') depth += 1;
    if (RULES[i] === '}') depth -= 1;
    if (depth === 0) return RULES.slice(start, i + 1);
  }
  return undefined;
}

/** Comments out, so prose that mentions `.size()` or `hasOnly` is not code. */
const CODE = RULES.split('\n')
  .map((line) => line.replace(/\/\/.*$/, ''))
  .join('\n');

describe('every size bound is one the tests can read (#92)', () => {
  // Bounds written inline — `x.size() <= 200` — were invisible to the parity
  // checks above: the invitation's fields, a row's id, the receipt.
  const HELPERS = ['label', 'sized', 'receipt'];

  test('no `.size()` outside the functions that name a bound', () => {
    let rest = CODE;
    for (const name of HELPERS) {
      const body = functionBody(name);
      expect(body, name).toBeDefined();
      rest = rest.replace(body!, '');
    }
    expect(rest).not.toMatch(/\.size\(\)/);
  });

  const SIZED = [...CODE.matchAll(/sized\(request\.resource\.data\.(\w+),\s*(\d+),\s*(\d+)\)/g)].map((match) => ({
    field: match[1]!,
    min: Number(match[2]),
    max: Number(match[3]),
  }));
  const EXPECTED: Record<string, readonly [number, number]> = {
    // An id is a document name: never empty, never longer than the client allows.
    id: [1, MAX_ID_LENGTH],
    vehicleId: [1, MAX_ID_LENGTH],
    // `normalizeEmail` takes three characters at least (a@b) and at most 320.
    email: [3, MAX_EMAIL_LENGTH],
  };

  test('there are sized fields to check: the id, the car id and the address', () => {
    expect(new Set(SIZED.map((entry) => entry.field))).toEqual(new Set(Object.keys(EXPECTED)));
  });

  test.each(SIZED)('rules size $field from $min to $max, as the client does', ({ field, min, max }) => {
    expect([min, max]).toEqual(EXPECTED[field]);
  });
});

/**
 * A key list from the rules, resolved: `[...]`, `name()`, and `.concat(...)`
 * of those — all the rules here use to build one.
 */
function keysOf(name: string): string[] {
  const body = functionBody(name);
  if (body === undefined) throw new Error(`firestore.rules has no ${name}()`);
  const expression = /return\s+([\s\S]*?);\s*\}\s*$/.exec(body.replace(/\/\/.*$/gm, ''))?.[1];
  if (expression === undefined) throw new Error(`${name}() does not return a list`);
  return (
    expression
      .split(/\.concat\(/)
      // Every part after the first closes its `.concat(`.
      .map((part, index) => (index === 0 ? part : part.replace(/\)\s*$/, '')).trim())
      .flatMap((part) => {
        const call = /^(\w+)\(\)$/.exec(part);
        if (call !== null) return keysOf(call[1]!);
        return [...part.matchAll(/'([^']+)'/g)].map((match) => match[1]!);
      })
  );
}

describe('each document’s keys are listed once, and are what the client writes (#92)', () => {
  test('`hasOnly` and `hasAll` appear once each, in the one helper that uses a key list', () => {
    expect(CODE.match(/hasOnly\(/g)).toHaveLength(1);
    expect(CODE.match(/hasAll\(/g)).toHaveLength(1);
  });

  const SYNC = { id: 'x', updatedAt: 1, deletedAt: null, schemaVersion: SCHEMA_VERSION };
  const vehicle: Required<VehicleRecord> = {
    ...SYNC,
    name: '',
    make: '',
    model: '',
    year: 2020,
    createdAt: 1,
    serviceIntervals: {},
  };
  const fillUp: Required<FillUpRecord> = {
    ...SYNC,
    vehicleId: 'v',
    date: 1,
    odometer: 1,
    gallons: 1,
    pricePerGallon: 1,
    isFullTank: true,
    missedPreviousFillUp: false,
    fuelGrade: 'Regular',
    station: '',
    notes: '',
    latitude: null,
    longitude: null,
    receiptImageData: null,
    enteredBy: null,
  };
  const pending: Required<PendingFillUpRecord> = {
    ...SYNC,
    vehicleId: 'v',
    submittedAt: 1,
    submitterName: '',
    date: 1,
    odometer: 1,
    gallons: 1,
    pricePerGallon: 1,
    isFullTank: true,
    fuelGrade: 'Regular',
    station: '',
    notes: '',
    latitude: null,
    longitude: null,
    receiptImageData: null,
  };
  const service: Required<ServiceRecord> = {
    ...SYNC,
    vehicleId: 'v',
    date: 1,
    kind: 'oil',
    odometer: null,
    title: '',
    cost: 0,
    shop: '',
    notes: '',
    receiptImageData: null,
    enteredBy: null,
  };
  const invite: Required<Invite> = {
    ownerUid: '',
    vehicleId: '',
    email: '',
    ownerName: '',
    vehicleName: '',
    createdAt: 1,
  };
  const member: Required<Member> = { uid: '', name: '', email: '', joinedAt: 1 };
  const membership: Required<Membership> = { ownerUid: '', vehicleId: '', ownerName: '', vehicleName: '' };
  // The erasure marker (#185): written as the server's time, read as milliseconds.
  const marker: Required<ErasureMarker> = { erasedAt: 1 };

  // Every synced row also carries the server's stamp, which the client adds
  // as it writes (`syncedAt`, #52).
  test.each([
    ['vehicleKeys', [...Object.keys(vehicle), 'syncedAt']],
    ['fillUpKeys', [...Object.keys(fillUp), 'syncedAt']],
    ['pendingKeys', [...Object.keys(pending), 'syncedAt']],
    ['serviceKeys', [...Object.keys(service), 'syncedAt']],
    ['inviteKeys', Object.keys(invite)],
    ['memberKeys', Object.keys(member)],
    ['membershipKeys', Object.keys(membership)],
    ['erasureKeys', Object.keys(marker)],
  ])('%s() is every field the client writes', (name, written) => {
    const listed = keysOf(name);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual([...written].sort());
  });

  test('the service kinds the rules accept are the client’s (#6)', () => {
    expect(keysOf('serviceKinds')).toEqual([...SERVICE_KINDS]);
    expect(CODE).toMatch(/request\.resource\.data\.kind in serviceKinds\(\)/);
  });

  test('the only optional fields are ones older builds do not write: a fill-up’s `enteredBy` (#66) and a car’s `serviceIntervals` (#6)', () => {
    expect(keysOf('optionalFillUpKeys')).toEqual(['enteredBy']);
    expect(keysOf('fillUpKeys')).toContain('enteredBy');
    expect(keysOf('optionalVehicleKeys')).toEqual(['serviceIntervals']);
    expect(keysOf('vehicleKeys')).toContain('serviceIntervals');
    const optional = [...CODE.matchAll(/shape\(\w+\(\), (\w+\(\)|\[\])\)/g)].map((m) => m[1]);
    expect(optional.filter((list) => list !== '[]').sort()).toEqual(['optionalFillUpKeys()', 'optionalVehicleKeys()']);
  });

  test('a car’s intervals are checked for every service kind, and only those (#6)', () => {
    const body = functionBody('serviceIntervals');
    if (body === undefined) throw new Error('firestore.rules has no serviceIntervals()');
    const checked = [...body.matchAll(/interval\(m\.get\('(\w+)', null\)\)/g)].map((m) => m[1]);
    expect(checked).toEqual([...SERVICE_KINDS]);
    expect(body).toMatch(/m\.keys\(\)\.removeAll\(serviceKinds\(\)\) == \[\]/);
  });
});

/**
 * The rules hold a live row to the gates' signs (#190), and the two must say
 * the same thing: the rules refusing what a gate accepts fails a push, and
 * the rules accepting what a gate refuses is the gap the issue closed. Read
 * from the rules' text, held to the real gates.
 */
describe('the rules and the gates agree on signs (#190)', () => {
  const PROBE = new Date(1_700_000_000_000);
  /** The fields each body checks with each sign helper, in order. */
  const checked = (body: string | undefined, helper: string, on = 'request\\.resource\\.data') =>
    [...(body ?? '').matchAll(new RegExp(`\\b${helper}\\(${on}\\.(\\w+)\\)`, 'g'))].map((m) => m[1]);

  test('the helpers are the gates’ comparisons, on a finite number', () => {
    // `positive` and `atLeastZero` are the bare sign, on fields `number`
    // already holds finite; `optionalPositive` is `finite` with the sign
    // folded in (a call to it costs too many expressions).
    expect(functionBody('positive')).toMatch(/return field > 0;/);
    expect(functionBody('atLeastZero')).toMatch(/return field >= 0;/);
    const bound = /field <= (\d+)/.exec(functionBody('finite') ?? '')?.[1];
    expect(bound).toBe(String(Number.MAX_SAFE_INTEGER));
    expect(functionBody('optionalPositive')).toContain(
      `return field == null || (field is number && field > 0 && field <= ${bound});`,
    );
    // So every field given the bare sign is also given `number`.
    for (const [name, helper] of [
      ['liveMeasurements', 'positive'],
      ['liveService', 'atLeastZero'],
    ] as const) {
      for (const field of checked(functionBody(name), helper)) {
        expect(CODE, `${field} is checked by number()`).toContain(`number(request.resource.data.${field})`);
      }
    }
  });

  test('a live fill-up or submission: every reading the fill-up gate needs positive', async () => {
    const { makeFuelEntryDraft } = await import('../domain/fuelEntryDraft');
    const fields = ['odometer', 'gallons', 'pricePerGallon'] as const;
    expect(checked(functionBody('liveMeasurements'), 'positive')).toEqual([...fields]);
    const valid = { now: null, date: PROBE, odometer: 10_000, gallons: 10, pricePerGallon: 3.5 };
    expect(makeFuelEntryDraft(valid)).not.toBeNull();
    for (const field of fields) {
      expect(makeFuelEntryDraft({ ...valid, [field]: 0 }), `${field} = 0`).toBeNull();
      expect(makeFuelEntryDraft({ ...valid, [field]: 0.001 }), `${field} = 0.001`).not.toBeNull();
    }
  });

  test('a live service: a cost of zero or more, a reading positive when there is one', async () => {
    const { makeServiceDraft } = await import('../domain/serviceDraft');
    const body = functionBody('liveService');
    expect(checked(body, 'atLeastZero')).toEqual(['cost']);
    expect(checked(body, 'optionalPositive')).toEqual(['odometer']);
    const valid = { now: null, date: PROBE, kind: 'oil', odometer: 12_000, cost: 40 };
    expect(makeServiceDraft({ ...valid, cost: 0 })).not.toBeNull();
    expect(makeServiceDraft({ ...valid, cost: -0.01 })).toBeNull();
    expect(makeServiceDraft({ ...valid, odometer: null })).not.toBeNull();
    expect(makeServiceDraft({ ...valid, odometer: 0 })).toBeNull();
  });

  test('an interval: each measure positive when there is one', async () => {
    const { makeServiceInterval } = await import('../domain/serviceDue');
    expect(checked(functionBody('interval'), 'optionalPositive', 'i')).toEqual(['miles', 'months']);
    expect(makeServiceInterval({ miles: 0, months: 6 })).toBeNull();
    expect(makeServiceInterval({ miles: 5_000, months: 0 })).toBeNull();
    expect(makeServiceInterval({ miles: 5_000, months: null })).not.toBeNull();
  });

  test('the signs apply to live rows only: a tombstone carries zeros', async () => {
    // tombstone.ts empties a deleted row to zeros; a sign check on it would
    // refuse every deletion.
    const { tombstoneFillUp } = await import('./tombstone');
    expect(tombstoneFillUp({ odometer: 1 } as FillUpRecord, 1).odometer).toBe(0);
    const live = /request\.resource\.data\.deletedAt\s*!=\s*null\s*\|\|\s*(\w+)\(\)/g;
    expect([...CODE.matchAll(live)].map((m) => m[1]).sort()).toEqual(['liveMeasurements', 'liveService']);
  });
});

describe('no document is read twice to answer one question (#92)', () => {
  test('nothing is checked with `exists()` and then read with `get()`', () => {
    // The argument of each `call(...)`, brackets balanced: a path has `$(...)` inside it.
    const paths = (call: string): string[] =>
      [...CODE.matchAll(new RegExp(`\\b${call}\\(`, 'g'))].map((match) => {
        let depth = 1;
        let i = match.index! + match[0].length;
        const start = i;
        for (; depth > 0; i += 1) {
          if (CODE[i] === '(') depth += 1;
          if (CODE[i] === ')') depth -= 1;
        }
        return CODE.slice(start, i - 1).replace(/\s+/g, '');
      });
    const read = new Set(paths('get'));
    expect(read.size).toBeGreaterThan(0);
    for (const path of paths('exists')) expect(read.has(path), path).toBe(false);
  });
});
