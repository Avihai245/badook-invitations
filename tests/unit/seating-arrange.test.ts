import { describe, expect, it, vi } from 'vitest';
import { NO_OVERRIDES, FEATURES, type FeatureInput } from '@/features/flags/features';
import { arrangeWords, type SeatingDeps } from '@/features/seating/api';
import {
  ARRANGE_PROMPT,
  ARRANGE_SCHEMA,
  MAX_NEW_TABLES,
  applyArrange,
  arrangeContext,
  tidyArrange,
  type ArrangeAnswer,
} from '@/features/seating/arrange';
import { DEFAULT_SETTINGS, LIMITS, type Plan, type UnitInfo } from '@/features/seating/model';
import { addTable, assign, occupancy, unitsAt, unitsById } from '@/features/seating/plan';

vi.mock('server-only', () => ({}));

// "Change the plan in words" (src/features/seating/arrange.ts and arrangeWords in api.ts): the plan as
// the model sees it, its answer made safe, what it does to the plan — every change checked the way the
// screen's own tools check it — and the route's gates.

const ID = '11111111-1111-4111-8111-111111111111';
const OWNER = '22222222-2222-4222-8222-222222222222';
const u = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

const unit = (n: number, name: string, seats: number, group: string | null, status = 'confirmed'): UnitInfo =>
  ({
    id: u(n),
    guestId: null,
    name,
    status,
    seats,
    adults: seats,
    children: 0,
    people: [],
    group,
  }) as UnitInfo;

const units: UnitInfo[] = [
  unit(1, 'משפחת כהן', 4, 'משפחה'),
  unit(2, 'יוסי מהצבא', 2, 'צבא'),
  unit(3, 'דני מהצבא', 1, 'צבא', 'pending'),
  unit(4, 'דוד משה', 2, null),
  unit(5, 'דודה רחל', 0, null, 'declined'),
];
const byId = unitsById(units);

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

/** two round tables (1: 4 seats with the Cohens, 2: 10 seats, empty) */
const twoTables = (): Plan => {
  let plan = addTable(emptyPlan(), 'round', null, 4).plan;
  plan = addTable(plan, 'round', null, 10).plan;
  return assign(plan, byId, u(1), plan.tables[0]!.id).plan;
};

const nothing: ArrangeAnswer = {
  addTables: [],
  editTables: [],
  clearTables: [],
  unseat: [],
  seat: [],
  removeTables: [],
  rules: [],
  zones: [],
  accessible: [],
  auto: false,
  unclear: [],
  reply: '',
};
let n = 0;
const newId = () => `id-${++n}`;

describe('the plan as the model sees it', () => {
  it('tables by number with how full they are, the next free numbers, and where each unit sits', () => {
    const { context, ids } = arrangeContext(twoTables(), units);
    expect(context.tables).toEqual([
      { number: 1, name: null, shape: 'round', seats: 4, taken: 4, accessible: false },
      { number: 2, name: null, shape: 'round', seats: 10, taken: 0, accessible: false },
    ]);
    expect(context.nextNumbers.slice(0, 3)).toEqual([3, 4, 5]);
    expect(context.nextNumbers).toHaveLength(MAX_NEW_TABLES);
    expect(context.units.map((x) => [x.ref, x.table])).toEqual([
      ['u1', 1],
      ['u2', null],
      ['u3', null],
      ['u4', null],
    ]);
    // who declined is not in the list at all
    expect([...ids.values()]).not.toContain(u(5));
  });

  it('the prompt is told apart from the other seating prompt, and the schema lists every change', () => {
    expect(ARRANGE_PROMPT.startsWith('You arrange the tables')).toBe(true);
    expect(ARRANGE_SCHEMA.required).toContain('add_tables');
    expect(ARRANGE_SCHEMA.required).toHaveLength(Object.keys(ARRANGE_SCHEMA.properties).length);
  });
});

