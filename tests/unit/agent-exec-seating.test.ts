import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostDeps } from '@/features/invitations/server/host-api';
import { FEATURES, type Feature } from '@/features/flags/features';
import type { SaveAnswer } from '@/features/seating/api';
import { DEFAULT_SETTINGS, type Plan, type SeatingTable, type UnitInfo } from '@/features/seating/model';
import { edgeGap, inHall } from '@/features/seating/move';

vi.mock('server-only', () => ({}));

// the seating module's Supabase wiring, replaced by an in-memory event: the real api.ts (ownership, the
// feature gate, the plan's validation, 409) runs over it
const db = vi.hoisted(() => ({
  states: [] as unknown[],
  answers: [] as unknown[],
  saves: [] as { version: number; plan: Record<string, unknown> }[],
  owner: '',
  /** the families that were told their table's number (the event day's messages) */
  told: {} as Record<string, number>,
  ai: null as null | { readWords: (input: unknown) => Promise<unknown>; arrange: () => Promise<unknown> },
}));
vi.mock('@/features/seating/server', () => ({
  seatingDeps: {
    access: async () => ({
      ownerId: db.owner,
      plan: 'business',
      admin: true,
      overrides: { off: [], grant: [], on: [...FEATURES] },
      available: new Set(FEATURES),
    }),
    state: async () => (db.states.length > 1 ? db.states.shift() : db.states[0]),
    save: async (_id: string, _owner: string, version: number, plan: Record<string, unknown>) => {
      db.saves.push({ version, plan });
      return (
        (db.answers.shift() as SaveAnswer | undefined) ?? {
          ok: true,
          version: version + 1,
          updatedAt: '2026-12-18T10:00:00Z',
        }
      );
    },
    signedUpload: async () => ({ path: '', url: '', token: '' }),
    newId: () => '00000000-0000-4000-8000-000000000000',
    get ai() {
      return db.ai;
    },
  },
}));

vi.mock('@/features/event-day/server/db', () => ({
  eventDayDb: {
    notices: async () => ({
      rows: Object.entries(db.told).map(([unitId, number]) => ({
        unitId,
        told: { number, at: '2026-12-18T10:00:00Z', via: 'whatsapp' },
      })),
    }),
  },
}));

const { seatingTools, applyOps, resolveGuests, autoSeat } =
  await import('@/features/agent-exec/tools/seating');
const { inputSchemaOf } = await import('@/features/agent-exec/server/registry');

// ─── a small real event ──────────────────────────────────────────────────────────────────────────

const USER = '11111111-1111-4111-8111-111111111111';
const EVENT = '22222222-2222-4222-8222-222222222222';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T1 = id(101);
const T2 = id(102);
const COHEN = id(1);
const DANI = id(2);
const LEVI = id(3);
const BIG = id(4);
const GONE = id(5);

const unit = (uid: string, name: string, seats: number, over: Partial<UnitInfo> = {}): UnitInfo => ({
  id: uid,
  guestId: null,
  name,
  status: 'confirmed',
  seats,
  adults: seats,
  children: 0,
  people: [],
  group: null,
  ...over,
});
const UNITS: UnitInfo[] = [
  unit(COHEN, 'משפחת כהן', 4),
  unit(DANI, 'דני כהן', 1),
  unit(LEVI, 'משפחת לוי', 3, { people: ['רחל לוי', 'משה לוי', 'נועה לוי'] }),
  unit(BIG, 'משפחת ענק', 6),
  unit(GONE, 'יוסי', 2, { status: 'declined' }),
];

const table = (
  tid: string,
  number: number,
  capacity: number,
  over: Partial<SeatingTable> = {},
): SeatingTable => ({
  id: tid,
  number,
  label: null,
  shape: 'round',
  capacity,
  x: number * 3,
  y: 5,
  w: 1.8,
  h: 1.8,
  rotation: 0,
  zones: [],
  locked: false,
  ...over,
});

const basePlan = (): Plan => ({
  layout: {
    background: null,
    metersPerPixel: null,
    source: null,
    venuePlan: null,
    gridM: 0.5,
    landmarks: [],
    settings: DEFAULT_SETTINGS,
  },
  tables: [table(T1, 1, 10, { label: 'משפחה' }), table(T2, 2, 4)],
  assignments: { [COHEN]: { tableId: T1, source: 'host' } },
  rules: [],
  units: {},
});

