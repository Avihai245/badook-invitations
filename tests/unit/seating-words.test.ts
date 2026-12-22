import { describe, expect, it, vi } from 'vitest';
import { NO_OVERRIDES, FEATURES, type FeatureInput } from '@/features/flags/features';
import { readWords, type SeatingDeps } from '@/features/seating/api';
import { DEFAULT_SETTINGS, LIMITS, type Plan, type UnitInfo } from '@/features/seating/model';
import { applyWords, rulePairs, tidyWords, wordsChange, wordsUnits } from '@/features/seating/words';

vi.mock('server-only', () => ({}));

// "Tell us in words who sits with whom" (src/features/seating/words.ts and readWords in api.ts): the
// guest list as the model sees it, its answer made safe, the approved part added to the plan, and the
// route's gates (the feature, the AI, the daily cap).

const ID = '11111111-1111-4111-8111-111111111111';
const OWNER = '22222222-2222-4222-8222-222222222222';
const u = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

const units: UnitInfo[] = [
  {
    id: u(1),
    guestId: null,
    name: 'משפחת כהן',
    status: 'confirmed',
    seats: 4,
    adults: 4,
    children: 0,
    people: ['רבקה כהן'],
    group: 'משפחה',
  },
  {
    id: u(2),
    guestId: null,
    name: 'יוסי מהצבא',
    status: 'confirmed',
    seats: 2,
    adults: 2,
    children: 0,
    people: [],
    group: 'צבא',
  },
  {
    id: u(3),
    guestId: null,
    name: 'דני מהצבא',
    status: 'pending',
    seats: 1,
    adults: 1,
    children: 0,
    people: [],
    group: 'צבא',
  },
  {
    id: u(4),
    guestId: null,
    name: 'דוד משה',
    status: 'confirmed',
    seats: 2,
    adults: 2,
    children: 0,
    people: [],
    group: null,
  },
  {
    id: u(5),
    guestId: null,
    name: 'דודה רחל',
    status: 'declined',
    seats: 0,
    adults: 0,
    children: 0,
    people: [],
    group: null,
  },
];

const emptyPlan = (): Plan => ({
  layout: {
    background: null,
    metersPerPixel: null,
    source: null,
    venuePlan: null,
    gridM: 0.5,
    landmarks: [],
    settings: DEFAULT_SETTINGS,
  },
  tables: [],
  assignments: {},
  rules: [],
  units: {},
});

describe('the guest list as the model sees it', () => {
  it('short references, names, groups and who is coming — never those who declined', () => {
    const { list, ids } = wordsUnits(emptyPlan(), units);
    expect(list.map((x) => x.ref)).toEqual(['u1', 'u2', 'u3', 'u4']);
    expect(list[0]).toEqual({ ref: 'u1', name: 'משפחת כהן', group: 'משפחה', seats: 4, people: ['רבקה כהן'] });
    expect(ids.get('u4')).toBe(u(4));
    expect([...ids.values()]).not.toContain(u(5));
  });

  it('the host’s own category wins over the guest list’s group', () => {
    const plan = emptyPlan();
    plan.units[u(4)] = { category: 'שכנים', prefs: { stage: 0, dance: 0, exit: 0 }, accessible: false };
    expect(wordsUnits(plan, units).list[3]!.group).toBe('שכנים');
  });
});

describe('the model’s answer made safe', () => {
  const { ids } = wordsUnits(emptyPlan(), units);

  it('references become ids; unknown ones, one-unit rules and duplicates are dropped', () => {
    const a = tidyWords(
      {
        rules: [
          { kind: 'together', units: ['u2', 'u3', 'u99'], hard: true },
          { kind: 'together', units: ['u3', 'u2'], hard: false },
          { kind: 'apart', units: ['u1', 'u4'], hard: true },
          { kind: 'apart', units: ['u1'], hard: true },
          { kind: 'sideways', units: ['u1', 'u2'], hard: true },
        ],
        zones: [
          { units: ['u1'], zone: 'stage', near: true },
          { units: ['u4'], zone: 'kitchen', near: true },
        ],
        accessible: ['u1', 'u1', 'nobody'],
        unclear: ['  השכנים מהבניין  ', 7],
      },
      ids,
    )!;
    expect(a.rules).toEqual([
      { kind: 'together', units: [u(2), u(3)], hard: true },
      { kind: 'apart', units: [u(1), u(4)], hard: true },
    ]);
    expect(a.zones).toEqual([{ units: [u(1)], zone: 'stage', near: true }]);
    expect(a.accessible).toEqual([u(1)]);
    expect(a.unclear).toEqual(['השכנים מהבניין']);
  });

  it('nothing usable is nothing', () => {
    expect(tidyWords(null, ids)).toBeNull();
    expect(tidyWords('text', ids)).toBeNull();
    expect(tidyWords({ rules: [{ kind: 'together', units: ['u1'] }] }, ids)).toBeNull();
  });

  it('"together" links each unit to the first; "apart" every pair', () => {
    expect(rulePairs({ kind: 'together', units: ['a', 'b', 'c'], hard: true })).toEqual([
      ['a', 'b'],
      ['a', 'c'],
    ]);
    expect(rulePairs({ kind: 'apart', units: ['a', 'b', 'c'], hard: true })).toEqual([
      ['a', 'b'],
      ['a', 'c'],
      ['b', 'c'],
    ]);
  });
});