describe('the model’s answer made safe', () => {
  const { ids } = arrangeContext(twoTables(), units);

  it('references become ids, sizes stay within the limits, unknown things are dropped', () => {
    const answer = tidyArrange(
      {
        add_tables: [
          { count: 3, shape: 'round', seats: 10, name: '  חברים  ', near: 'stage' },
          { count: 500, shape: 'triangle', seats: 9999, name: null, near: 'moon' },
          { count: 0, shape: 'round', seats: 8, name: null, near: null },
        ],
        edit_tables: [
          { table: 1, name: 'משפחה', seats: null, shape: null, new_number: null, accessible: null },
          { table: 2, name: null, seats: null, shape: null, new_number: 2, accessible: null },
          { table: 0, name: 'x', seats: 3, shape: null, new_number: null, accessible: null },
          { table: 2, name: '', seats: 12, shape: 'rect', new_number: 7, accessible: true },
        ],
        clear_tables: [1, 1, 'x', 5000],
        unseat: ['u1', 'u99'],
        seat: [
          { units: ['u2', 'u3', 'u2', 'nobody'], table: 2 },
          { units: ['nobody'], table: 2 },
          { units: ['u4'], table: 'two' },
        ],
        remove_tables: [2],
        rules: [{ kind: 'apart', units: ['u2', 'u4'], hard: false }],
        zones: [{ units: ['u1'], zone: 'stage', near: true }],
        accessible_units: ['u4'],
        auto: 'yes',
        unclear: ['  מי זה שמוליק  ', '', 4],
        reply: 'הכנתי.',
      },
      ids,
    )!;
    expect(answer.addTables).toEqual([
      { count: 3, shape: 'round', seats: 10, name: 'חברים', near: 'stage' },
      // an unknown shape is a round table of the default size; never more than the cap in one go
      { count: MAX_NEW_TABLES - 3, shape: 'round', seats: 10, name: null, near: null },
    ]);
    expect(answer.editTables).toEqual([
      { table: 1, name: 'משפחה' },
      { table: 2, name: null, seats: 12, shape: 'rect', newNumber: 7, accessible: true },
    ]);
    expect(answer.clearTables).toEqual([1]);
    expect(answer.unseat).toEqual([u(1)]);
    expect(answer.seat).toEqual([{ units: [u(2), u(3)], table: 2 }]);
    expect(answer.removeTables).toEqual([2]);
    expect(answer.rules).toEqual([{ kind: 'apart', units: [u(2), u(4)], hard: false }]);
    expect(answer.zones).toEqual([{ units: [u(1)], zone: 'stage', near: true }]);
    expect(answer.accessible).toEqual([u(4)]);
    expect(answer.auto).toBe(false);
    expect(answer.unclear).toEqual(['מי זה שמוליק']);
    expect(answer.reply).toBe('הכנתי.');
  });

  it('nothing usable is nothing; only "unclear" or "auto" is still an answer', () => {
    expect(tidyArrange('hello', ids)).toBeNull();
    expect(tidyArrange({ add_tables: [], seat: [{ units: ['zz'], table: 1 }], reply: 'x' }, ids)).toBeNull();
    expect(tidyArrange({ unclear: ['מה?'] }, ids)?.unclear).toEqual(['מה?']);
    expect(tidyArrange({ auto: true }, ids)?.auto).toBe(true);
  });
});