/** seating_state's answer for a plan (what readState reads). */
const raw = (plan: Plan, version: number, units: UnitInfo[] = UNITS) => ({
  layout: { version, ...plan.layout },
  tables: plan.tables,
  units: units.map((u) => ({ ...u, prefs: {}, category: null, accessible: false })),
  assignments: Object.entries(plan.assignments).map(([unitId, a]) => ({ unitId, ...a })),
  constraints: plan.rules,
  venue: null,
});

const ctx = (features: Feature[] = ['seating', 'seating_auto']) => ({
  userId: USER,
  email: null,
  actingAs: false,
  deps: { features: async () => new Set(features) } as unknown as HostDeps,
  base: 'https://example.test',
  invitationId: EVENT,
  now: () => 0,
  upload: async () => null,
});

/** The refusal a pure step throws (its tool outcome). */
const refusal = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { outcome: Record<string, unknown> }).outcome;
  }
  throw new Error('expected a refusal');
};

const tool = (name: string) => seatingTools.find((t) => t.name === name)!;
const run = (name: string, input: unknown, c = ctx()) => tool(name).run(c, tool(name).input.parse(input));
const savedAssignments = (n = 0) =>
  Object.fromEntries(
    (db.saves[n]!.plan.assignments as { unitId: string; tableId: string }[]).map((a) => [
      a.unitId,
      a.tableId,
    ]),
  );

beforeEach(() => {
  db.states = [raw(basePlan(), 7)];
  db.answers = [];
  db.saves = [];
  db.told = {};
  db.owner = USER;
  db.ai = null;
});

// ─── the catalogue ───────────────────────────────────────────────────────────────────────────────