describe('adding the approved rules to the plan', () => {
  it('adds rules (a pair’s latest words win), zone wishes and accessible tables', () => {
    const plan = emptyPlan();
    plan.rules = [{ id: 'old', kind: 'together', a: u(4), b: u(1), hard: false }];
    let n = 0;
    const next = applyWords(
      plan,
      {
        rules: [
          { kind: 'apart', units: [u(1), u(4)], hard: true },
          { kind: 'together', units: [u(2), u(3)], hard: false },
        ],
        zones: [
          { units: [u(1)], zone: 'stage', near: true },
          { units: [u(1)], zone: 'dance', near: false },
        ],
        accessible: [u(4)],
      },
      () => `r${++n}`,
    );
    expect(next.rules).toEqual([
      { id: 'r1', kind: 'apart', a: u(1), b: u(4), hard: true },
      { id: 'r2', kind: 'together', a: u(2), b: u(3), hard: false },
    ]);
    expect(next.units[u(1)]!.prefs).toEqual({ stage: 1, dance: -1, exit: 0 });
    expect(next.units[u(4)]!.accessible).toBe(true);
    // the plan it was given is untouched (undo keeps it)
    expect(plan.rules).toHaveLength(1);
    expect(plan.units).toEqual({});
  });
});

describe('what an approved answer really adds', () => {
  const answer = {
    rules: [
      { kind: 'together' as const, units: [u(2), u(3)], hard: true },
      { kind: 'apart' as const, units: [u(1), u(4)], hard: true },
    ],
    zones: [{ units: [u(1), u(2)], zone: 'stage' as const, near: true }],
    accessible: [u(4)],
  };
  let n = 0;
  const newId = () => `r${++n}`;

  it('the same answer again changes nothing: the same plan object, and it says so', () => {
    const first = wordsChange(emptyPlan(), answer, newId);
    expect(first).toMatchObject({ rules: 2, wishes: 2, sameRules: 0, sameWishes: 0, overRules: 0 });
    const again = wordsChange(first.plan, answer, newId);
    expect(again.plan).toBe(first.plan);
    expect(again).toMatchObject({ rules: 0, wishes: 0, sameRules: 2, sameWishes: 2 });
    expect(applyWords(first.plan, answer, newId)).toBe(first.plan);
  });

  it('counts only what is new: a rule made a must, a wish for one more family', () => {
    const { plan } = wordsChange(emptyPlan(), answer, newId);
    const next = wordsChange(
      plan,
      {
        rules: [
          { kind: 'together', units: [u(3), u(2)], hard: false },
          { kind: 'apart', units: [u(4), u(1)], hard: true },
        ],
        zones: [{ units: [u(1), u(3)], zone: 'stage', near: true }],
        accessible: [u(4)],
      },
      newId,
    );
    expect(next).toMatchObject({ rules: 1, sameRules: 1, wishes: 1, sameWishes: 1 });
    // the rule that is as it was keeps its id: it is the same rule
    expect(next.plan.rules).toHaveLength(2);
    expect(next.plan.rules[0]).toBe(plan.rules[1]);
  });

  it('a rule that has no room under the plan’s limit is left out whole, and counted', () => {
    const plan = emptyPlan();
    plan.rules = Array.from({ length: LIMITS.constraints - 1 }, (_, i) => ({
      id: `x${i}`,
      kind: 'apart' as const,
      a: `a${i}`,
      b: `b${i}`,
      hard: true,
    }));
    const next = wordsChange(
      plan,
      {
        rules: [
          // three pairs, room for one
          { kind: 'apart', units: [u(1), u(2), u(3)], hard: true },
          { kind: 'together', units: [u(1), u(4)], hard: true },
        ],
        zones: [],
        accessible: [],
      },
      newId,
    );
    expect(next).toMatchObject({ rules: 1, overRules: 1 });
    expect(next.plan.rules).toHaveLength(LIMITS.constraints);
  });
});