describe('an answer on the plan', () => {
  it('adds tables with the next numbers, names them, and seats people at them in the same go', () => {
    const plan = twoTables();
    const res = applyArrange(
      plan,
      units,
      {
        ...nothing,
        addTables: [{ count: 2, shape: 'rect', seats: 8, name: 'חברים', near: null }],
        seat: [{ units: [u(2), u(3)], table: 3 }],
      },
      newId,
    );
    expect(res.plan.tables.map((t) => [t.number, t.shape, t.capacity, t.label])).toEqual([
      [1, 'round', 4, null],
      [2, 'round', 10, null],
      [3, 'rect', 8, 'חברים'],
      [4, 'rect', 8, 'חברים'],
    ]);
    const third = res.plan.tables[2]!;
    expect(unitsAt(res.plan, third.id).sort()).toEqual([u(2), u(3)]);
    expect(res.lines).toEqual([
      { kind: 'added', ok: true, numbers: [3, 4], shape: 'rect', seats: 8, name: 'חברים' },
      { kind: 'seated', ok: true, table: 3, units: [u(2), u(3)] },
    ]);
    expect(res.done).toBe(2);
    // the plan given is never changed
    expect(plan.tables).toHaveLength(2);
  });

  it('a new table goes near the landmark that was asked for', () => {
    const plan: Plan = {
      ...emptyPlan(),
      layout: {
        ...emptyPlan().layout,
        landmarks: [{ id: 'm1', kind: 'stage', label: null, x: 40, y: 40, w: 4, h: 2, rotation: 0 }],
      },
    };
    const far = applyArrange(
      plan,
      units,
      { ...nothing, addTables: [{ count: 1, shape: 'round', seats: 10, name: null, near: null }] },
      newId,
    ).plan.tables[0]!;
    const near = applyArrange(
      plan,
      units,
      { ...nothing, addTables: [{ count: 1, shape: 'round', seats: 10, name: null, near: 'stage' }] },
      newId,
    ).plan.tables[0]!;
    const dist = (t: { x: number; y: number }) => Math.hypot(t.x - 40, t.y - 40);
    expect(dist(near)).toBeLessThan(8);
    expect(dist(near)).toBeLessThanOrEqual(dist(far));
  });

  it('never over-fills a table or splits a family: what does not fit is said, the rest is done', () => {
    const plan = twoTables();
    const res = applyArrange(
      plan,
      units,
      {
        ...nothing,
        seat: [
          { units: [u(2), u(4)], table: 1 },
          { units: [u(4)], table: 9 },
        ],
      },
      newId,
    );
    const first = res.plan.tables[0]!;
    expect(unitsAt(res.plan, first.id)).toEqual([u(1)]);
    expect(res.lines).toEqual([
      { kind: 'seated', ok: false, table: 1, unit: u(2), reason: 'full', free: 0, needed: 2 },
      { kind: 'seated', ok: false, table: 1, unit: u(4), reason: 'full', free: 0, needed: 2 },
      { kind: 'seated', ok: false, table: 9, unit: u(4), reason: 'no_table' },
    ]);
    expect(res.done).toBe(0);
    expect(res.plan).toBe(plan);
  });

  it('edits a table by its number; a taken number and fewer seats than people are refused', () => {
    const res = applyArrange(
      twoTables(),
      units,
      {
        ...nothing,
        editTables: [
          { table: 2, name: 'צבא', seats: 12, accessible: true },
          { table: 2, newNumber: 1 },
          { table: 1, seats: 2 },
          { table: 8, name: 'אין' },
        ],
      },
      newId,
    );
    const second = res.plan.tables.find((t) => t.number === 2)!;
    expect([second.label, second.capacity, second.zones]).toEqual(['צבא', 12, ['accessible']]);
    expect(res.lines).toEqual([
      { kind: 'edited', ok: true, table: 2, name: 'צבא', seats: 12, accessible: true },
      { kind: 'edited', ok: false, table: 2, reason: 'number_taken', value: 1 },
      { kind: 'edited', ok: false, table: 1, reason: 'below_seated', value: 4 },
      { kind: 'edited', ok: false, table: 8, reason: 'no_table' },
    ]);
  });

  it('clearing, moving and deleting: in the promised order, so a cleared table can be filled again', () => {
    const res = applyArrange(
      twoTables(),
      units,
      {
        ...nothing,
        clearTables: [1, 2],
        seat: [
          { units: [u(2), u(4)], table: 1 },
          { units: [u(1)], table: 2 },
        ],
        removeTables: [7],
      },
      newId,
    );
    const [first, second] = res.plan.tables;
    expect(unitsAt(res.plan, first!.id).sort()).toEqual([u(2), u(4)]);
    expect(unitsAt(res.plan, second!.id)).toEqual([u(1)]);
    expect(res.lines).toEqual([
      { kind: 'cleared', ok: true, table: 1, units: 1 },
      // what can't be done is said, never skipped in silence
      { kind: 'cleared', ok: false, table: 2, reason: 'empty' },
      { kind: 'seated', ok: true, table: 1, units: [u(2), u(4)] },
      { kind: 'seated', ok: true, table: 2, units: [u(1)] },
      { kind: 'removed', ok: false, table: 7, reason: 'no_table' },
    ]);
    expect(res.done).toBe(3);
    const gone = applyArrange(
      res.plan,
      units,
      { ...nothing, removeTables: [1], unseat: [u(1), u(3)] },
      newId,
    );
    expect(gone.plan.tables.map((t) => t.number)).toEqual([2]);
    expect(Object.keys(gone.plan.assignments)).toEqual([]);
    expect(gone.lines).toEqual([
      { kind: 'unseated', ok: true, units: [u(1)] },
      { kind: 'removed', ok: true, table: 1, units: 2 },
    ]);
  });

  it('a unit already at the table is not a change, and nobody is counted twice', () => {
    const plan = twoTables();
    const res = applyArrange(plan, units, { ...nothing, seat: [{ units: [u(1)], table: 1 }] }, newId);
    expect(res.lines).toEqual([]);
    expect(res.plan).toBe(plan);
    const taken = occupancy(res.plan, byId);
    expect(taken.get(plan.tables[0]!.id)).toBe(4);
  });

  it('rules and wishes are added the way the words panel adds them', () => {
    const res = applyArrange(
      twoTables(),
      units,
      {
        ...nothing,
        rules: [{ kind: 'apart', units: [u(2), u(4)], hard: true }],
        zones: [{ units: [u(1)], zone: 'stage', near: true }],
        accessible: [u(4)],
      },
      newId,
    );
    expect(res.plan.rules).toHaveLength(1);
    expect(res.lines).toEqual([
      { kind: 'rules', ok: true, count: 1 },
      { kind: 'wishes', ok: true, count: 2 },
    ]);
  });

  it('stops adding at the plan’s limit and says so', () => {
    let plan = emptyPlan();
    for (let i = 0; i < LIMITS.tables - 1; i++) plan = addTable(plan, 'round', null, 2).plan;
    const res = applyArrange(
      plan,
      units,
      {
        ...nothing,
        addTables: [
          { count: 5, shape: 'round', seats: 10, name: null, near: null },
          { count: 1, shape: 'round', seats: 10, name: null, near: null },
        ],
      },
      newId,
    );
    expect(res.plan.tables).toHaveLength(LIMITS.tables);
    expect(res.lines.map((l) => l.ok)).toEqual([true, false]);
  });
});