describe('seating tools: definitions', () => {
  it('has the tools with their risk levels, all on an event', () => {
    expect(seatingTools.map((t) => [t.name, t.risk, !!t.hidden])).toEqual([
      ['get_seating', 'R0', false],
      ['edit_seating', 'R1', false],
      ['restore_seating', 'R1', true],
      ['read_seating_wishes', 'R0', false],
      ['auto_seat', 'R2', false],
    ]);
    for (const t of seatingTools) {
      expect(t.event).toBe(true);
      expect(t.group).toBe('seating');
      expect(t.label).toMatch(/[\u0590-\u05FF]/);
    }
    expect(tool('auto_seat').preview).toBeTypeOf('function');
    // a tool whose level depends on the state has a card to confirm
    expect(tool('edit_seating').riskFor).toBeTypeOf('function');
    expect(tool('edit_seating').preview).toBeTypeOf('function');
  });

  it('turns every input into a JSON Schema object', () => {
    for (const t of seatingTools) expect(inputSchemaOf(t).type).toBe('object');
  });

  it('rejects bad input', () => {
    const edit = tool('edit_seating').input;
    const ok = { invitationId: EVENT, ops: [{ op: 'add_table', capacity: 10 }] };
    expect(edit.safeParse(ok).success).toBe(true);
    expect(edit.safeParse({ ...ok, invitationId: 'nope' }).success).toBe(false);
    expect(edit.safeParse({ ...ok, ops: [] }).success).toBe(false);
    expect(edit.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(edit.safeParse({ ...ok, ops: [{ op: 'paint_table', table: '1' }] }).success).toBe(false);
    expect(edit.safeParse({ ...ok, ops: [{ op: 'add_table', capacity: 0 }] }).success).toBe(false);
    expect(edit.safeParse({ ...ok, ops: [{ op: 'add_table', capacity: 10, color: 'red' }] }).success).toBe(
      false,
    );
    expect(edit.safeParse({ ...ok, ops: [{ op: 'keep_apart', guests: ['a'] }] }).success).toBe(false);
    expect(tool('auto_seat').input.safeParse({ invitationId: EVENT, keepExisting: 'yes' }).success).toBe(
      false,
    );
    expect(
      tool('restore_seating').input.safeParse({ invitationId: EVENT, plan: { tables: [] } }).success,
    ).toBe(false);
  });
});

// ─── reading ─────────────────────────────────────────────────────────────────────────────────────

describe('get_seating', () => {
  it('summarizes tables, who is unseated, rules and the version', async () => {
    const out = await run('get_seating', { invitationId: EVENT });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const data = out.data as {
      version: number;
      tables: {
        id: string;
        number: number;
        name: string | null;
        seated: number;
        guests: { name: string }[];
      }[];
      unseated: { units: number; people: number; guests: { name: string }[] };
    };
    expect(data.version).toBe(7);
    expect(data.tables[0]).toMatchObject({ id: T1, number: 1, name: 'משפחה', capacity: 10, seated: 4 });
    expect(data.tables[0]!.guests.map((g) => g.name)).toEqual(['משפחת כהן']);
    expect(data.unseated).toMatchObject({ units: 3, people: 10 });
    expect(data.unseated.guests.map((g) => g.name)).not.toContain('יוסי');
    expect(out.card?.title).toBe('סידור השולחנות');
    expect(db.saves).toHaveLength(0);
  });

  it("answers not_found for someone else's event", async () => {
    db.owner = id(999);
    const out = await run('get_seating', { invitationId: EVENT });
    expect(out).toMatchObject({ ok: false, error: 'not_found' });
  });
});

// ─── the ops on a real plan ──────────────────────────────────────────────────────────────────────

describe('applyOps (pure, over plan.ts)', () => {
  const state = () => ({ plan: basePlan(), units: UNITS });

  it('adds several tables with the next numbers and names them', () => {
    const r = applyOps(state(), [{ op: 'add_table', capacity: 8, shape: 'square', count: 2, name: 'עבודה' }]);
    expect(r.plan.tables).toHaveLength(4);
    expect(r.plan.tables.slice(2).map((t) => [t.number, t.label, t.capacity, t.shape])).toEqual([
      [3, 'עבודה 1', 8, 'square'],
      [4, 'עבודה 2', 8, 'square'],
    ]);
  });

  it('seats, moves and unseats guests by name, by person and by table number or name', () => {
    const r = applyOps(state(), [
      { op: 'seat_guests', guests: ['רחל לוי'], table: '2' },
      { op: 'seat_guests', guests: ['דני כהן'], table: 'משפחה' },
      { op: 'move_guests', guests: [DANI], table: 'שולחן 2' },
      { op: 'unseat_guests', guests: ['משפחת כהן'] },
    ]);
    expect(r.plan.assignments).toEqual({
      [LEVI]: { tableId: T2, source: 'host' },
      [DANI]: { tableId: T2, source: 'host' },
    });
    expect(r.done).toHaveLength(4);
  });

  it('refuses a table without room (all or nothing)', () => {
    expect(() =>
      applyOps(state(), [
        { op: 'seat_guests', guests: ['רחל לוי'], table: '2' },
        { op: 'seat_guests', guests: ['משפחת ענק'], table: '2' },
      ]),
    ).toThrow();
    expect(
      refusal(() => applyOps(state(), [{ op: 'seat_guests', guests: ['משפחת ענק'], table: '2' }])),
    ).toMatchObject({
      ok: false,
      error: 'table_full',
      details: { table: 2, free: 4, needed: 6 },
    });
  });

  it('moves a whole table, removes a table (its guests back to the list), renames, sets capacity for all', () => {
    const r = applyOps(state(), [
      { op: 'move_guests', fromTable: '1', table: '2' },
      { op: 'rename_table', table: '2', name: 'הורים' },
      { op: 'set_capacity', all: true, capacity: 12 },
      { op: 'remove_table', table: 'הורים' },
    ]);
    expect(r.plan.tables.map((t) => [t.number, t.capacity])).toEqual([[1, 12]]);
    expect(r.plan.assignments).toEqual({});
    // (tables 1 and 2 stand 3 m apart: with 12 seats each, one makes room for the other, and that is said)
    expect(r.lines).toHaveLength(5);
    expect(r.lines[3]).toContain('זז קצת הצידה');
  });

  it("won't set a capacity below the people seated", () => {
    expect(refusal(() => applyOps(state(), [{ op: 'set_capacity', table: '1', capacity: 2 }]))).toMatchObject(
      {
        error: 'below_seated',
        details: { table: 1, seated: 4 },
      },
    );
  });

  it('adds together / apart rules (pairs) and removes one', () => {
    const r = applyOps(state(), [
      { op: 'keep_together', guests: ['משפחת כהן', 'משפחת לוי', 'משפחת ענק'] },
      { op: 'keep_apart', guests: ['דני כהן', 'משפחת לוי'], hard: false },
      { op: 'remove_rule', guests: ['משפחת כהן', 'משפחת ענק'] },
    ]);
    expect(r.plan.rules.map((x) => [x.kind, x.a, x.b, x.hard])).toEqual([
      ['together', COHEN, LEVI, true],
      ['apart', DANI, LEVI, false],
    ]);
  });

  it('a declined guest is not seated', () => {
    expect(
      refusal(() => applyOps(state(), [{ op: 'seat_guests', guests: ['יוסי'], table: '1' }])),
    ).toMatchObject({
      error: 'guest_declined',
    });
  });
});

describe('applyOps: only real changes, and moving a table', () => {
  const state = (plan = basePlan()) => ({ plan, units: UNITS });
  /** table 10 far outside the hall, table 11 in the middle of it */
  const stray = () => {
    const plan = basePlan();
    plan.tables.push(table(id(110), 10, 10, { x: 42.5, y: 28.5 }), table(id(111), 11, 10, { x: 20, y: 12 }));
    plan.assignments[LEVI] = { tableId: id(110), source: 'host' };
    return plan;
  };

  it('ops that say what is so already change nothing, and say nothing changed', () => {
    const plan = basePlan();
    const r = applyOps(state(plan), [
      { op: 'rename_table', table: '1', name: 'משפחה' },
      { op: 'set_capacity', table: '1', capacity: 10 },
      { op: 'seat_guests', guests: ['משפחת כהן'], table: '1' },
      { op: 'prefer_zone', guests: ['משפחת לוי'], zone: 'stage', near: null },
      { op: 'set_accessible', guests: ['משפחת לוי'], accessible: false },
      { op: 'seating_options', includePending: false },
    ]);
    expect(r).toMatchObject({ changed: false, lines: [] });
    expect(r.plan).toBe(plan);
    expect(r.done).toMatchObject([
      { unchanged: true },
      { unchanged: true },
      { guests: [], alreadyThere: ['משפחת כהן'] },
      { unchanged: true },
      { unchanged: true },
      { unchanged: true },
    ]);
    // a change and its opposite come to nothing
    const back = applyOps(state(), [
      { op: 'unseat_guests', guests: ['משפחת כהן'] },
      { op: 'seat_guests', guests: ['משפחת כהן'], table: '1' },
    ]);
    expect(back).toMatchObject({ changed: false, lines: [] });
  });

  it('a rule that is there already is no change; one said the other way is', () => {
    const once = applyOps(state(), [{ op: 'keep_apart', guests: [COHEN, LEVI] }]).plan;
    expect(applyOps(state(once), [{ op: 'keep_apart', guests: [LEVI, COHEN] }]).changed).toBe(false);
    const other = applyOps(state(once), [{ op: 'keep_together', guests: [LEVI, COHEN] }]);
    expect(other.changed).toBe(true);
    expect(other.plan.rules).toHaveLength(1);
  });

  it('move_table puts table 10 next to table 11, in the hall, with its guests', () => {
    const plan = stray();
    const r = applyOps(state(plan), [{ op: 'move_table', table: '10', nearTable: '11' }]);
    const [ten, eleven] = [10, 11].map((n) => r.plan.tables.find((t) => t.number === n)!);
    expect(edgeGap(ten!, eleven!)).toBeLessThanOrEqual(2.51);
    expect(inHall(r.plan, ten!)).toBe(true);
    expect(r.plan.assignments).toEqual(plan.assignments);
    expect(r.lines).toEqual(['שולחן 10 עבר ליד שולחן 11']);
    // there already: nothing changes
    const again = applyOps(state(r.plan), [{ op: 'move_table', table: '10', nearTable: '11' }]);
    expect(again).toMatchObject({ changed: false, done: [{ unchanged: true }] });
  });

  it('move_table refuses what it can’t do, instead of saying it is done', () => {
    const move = (over: Record<string, unknown>) =>
      refusal(() => applyOps(state(stray()), [{ op: 'move_table', table: '10', ...over } as never]));
    expect(move({ nearLandmark: 'stage' })).toMatchObject({ error: 'no_landmark' });
    // the other table would go outside the hall
    expect(move({ swapWith: '11' })).toMatchObject({ error: 'no_room' });
    expect(move({ nearTable: '99' })).toMatchObject({ error: 'table_not_found' });
    expect(move({})).toMatchObject({ error: 'invalid' });
    expect(move({ nearTable: '11', swapWith: '2' })).toMatchObject({ error: 'invalid' });
  });

  it('"no preference" about a place is written with its space', () => {
    const near = applyOps(state(), [{ op: 'prefer_zone', guests: [LEVI], zone: 'stage', near: true }]).plan;
    const r = applyOps(state(near), [{ op: 'prefer_zone', guests: [LEVI], zone: 'stage', near: null }]);
    expect(r.lines).toEqual(['משפחת לוי: בלי העדפה לגבי הבמה']);
  });
});

describe('applyOps: the hall, wishes and settings', () => {
  const state = () => ({ plan: basePlan(), units: UNITS });

  it('a hall template adds its landmarks and tables for the people coming, after the tables there', () => {
    const r = applyOps(state(), [{ op: 'hall_template', template: 'classic' }]);
    expect(r.plan.layout.landmarks.length).toBeGreaterThan(0);
    const added = r.plan.tables.slice(2);
    expect(added.length).toBeGreaterThan(0);
    expect(added[0]!.number).toBe(3);
    // who sat stays
    expect(r.plan.assignments[COHEN]).toEqual({ tableId: T1, source: 'host' });
    // 14 people coming (4 + 1 + 3 + 6; the declined one isn't counted)
    expect(r.done[0]).toMatchObject({ op: 'hall_template', template: 'classic', people: 14 });
    const many = applyOps(state(), [{ op: 'hall_template', template: 'banquet', guests: 120 }]);
    expect(many.plan.tables.length).toBeGreaterThan(added.length + 2);
  });

  it('wishes about zones and accessible tables go into the units settings; options into the layout', () => {
    const r = applyOps(state(), [
      { op: 'prefer_zone', guests: ['משפחת לוי'], zone: 'stage', near: false },
      { op: 'prefer_zone', guests: [DANI], zone: 'exit', near: true },
      { op: 'set_accessible', guests: ['משה לוי'], accessible: true },
      { op: 'seating_options', categories: 'mix', minFill: 0.8 },
    ]);
    expect(r.plan.units[LEVI]).toMatchObject({ prefs: { stage: -1, dance: 0, exit: 0 }, accessible: true });
    expect(r.plan.units[DANI]).toMatchObject({ prefs: { exit: 1 } });
    expect(r.plan.layout.settings).toEqual({ categories: 'mix', minFill: 0.8, includePending: false });
    const cleared = applyOps({ plan: r.plan, units: UNITS }, [
      { op: 'prefer_zone', guests: [LEVI], zone: 'stage', near: null },
    ]);
    expect(cleared.plan.units[LEVI]!.prefs.stage).toBe(0);
  });
});

describe('guest names', () => {
  const plan = basePlan();
  it('resolves ids, guest list names and people coming (ignoring niqqud and quotes)', () => {
    expect(resolveGuests(plan, UNITS, [LEVI, 'משפחת כֹּהֵן', 'משה לוי', 'ענק'])).toEqual([LEVI, COHEN, BIG]);
  });

  it('an ambiguous name returns the candidates', () => {
    const out = refusal(() => resolveGuests(plan, UNITS, ['כהן'])) as {
      error: string;
      details: { candidates: { id: string; table: number | null }[] };
    };
    expect(out.error).toBe('ambiguous_guest');
    expect(out.details.candidates.map((c) => [c.id, c.table])).toEqual([
      [COHEN, 1],
      [DANI, null],
    ]);
  });

  it('an unknown name is not found', () => {
    expect(refusal(() => resolveGuests(plan, UNITS, ['שמעון']))).toMatchObject({ error: 'guest_not_found' });
  });
});

// ─── edit_seating, saved ─────────────────────────────────────────────────────────────────────────

describe('edit_seating', () => {
  it('saves once on the loaded version with an undo to the previous plan', async () => {
    const out = await run('edit_seating', {
      invitationId: EVENT,
      ops: [
        { op: 'seat_guests', guests: ['משפחת לוי'], table: '2' },
        { op: 'add_table', capacity: 12 },
      ],
    });
    expect(out).toMatchObject({ ok: true, changed: ['seating'], data: { version: 8 } });
    expect(db.saves).toHaveLength(1);
    expect(db.saves[0]!.version).toBe(7);
    expect(savedAssignments()).toEqual({ [COHEN]: T1, [LEVI]: T2 });
    expect((db.saves[0]!.plan.tables as unknown[]).length).toBe(3);
    if (!out.ok) return;
    expect(out.undo).toMatchObject({
      tool: 'restore_seating',
      input: { invitationId: EVENT, plan: basePlan() },
    });
    // the undo step's input is valid for the hidden tool
    expect(tool('restore_seating').input.safeParse(out.undo!.input).success).toBe(true);
  });

  it('on a conflict, reloads and applies the ops again on what is stored now', async () => {
    const mine = basePlan();
    mine.tables.push(table(id(103), 3, 10));
    // meanwhile someone else added table 4 and seated דני there
    const theirs = structuredClone(mine);
    theirs.tables.push(table(id(104), 4, 10));
    theirs.assignments[DANI] = { tableId: id(104), source: 'host' };
    db.states = [raw(mine, 7), raw(theirs, 9)];
    db.answers = [{ ok: false, code: 'conflict', version: 9 }];
    const out = await run('edit_seating', {
      invitationId: EVENT,
      ops: [{ op: 'seat_guests', guests: ['משפחת לוי'], table: '3' }],
    });
    expect(out).toMatchObject({ ok: true, data: { version: 10 } });
    expect(db.saves.map((s) => s.version)).toEqual([7, 9]);
    expect(savedAssignments(1)).toEqual({ [COHEN]: T1, [DANI]: id(104), [LEVI]: id(103) });
    // the undo goes back to the plan this save replaced (the stored one)
    if (out.ok) expect((out.undo!.input as { plan: Plan }).plan).toEqual(theirs);
  });

  it('gives up after a second conflict', async () => {
    db.answers = [
      { ok: false, code: 'conflict', version: 8 },
      { ok: false, code: 'conflict', version: 9 },
    ];
    const out = await run('edit_seating', {
      invitationId: EVENT,
      ops: [{ op: 'add_table', capacity: 10 }],
    });
    expect(out).toMatchObject({ ok: false, error: 'conflict' });
    expect(db.saves).toHaveLength(2);
  });

  it('an ambiguous name saves nothing and lists the candidates', async () => {
    const out = await run('edit_seating', {
      invitationId: EVENT,
      ops: [{ op: 'seat_guests', guests: ['כהן'], table: '2' }],
    });
    expect(out).toMatchObject({ ok: false, error: 'ambiguous_guest' });
    expect(db.saves).toHaveLength(0);
  });

  it('nothing to change: no save, no new version, no undo, and it says so', async () => {
    const out = await run('edit_seating', {
      invitationId: EVENT,
      ops: [{ op: 'rename_table', table: '1', name: 'משפחה' }],
    });
    expect(out).toMatchObject({ ok: true, data: { changed: false, version: 7 } });
    expect(db.saves).toHaveLength(0);
    if (!out.ok) return;
    expect(out.undo).toBeUndefined();
    expect(out.changed).toBeUndefined();
    expect(out.card?.title).toContain('לא השתנה');
  });

  it('moving families who were told their table waits for the host; anything else is done at once', async () => {
    db.told = { [COHEN]: 1 };
    const level = (ops: unknown[]) => {
      const t = tool('edit_seating');
      return t.riskFor!(ctx(), t.input.parse({ invitationId: EVENT, ops }));
    };
    const move = [{ op: 'move_guests', fromTable: '1', table: '2' }];
    expect(await level(move)).toBe('R2');
    expect(await level([{ op: 'remove_table', table: '1' }])).toBe('R2');
    expect(await level([{ op: 'seat_guests', guests: ['דני כהן'], table: '2' }])).toBe('R1');
    expect(await level([{ op: 'move_table', table: '1', swapWith: '2' }])).toBe('R1');
    // what can't be done isn't asked about: the run refuses it
    expect(await level([{ op: 'remove_table', table: '99' }])).toBe('R1');
    const card = await tool('edit_seating').preview!(ctx(), { invitationId: EVENT, ops: move });
    expect(JSON.stringify(card)).toContain('1 משפחות: משפחת כהן');
    expect(db.saves).toHaveLength(0);
    // confirmed: made, and the model is told who has another number now
    expect(await run('edit_seating', { invitationId: EVENT, ops: move })).toMatchObject({
      ok: true,
      data: { changed: true, toldAnotherNumber: { families: 1, names: ['משפחת כהן'] } },
    });
    db.told = {};
    expect(await level(move)).toBe('R1');
  });

  it('needs the seating feature', async () => {
    const out = await run(
      'edit_seating',
      { invitationId: EVENT, ops: [{ op: 'add_table', capacity: 10 }] },
      ctx([]),
    );
    expect(out).toMatchObject({ ok: false, error: 'feature_off', details: { feature: 'seating' } });
    expect(db.saves).toHaveLength(0);
  });
});

describe('restore_seating', () => {
  it('saves the given plan on the current version', async () => {
    const later = basePlan();
    later.assignments = {};
    db.states = [raw(later, 12)];
    const out = await run('restore_seating', { invitationId: EVENT, plan: basePlan() });
    expect(out).toMatchObject({ ok: true, changed: ['seating'] });
    expect(db.saves[0]!.version).toBe(12);
    expect(savedAssignments()).toEqual({ [COHEN]: T1 });
  });

  it("an undo carries the change's version and won't wipe out a later save", async () => {
    const out = await run('edit_seating', {
      invitationId: EVENT,
      ops: [{ op: 'add_table', capacity: 12 }],
    });
    if (!out.ok) throw new Error('edit failed');
    expect(out.undo!.input).toMatchObject({ version: 8 });
    // the plan is still at the change's version: the undo saves
    db.states = [raw(basePlan(), 8)];
    db.saves = [];
    expect(await run('restore_seating', out.undo!.input)).toMatchObject({ ok: true });
    expect(db.saves).toHaveLength(1);
    // the host saved again on the screen since: refused, nothing saved
    db.states = [raw(basePlan(), 9)];
    db.saves = [];
    expect(await run('restore_seating', out.undo!.input)).toMatchObject({
      ok: false,
      error: 'changed_since',
      details: { savedVersion: 8, currentVersion: 9 },
    });
    expect(db.saves).toHaveLength(0);
  });
});

describe('read_seating_wishes', () => {
  it('reads the words into rules with the real guests, and saves nothing', async () => {
    const calls: unknown[] = [];
    db.ai = {
      readWords: async (input) => {
        calls.push(input);
        return {
          status: 'ok',
          json: {
            rules: [{ kind: 'together', units: ['u1', 'u3'], hard: true }],
            zones: [{ units: ['u4'], zone: 'stage', near: false }],
            accessible: ['u2'],
            unclear: ['the cousins'],
          },
        };
      },
      arrange: async () => ({ status: 'error', error: 'unused' }),
    };
    const out = await run('read_seating_wishes', {
      invitationId: EVENT,
      text: 'כהן עם לוי, הענקים רחוק מהבמה, דני בכיסא גלגלים',
    });
    expect(calls).toHaveLength(1);
    expect(out).toMatchObject({
      ok: true,
      data: {
        rules: [
          {
            kind: 'together',
            hard: true,
            guests: [
              { id: COHEN, name: 'משפחת כהן' },
              { id: LEVI, name: 'משפחת לוי' },
            ],
          },
        ],
        zones: [{ zone: 'stage', near: false, guests: [{ id: BIG, name: 'משפחת ענק' }] }],
        accessible: [{ id: DANI, name: 'דני כהן' }],
        unclear: ['the cousins'],
      },
    });
    expect(db.saves).toHaveLength(0);
  });

  it('without the model it says so; without seating_auto it is off', async () => {
    expect(await run('read_seating_wishes', { invitationId: EVENT, text: 'כהן עם לוי' })).toMatchObject({
      ok: false,
      error: 'ai_unavailable',
    });
    expect(
      await run('read_seating_wishes', { invitationId: EVENT, text: 'כהן עם לוי' }, ctx(['seating'])),
    ).toMatchObject({ ok: false, error: 'feature_off' });
  });
});

// ─── auto_seat ───────────────────────────────────────────────────────────────────────────────────

describe('auto_seat', () => {
  it('is off without seating_auto (preview and run)', async () => {
    const c = ctx(['seating']);
    const preview = await tool('auto_seat').preview!(c, { invitationId: EVENT });
    expect(preview).toMatchObject({ error: 'feature_off' });
    const out = await run('auto_seat', { invitationId: EVENT }, c);
    expect(out).toMatchObject({ ok: false, error: 'feature_off', details: { feature: 'seating_auto' } });
    expect(db.saves).toHaveLength(0);
  });

  it('previews without saving: who is waiting, the tables, existing seats kept', async () => {
    const card = await tool('auto_seat').preview!(ctx(), { invitationId: EVENT });
    expect(card).toMatchObject({ title: 'הושבה אוטומטית' });
    const lines = (card as { lines: { label: string; value: string }[] }).lines;
    expect(lines.find((l) => l.label === 'יושבו')?.value).toContain('3 משפחות (10 אנשים)');
    expect(lines.find((l) => l.label === 'מי שכבר משובץ')?.value).toContain('יישארו');
    expect(lines.find((l) => l.label === 'שולחנות')?.value).toContain('14 מקומות');
    expect(db.saves).toHaveLength(0);

    const moving = await tool('auto_seat').preview!(ctx(), { invitationId: EVENT, keepExisting: false });
    expect((moving as { lines: { value: string }[] }).lines[2]!.value).toContain('לזוז');
  });

  it('keeps existing seats, places the rest in the room left, reports who is left, with an undo', async () => {
    const out = await run('auto_seat', { invitationId: EVENT });
    expect(out).toMatchObject({ ok: true, changed: ['seating'] });
    if (!out.ok) return;
    const assigned = savedAssignments();
    expect(assigned[COHEN]).toBe(T1);
    expect(assigned[GONE]).toBeUndefined();
    // 4 + 3 + 1 + 6 = 14 people in 14 seats: everyone fits
    expect(Object.keys(assigned)).toHaveLength(4);
    expect(out.data).toMatchObject({ newlySeated: { units: 3, people: 10 }, withoutSeat: { units: 0 } });
    expect(out.undo).toMatchObject({ tool: 'restore_seating', input: { plan: basePlan() } });
  });

  it('reports who has no seat when there is no room', async () => {
    const small = basePlan();
    small.tables = [table(T1, 1, 5)];
    db.states = [raw(small, 3)];
    const out = await run('auto_seat', { invitationId: EVENT });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const data = out.data as { withoutSeat: { units: number; guests: string[] } };
    expect(data.withoutSeat.units).toBeGreaterThan(0);
    expect(savedAssignments()[COHEN]).toBe(T1);
  });

  it('no room for anyone: nothing is saved, and it says so', async () => {
    const full = basePlan();
    full.tables = [table(T1, 1, 4)];
    db.states = [raw(full, 3)];
    const out = await run('auto_seat', { invitationId: EVENT });
    expect(out).toMatchObject({ ok: true, data: { changed: false, version: 3, withoutSeat: { units: 3 } } });
    expect(db.saves).toHaveLength(0);
    if (out.ok) expect(out.undo).toBeUndefined();
  });

  it('says who may move and who did, of those already seated and told', async () => {
    db.told = { [COHEN]: 1 };
    const told = (card: unknown) =>
      (card as { lines: { label: string; value: string }[] }).lines.find((l) =>
        l.label.includes('מספר שולחן'),
      );
    const t = tool('auto_seat');
    expect(told(await t.preview!(ctx(), { invitationId: EVENT }))).toBeUndefined();
    const moving = { invitationId: EVENT, keepExisting: false };
    expect(told(await t.preview!(ctx(), moving))?.value).toContain('משפחת כהן');
    // the Cohens' table has no room for them any more: they move
    const plan = basePlan();
    plan.tables = [table(T1, 1, 3), table(T2, 2, 20)];
    db.states = [raw(plan, 3)];
    expect(await run('auto_seat', moving)).toMatchObject({
      ok: true,
      data: {
        moved: { units: 1, guests: ['משפחת כהן'] },
        toldAnotherNumber: { families: 1, names: ['משפחת כהן'] },
      },
    });
  });

  it('keeping those seated, a rule with one of them still counts', () => {
    const plan = basePlan();
    plan.rules = [{ id: id(201), kind: 'apart', a: COHEN, b: LEVI, hard: true }];
    const r = autoSeat(plan, UNITS, true);
    expect(r.plan.assignments[COHEN]!.tableId).toBe(T1);
    expect(r.plan.assignments[LEVI]!.tableId).toBe(T2);
  });

  it('is deterministic and respects hard rules', () => {
    const plan = basePlan();
    plan.assignments = {};
    plan.rules = [{ id: id(201), kind: 'apart', a: COHEN, b: LEVI, hard: true }];
    const a = autoSeat(plan, UNITS, false);
    const b = autoSeat(plan, UNITS, false);
    expect(a.plan.assignments).toEqual(b.plan.assignments);
    if (a.plan.assignments[COHEN] && a.plan.assignments[LEVI])
      expect(a.plan.assignments[COHEN]!.tableId).not.toBe(a.plan.assignments[LEVI]!.tableId);
  });

  it('without tables, the preview says so', async () => {
    const empty = basePlan();
    empty.tables = [];
    empty.assignments = {};
    db.states = [raw(empty, 1)];
    expect(await tool('auto_seat').preview!(ctx(), { invitationId: EVENT })).toMatchObject({
      error: 'no_tables',
    });
    expect(await run('auto_seat', { invitationId: EVENT })).toMatchObject({ ok: false, error: 'no_tables' });
    expect(db.saves).toHaveLength(0);
  });
});