describe('POST …/seating/words', () => {
  const access = (plan: FeatureInput['plan'] = 'pro'): FeatureInput & { ownerId: string } => ({
    plan,
    admin: false,
    overrides: NO_OVERRIDES,
    available: new Set(FEATURES),
    ownerId: OWNER,
  });
  const rawState = {
    layout: {},
    tables: [],
    units: units.map((x) => ({ ...x })),
    assignments: [],
    constraints: [],
    venue: null,
  };
  const deps = (over: Partial<SeatingDeps> = {}): SeatingDeps => ({
    access: async () => access(),
    state: async () => rawState,
    save: async () => null,
    signedUpload: async () => ({ path: '', url: '', token: '' }),
    newId: () => 'x',
    ai: {
      readWords: vi.fn(async () => ({
        status: 'ok' as const,
        json: {
          rules: [{ kind: 'together', units: ['u2', 'u3'], hard: true }],
          zones: [],
          accessible: [],
          unclear: [],
        },
      })),
      arrange: vi.fn(async () => ({ status: 'refused' as const })),
    },
    ...over,
  });

  it('reads the words against the guest list and answers rules with unit ids', async () => {
    const d = deps();
    const res = await readWords(OWNER, ID, { text: 'החברים מהצבא ביחד' }, d);
    expect(res.status).toBe(200);
    expect(res.body.answer).toMatchObject({ rules: [{ kind: 'together', units: [u(2), u(3)], hard: true }] });
    const call = (d.ai!.readWords as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(call.text).toBe('החברים מהצבא ביחד');
    expect(call.units.map((x: { ref: string }) => x.ref)).toEqual(['u1', 'u2', 'u3', 'u4']);
  });

  it('only for the host, with the automatic seating, a model and room under the daily cap', async () => {
    expect((await readWords('someone-else', ID, { text: 'abc' }, deps())).status).toBe(404);
    const free = await readWords(
      OWNER,
      ID,
      { text: 'abc def' },
      deps({ access: async () => access('free') }),
    );
    expect(free.status).toBe(403);
    expect(free.body.feature).toBe('seating_auto');
    expect((await readWords(OWNER, ID, { text: 'x' }, deps())).status).toBe(400);
    expect((await readWords(OWNER, ID, { text: 'abc def' }, deps({ ai: null }))).body.code).toBe(
      'ai_unavailable',
    );
    const capped = await readWords(
      OWNER,
      ID,
      { text: 'abc def' },
      deps({
        rateHit: async () => false,
        rateKey: (s, v) => `${s}:${v}`,
        aiLimits: { perAccount: 1, site: 1 },
      }),
    );
    expect(capped.status).toBe(429);
  });

  it('the account’s daily count is asked first — an account past it never touches the site’s', async () => {
    const limits = (allow: (key: string) => boolean) => {
      const hits: [string, number][] = [];
      const d = deps({
        rateHit: async (key, limit) => {
          hits.push([key, limit]);
          return allow(key);
        },
        rateKey: (s, v) => `${s}:${v}`,
        aiLimits: { perAccount: 10, site: 2000 },
        // "change it in words" counts on its own: not this tool's number
        arrangeLimit: 30,
      });
      return { d, hits };
    };
    const open = limits(() => true);
    expect((await readWords(OWNER, ID, { text: 'abc def' }, open.d)).status).toBe(200);
    expect(open.hits).toEqual([
      [`account:${OWNER}`, 10],
      ['site:all', 2000],
    ]);

    const over = limits((key) => !key.startsWith('account:'));
    const res = await readWords(OWNER, ID, { text: 'abc def' }, over.d);
    expect([res.status, res.body.code]).toEqual([429, 'rate_limited']);
    expect(over.hits).toEqual([[`account:${OWNER}`, 10]]);
    expect(over.d.ai!.readWords).not.toHaveBeenCalled();

    const siteFull = limits((key) => key.startsWith('account:'));
    expect((await readWords(OWNER, ID, { text: 'abc def' }, siteFull.d)).status).toBe(429);
    expect(siteFull.hits).toHaveLength(2);
  });

  it('a refusal, a failure and an answer with nothing in it, each its own code', async () => {
    const withAi = (r: Awaited<ReturnType<NonNullable<SeatingDeps['ai']>['readWords']>>) =>
      deps({ ai: { readWords: async () => r, arrange: async () => r } });
    expect((await readWords(OWNER, ID, { text: 'abc def' }, withAi({ status: 'refused' }))).body.code).toBe(
      'refused',
    );
    expect(
      (await readWords(OWNER, ID, { text: 'abc def' }, withAi({ status: 'error', error: 'x' }))).status,
    ).toBe(502);
    expect(
      (await readWords(OWNER, ID, { text: 'abc def' }, withAi({ status: 'ok', json: { rules: [] } }))).body
        .code,
    ).toBe('not_understood');
  });
});