describe('POST …/seating/arrange', () => {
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
    save: vi.fn(async () => null),
    signedUpload: async () => ({ path: '', url: '', token: '' }),
    newId: () => 'x',
    ai: {
      readWords: vi.fn(async () => ({ status: 'refused' as const })),
      arrange: vi.fn(async () => ({
        status: 'ok' as const,
        json: {
          add_tables: [{ count: 1, shape: 'round', seats: 10, name: 'צבא', near: null }],
          seat: [{ units: ['u2', 'u3'], table: 1 }],
          reply: 'שולחן חדש לחברים מהצבא.',
        },
      })),
    },
    ...over,
  });

  it('reads the instruction against the stored plan and answers changes — and saves nothing', async () => {
    const d = deps();
    const res = await arrangeWords(OWNER, ID, { text: 'שולחן חדש לחברים מהצבא' }, d);
    expect(res.status).toBe(200);
    expect(res.body.answer).toMatchObject({
      addTables: [{ count: 1, shape: 'round', seats: 10, name: 'צבא', near: null }],
      seat: [{ units: [u(2), u(3)], table: 1 }],
      reply: 'שולחן חדש לחברים מהצבא.',
    });
    const call = (d.ai!.arrange as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(call.text).toBe('שולחן חדש לחברים מהצבא');
    expect(call.context.tables).toEqual([]);
    expect(call.context.nextNumbers[0]).toBe(1);
    expect(call.context.units.map((x: { ref: string }) => x.ref)).toEqual(['u1', 'u2', 'u3', 'u4']);
    expect(d.save).not.toHaveBeenCalled();
  });

  it('only for the host, with the automatic seating, a model and room under the daily cap', async () => {
    expect((await arrangeWords('someone-else', ID, { text: 'abc' }, deps())).status).toBe(404);
    const free = await arrangeWords(
      OWNER,
      ID,
      { text: 'abc def' },
      deps({ access: async () => access('free') }),
    );
    expect(free.status).toBe(403);
    expect(free.body.feature).toBe('seating_auto');
    expect((await arrangeWords(OWNER, ID, { text: 'x' }, deps())).status).toBe(400);
    expect((await arrangeWords(OWNER, ID, { text: 'a'.repeat(801) }, deps())).status).toBe(400);
    expect((await arrangeWords(OWNER, ID, { text: 'abc def' }, deps({ ai: null }))).body.code).toBe(
      'ai_unavailable',
    );
    const capped = await arrangeWords(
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

  it('a refusal, a failure and an answer with nothing in it, each its own code', async () => {
    const withAi = (r: Awaited<ReturnType<NonNullable<SeatingDeps['ai']>['arrange']>>) =>
      deps({ ai: { readWords: async () => r, arrange: async () => r } });
    expect(
      (await arrangeWords(OWNER, ID, { text: 'abc def' }, withAi({ status: 'refused' }))).body.code,
    ).toBe('refused');
    expect(
      (await arrangeWords(OWNER, ID, { text: 'abc def' }, withAi({ status: 'error', error: 'x' }))).status,
    ).toBe(502);
    expect(
      (await arrangeWords(OWNER, ID, { text: 'abc def' }, withAi({ status: 'ok', json: { reply: 'x' } })))
        .body.code,
    ).toBe('not_understood');
  });
});
