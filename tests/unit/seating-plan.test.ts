import { describe, expect, it } from 'vitest';
import { excelSheets, guestRows, sortKey, tableRows } from '@/features/seating/export';
import { bounds, isInside, placeArea } from '@/features/seating/geometry';
import {
  DEFAULT_SETTINGS,
  LayoutSchema,
  LIMITS,
  readState,
  toDbPlan,
  type Plan,
  type SeatingTable,
  type UnitInfo,
} from '@/features/seating/model';
import {
  addLandmark,
  addRule,
  addTable,
  assign,
  bringInside,
  calibrateHall,
  canSeat,
  changeHall,
  dropStale,
  duplicateTable,
  isRemovalOf,
  mergePlans,
  moveItems,
  nextTableNumber,
  outsideTables,
  removeItems,
  restoreItems,
  rotateItems,
  seatingStats,
  setUnitSettings,
  unassign,
  unitsById,
  updateLandmark,
  updateTable,
} from '@/features/seating/plan';

// The seating plan's operations (src/features/seating/plan.ts): seating whole families with the
// capacity blocked, tables and their numbers, what stands where, the three-way merge when two windows
// edit at once — and the rows of the print view and the Excel file (export.ts).

const u = (id: string, name: string, seats: number, over: Partial<UnitInfo> = {}): UnitInfo => ({
  id,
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
const units = [
  u('cohen', 'משפחת כהן', 4, { people: ['דני כהן', 'רותי כהן', 'נועם כהן', 'מאיה כהן'], group: 'עבודה' }),
  u('levi', 'יעל לוי', 2),
  u('abutbul', 'אבוטבול', 5),
  u('gone', 'לא מגיעים', 0, { status: 'declined' }),
  u('later', 'עוד לא ענו', 3, { status: 'pending' }),
];
const byId = unitsById(units);
const t = (id: string, number: number, capacity = 6, over: Partial<SeatingTable> = {}): SeatingTable => ({
  id,
  number,
  label: null,
  shape: 'round',
  capacity,
  x: number * 3,
  y: 3,
  w: 1.5,
  h: 1.5,
  rotation: 0,
  zones: [],
  locked: false,
  ...over,
});
const empty: Plan = {
  layout: {
    background: null,
    metersPerPixel: null,
    source: null,
    venuePlan: null,
    gridM: 0.5,
    landmarks: [],
    settings: DEFAULT_SETTINGS,
  },
  tables: [t('a', 1), t('b', 2)],
  assignments: {},
  rules: [],
  units: {},
};

describe('seating a family', () => {
  it('seats the whole family at a table with room', () => {
    const { plan, check } = assign(empty, byId, 'cohen', 'a');
    expect(check).toEqual({ ok: true });
    expect(plan.assignments).toEqual({ cohen: { tableId: 'a', source: 'host' } });
  });

  it('blocks a family bigger than the seats left — and says how many are left', () => {
    const one = assign(empty, byId, 'cohen', 'a').plan;
    const { plan, check } = assign(one, byId, 'abutbul', 'a');
    expect(plan).toBe(one);
    expect(check).toMatchObject({ ok: false, reason: 'full', free: 2, needed: 5, table: { number: 1 } });
    expect(canSeat(one, byId, 'levi', 'a')).toEqual({ ok: true });
    // someone who declined takes no seat and isn't seated
    expect(assign(one, byId, 'gone', 'b').check).toEqual({ ok: false, reason: 'declined' });
  });

  it('moves a family, and takes it back to the list', () => {
    let plan = assign(empty, byId, 'cohen', 'a').plan;
    plan = assign(plan, byId, 'cohen', 'b').plan;
    expect(plan.assignments.cohen!.tableId).toBe('b');
    expect(unassign(plan, ['cohen']).assignments).toEqual({});
  });
});

describe('tables', () => {
  it('numbers new tables with the lowest free number, in a free spot', () => {
    expect(nextTableNumber({ tables: [t('a', 1), t('c', 3)] })).toBe(2);
    const { plan, id } = addTable(empty, 'knights', { x: 3, y: 3 });
    const table = plan.tables.find((x) => x.id === id)!;
    expect(table).toMatchObject({ number: 3, shape: 'knights', capacity: 20, w: 6, h: 1 });
    // not on top of table 1 at (3, 3)
    expect(Math.hypot(table.x - 3, table.y - 3)).toBeGreaterThan(1);
  });

  it('puts a new table inside the hall, even when the view is past its walls', () => {
    // a phone's view drifts down a little with each table (its panel opens over the table): the
    // tables still land inside the empty 30×20 m hall, none on another
    let plan: Plan = { ...empty, tables: [] };
    for (let i = 0; i < 8; i++) plan = addTable(plan, 'round', { x: 15, y: 10 + i * 7.5 }).plan;
    for (const x of plan.tables) {
      expect(x.x - x.w / 2).toBeGreaterThanOrEqual(0);
      expect(x.y - x.h / 2).toBeGreaterThanOrEqual(0);
      expect(x.x + x.w / 2).toBeLessThanOrEqual(30);
      expect(x.y + x.h / 2).toBeLessThanOrEqual(20);
    }
    const spots = new Set(plan.tables.map((x) => `${x.x},${x.y}`));
    expect(spots.size).toBe(8);
  });

  it('refuses a number that is taken, and fewer seats than people seated', () => {
    const plan = assign(empty, byId, 'cohen', 'a').plan;
    expect(updateTable(plan, byId, 'a', { number: 2 })).toEqual({
      ok: false,
      reason: 'number_taken',
      number: 2,
    });
    expect(updateTable(plan, byId, 'a', { capacity: 3 })).toEqual({
      ok: false,
      reason: 'below_seated',
      seated: 4,
    });
    const bigger = updateTable(plan, byId, 'a', { capacity: 12 });
    expect(bigger.ok && bigger.plan.tables[0]).toMatchObject({ capacity: 12, w: 2.1 });
    const turned = updateTable(plan, byId, 'a', { rotation: -30, label: '  VIP  ' });
    expect(turned.ok && turned.plan.tables[0]).toMatchObject({ rotation: 330, label: 'VIP' });
  });

  it('removing a table sends its people back to the list; a copy gets the next number, nobody seated', () => {
    const plan = assign(assign(empty, byId, 'cohen', 'a').plan, byId, 'levi', 'b').plan;
    const removed = removeItems(plan, new Set(['a']));
    expect(removed.tables.map((x) => x.id)).toEqual(['b']);
    expect(removed.assignments).toEqual({ levi: { tableId: 'b', source: 'host' } });
    const copy = duplicateTable(plan, 'a')!;
    expect(copy.plan.tables.find((x) => x.id === copy.id)).toMatchObject({
      number: 3,
      capacity: 6,
      locked: false,
    });
  });

  it('landmarks are added in a free spot and removed like tables', () => {
    const { plan, id } = addLandmark(empty, 'stage', null);
    expect(plan.layout.landmarks).toEqual([expect.objectContaining({ id, kind: 'stage', w: 6, h: 3 })]);
    expect(removeItems(plan, new Set([id])).layout.landmarks).toEqual([]);
  });
});

describe('nothing leaves the hall', () => {
  const apart = (a: SeatingTable, b: SeatingTable) => {
    const [x, y] = [bounds(a), bounds(b)];
    return x.x + x.w <= y.x || y.x + y.w <= x.x || x.y + x.h <= y.y || y.y + y.h <= x.y;
  };

  it('a table moved past a wall stands by it; one already there makes no step to undo', () => {
    const plan = moveItems(empty, new Map([['a', { x: 200, y: -50 }]]));
    expect(plan.tables[0]).toMatchObject({ x: 29.25, y: 0.75 });
    expect(plan.tables[1]).toBe(empty.tables[1]);
    expect(moveItems(plan, new Map([['a', { x: 29.25, y: 0.75 }]]))).toBe(plan);
  });

  it('a table by the wall that grows, turns or changes shape moves off it', () => {
    let plan = moveItems(empty, new Map([['a', { x: 200, y: 200 }]]));
    const seats = updateTable(plan, byId, 'a', { capacity: 14 });
    expect(seats.ok && seats.plan.tables[0]).toMatchObject({ w: 2.5, x: 28.75, y: 18.75 });
    const long = updateTable(plan, byId, 'a', { shape: 'knights', capacity: 20 });
    expect(long.ok && long.plan.tables[0]).toMatchObject({ w: 6, x: 27, y: 19.25 });
    plan = long.ok ? long.plan : plan;
    // (it turns where it stood by the floor's edge: 3 m of it would be past the wall)
    expect(rotateItems(plan, new Set(['a']), 90).tables[0]).toMatchObject({ rotation: 90, x: 27, y: 17 });
  });

  it('a table that is outside stays there until it is moved: a new name doesn’t bring it in', () => {
    const stray: Plan = { ...empty, tables: [t('a', 1, 6, { x: 59, y: 18 })] };
    const named = updateTable(stray, byId, 'a', { label: 'VIP' });
    expect(named.ok && named.plan.tables[0]).toMatchObject({ x: 59, y: 18, label: 'VIP' });
    const nudged = moveItems(stray, new Map([['a', { x: 58.5, y: 18 }]]));
    expect(nudged.tables[0]).toMatchObject({ x: 29.25, y: 18 });
  });

  it('a landmark made wider stays at the hall; the longest one is in its middle', () => {
    const { plan, id } = addLandmark(empty, 'bar', { x: 28, y: 1 });
    const wide = updateLandmark(plan, id, { w: 12 }).layout.landmarks[0]!;
    expect(wide.x + 6).toBeLessThanOrEqual(31);
    expect(updateLandmark(plan, id, { w: 500 }).layout.landmarks[0]!.x).toBe(15);
  });

  it('a turned table’s copy stands beside it, not on it', () => {
    const plan: Plan = {
      ...empty,
      tables: [t('a', 1, 20, { shape: 'knights', w: 6, h: 1, x: 10, y: 10, rotation: 90 })],
    };
    const copy = duplicateTable(plan, 'a')!;
    const [one, two] = copy.plan.tables;
    expect(two).toMatchObject({ rotation: 90, w: 6 });
    expect(apart(one!, two!)).toBe(true);
    expect(Math.abs(two!.x - one!.x)).toBeLessThan(4);
  });

  it('a full plan takes no more tables', () => {
    let plan: Plan = { ...empty, tables: [] };
    for (let i = 0; i < LIMITS.tables; i++) plan = addTable(plan, 'round', null, 10).plan;
    expect(plan.tables).toHaveLength(LIMITS.tables);
    expect(addTable(plan, 'round', null)).toEqual({ plan, id: '' });
    expect(duplicateTable(plan, plan.tables[0]!.id)).toBeNull();
    // three hundred tables of ten: every one in the (grown) hall, none on another
    expect(outsideTables(plan)).toEqual([]);
    const spots = new Set(plan.tables.map((x) => `${x.x},${x.y}`));
    expect(spots.size).toBe(LIMITS.tables);
  });
});

describe('tables that are outside the hall', () => {
  // two tables stored outside the 30×20 m room, with a family at one of them
  const lost: Plan = {
    ...empty,
    tables: [
      t('a', 1),
      t('b', 2),
      t('ten', 10, 10, { x: 42.5, y: 28.5, w: 1.8, h: 1.8 }),
      t('twelve', 12, 10, { x: 59, y: 18, w: 1.8, h: 1.8 }),
    ],
    assignments: { cohen: { tableId: 'ten', source: 'host' }, levi: { tableId: 'a', source: 'host' } },
  };

  it('are found by number, and brought to free spots inside; nothing and nobody else moves', () => {
    expect(outsideTables(lost).map((x) => x.number)).toEqual([10, 12]);
    const plan = bringInside(lost);
    expect(outsideTables(plan)).toEqual([]);
    const area = placeArea(plan);
    for (const x of plan.tables) expect(isInside(x, area)).toBe(true);
    expect(plan.tables.map((x) => x.id)).toEqual(['a', 'b', 'ten', 'twelve']);
    expect(plan.tables.slice(0, 2)).toEqual(lost.tables.slice(0, 2));
    expect(plan.assignments).toBe(lost.assignments);
    expect(`${plan.tables[2]!.x},${plan.tables[2]!.y}`).not.toBe(`${plan.tables[3]!.x},${plan.tables[3]!.y}`);
    // near the side they were on
    expect(plan.tables[2]!.x).toBeGreaterThan(20);
    expect(plan.tables[3]!.x).toBeGreaterThan(20);
  });

  it('nothing outside: the very same plan', () => {
    expect(outsideTables(empty)).toEqual([]);
    expect(bringInside(empty)).toBe(empty);
  });

  it('ten on one far spot each get a place of their own', () => {
    const plan = bringInside({
      ...empty,
      tables: Array.from({ length: 10 }, (_, i) => t(`f${i}`, i + 1, 10, { x: 80, y: 80, w: 1.8, h: 1.8 })),
    });
    expect(new Set(plan.tables.map((x) => `${x.x},${x.y}`)).size).toBe(10);
    expect(outsideTables(plan)).toEqual([]);
  });

  it('a landmark far out comes in too', () => {
    const { plan, id } = addLandmark(empty, 'stage', null);
    const far: Plan = {
      ...plan,
      layout: { ...plan.layout, landmarks: plan.layout.landmarks.map((m) => ({ ...m, x: 70, y: 70 })) },
    };
    const back = bringInside(far).layout.landmarks.find((m) => m.id === id)!;
    expect(back.x + 3).toBeLessThanOrEqual(31.01);
    expect(back.y + 1.5).toBeLessThanOrEqual(21.01);
  });
});

describe('the hall itself changes', () => {
  const image = (width: number, height: number) => ({
    path: 'o/i/p.png',
    type: 'image/png' as const,
    width,
    height,
  });

  it('a new picture: everything keeps its place in the hall, and is inside the new one', () => {
    const plan: Plan = { ...empty, tables: [t('a', 1, 6, { x: 15, y: 10 }), t('b', 2, 6, { x: 29, y: 19 })] };
    // 1000 × 500 px, not measured yet: 30 × 15 m
    const next = changeHall(plan, {
      background: image(1000, 500),
      source: 'upload',
      venuePlan: null,
      metersPerPixel: null,
    });
    expect(next.layout).toMatchObject({ source: 'upload', metersPerPixel: null });
    expect(next.tables[0]).toMatchObject({ x: 15, y: 7.5, w: 1.5 });
    expect(next.tables[1]).toMatchObject({ x: 29, y: 14.25 });
    expect(outsideTables(next)).toEqual([]);
    // removed again: back in the empty room
    const back = changeHall(next, {
      background: null,
      source: 'none',
      venuePlan: null,
      metersPerPixel: null,
    });
    expect(back.tables[0]).toMatchObject({ x: 15, y: 10 });
  });

  it('a big hall’s picture taken away: no table is left out in the dark', () => {
    const plan: Plan = {
      ...empty,
      layout: { ...empty.layout, background: image(1000, 800), metersPerPixel: 0.08 },
      tables: [t('a', 1, 6, { x: 78, y: 60 }), t('b', 2, 6, { x: 40, y: 32 })],
    };
    const next = changeHall(plan, {
      background: null,
      source: 'none',
      venuePlan: null,
      metersPerPixel: null,
    });
    expect(next.tables[1]).toMatchObject({ x: 15, y: 10 });
    expect(outsideTables(next)).toEqual([]);
  });

  it('measured: on the same spot of the picture, inside its walls', () => {
    const plan: Plan = {
      ...empty,
      layout: { ...empty.layout, background: image(1000, 500) },
      tables: [t('a', 1, 6, { x: 15, y: 7.5 }), t('b', 2, 6, { x: 29.25, y: 7.5 })],
    };
    const next = calibrateHall(plan, 0.5, 0.015);
    expect(next.layout.metersPerPixel).toBe(0.015);
    expect(next.tables[0]).toMatchObject({ x: 7.5, y: 3.75, w: 1.5 });
    expect(next.tables[1]).toMatchObject({ x: 14.25, y: 3.75 });
  });
});

describe('a deletion taken back', () => {
  const full = assign(assign(empty, byId, 'cohen', 'a').plan, byId, 'levi', 'b').plan;
  const ids = new Set(['a']);
  const after = removeItems(full, ids);

  it('knows when nothing was done since', () => {
    expect(isRemovalOf(full, after, ids)).toBe(true);
    expect(isRemovalOf(full, moveItems(after, new Map([['b', { x: 9, y: 9 }]])), ids)).toBe(false);
    expect(isRemovalOf(undefined, after, ids)).toBe(false);
  });

  it('after other changes: the table and its family return, the other changes stay', () => {
    let now = moveItems(after, new Map([['b', { x: 9, y: 9 }]]));
    now = addTable(now, 'square', { x: 20, y: 10 }).plan;
    // the new table took the number
    expect(now.tables.map((x) => x.number)).toEqual([2, 1]);
    const back = restoreItems(now, full, ids, byId);
    expect(back.tables.find((x) => x.id === 'a')).toMatchObject({ number: 3, x: 3, y: 3 });
    expect(back.tables.find((x) => x.id === 'b')).toMatchObject({ x: 9, y: 9 });
    expect(back.assignments).toEqual({
      cohen: { tableId: 'a', source: 'host' },
      levi: { tableId: 'b', source: 'host' },
    });
  });

  it('a family seated elsewhere since keeps its new seat, and what is back already isn’t doubled', () => {
    const moved = assign(after, byId, 'cohen', 'b').plan;
    expect(restoreItems(moved, full, ids, byId).assignments.cohen).toEqual({ tableId: 'b', source: 'host' });
    expect(restoreItems(full, full, ids, byId)).toBe(full);
  });
});

describe('rules, settings and where things stand', () => {
  it('a pair has one rule (the newest), never with itself', () => {
    let plan = addRule(empty, { kind: 'together', a: 'cohen', b: 'levi', hard: true });
    plan = addRule(plan, { kind: 'apart', a: 'levi', b: 'cohen', hard: false });
    expect(plan.rules).toEqual([
      expect.objectContaining({ kind: 'apart', a: 'levi', b: 'cohen', hard: false }),
    ]);
    expect(addRule(plan, { kind: 'apart', a: 'levi', b: 'levi', hard: true })).toBe(plan);
  });

  it('keeps a unit’s settings even back at the defaults (so the reset is saved)', () => {
    let plan = setUnitSettings(empty, 'levi', { accessible: true, prefs: { stage: 1, dance: 0, exit: 0 } });
    plan = setUnitSettings(plan, 'levi', { accessible: false, prefs: { stage: 0, dance: 0, exit: 0 } });
    expect(plan.units.levi).toEqual({
      category: null,
      accessible: false,
      prefs: { stage: 0, dance: 0, exit: 0 },
    });
    expect(toDbPlan(plan).units).toEqual([
      { id: 'levi', category: null, stage: 0, dance: 0, exit: 0, accessible: false },
    ]);
  });

  it('counts who is seated, who isn’t, full tables and seats held by those who declined', () => {
    let plan = assign(empty, byId, 'cohen', 'a').plan;
    plan = { ...plan, assignments: { ...plan.assignments, gone: { tableId: 'b', source: 'host' } } };
    // replies grew after seating: table a is over
    const grown = units.map((x) => (x.id === 'cohen' ? { ...x, seats: 7 } : x));
    const s = seatingStats(plan, grown);
    expect(s).toMatchObject({
      confirmed: 14,
      seatedConfirmed: 7,
      seats: 12,
      unseatedUnits: 2,
      declinedSeated: ['gone'],
    });
    expect(s.over.map((x) => x.number)).toEqual([1]);
  });

  it('drops seats and rules of units that are gone', () => {
    const plan: Plan = {
      ...empty,
      assignments: { ghost: { tableId: 'a', source: 'host' }, cohen: { tableId: 'a', source: 'host' } },
      rules: [{ id: 'r', kind: 'apart', a: 'ghost', b: 'cohen', hard: true }],
    };
    const clean = dropStale(plan, byId);
    expect(Object.keys(clean.assignments)).toEqual(['cohen']);
    expect(clean.rules).toEqual([]);
  });
});

describe('two windows at once', () => {
  it('applies this window’s changes on top of the other’s, per table and per seat', () => {
    const base = assign(empty, byId, 'cohen', 'a').plan;
    // the other window: moved table b, seated levi at b, added table 3
    let server = {
      ...base,
      tables: [...base.tables.map((x) => (x.id === 'b' ? { ...x, x: 20 } : x)), t('c', 3)],
    };
    server = assign(server, byId, 'levi', 'b').plan;
    // this window: renamed table a, moved cohen to b, added its own table 3
    let local = {
      ...base,
      tables: [...base.tables.map((x) => (x.id === 'a' ? { ...x, label: 'VIP' } : x)), t('d', 3)],
    };
    local = assign(local, byId, 'cohen', 'b').plan;
    const merged = mergePlans(base, local, server);
    expect(merged.tables.find((x) => x.id === 'a')!.label).toBe('VIP');
    expect(merged.tables.find((x) => x.id === 'b')!.x).toBe(20);
    // both new tables stay; the stored one keeps number 3, this window's moves on
    expect(merged.tables.find((x) => x.id === 'c')!.number).toBe(3);
    expect(merged.tables.find((x) => x.id === 'd')!.number).toBe(4);
    expect(merged.assignments).toEqual({
      cohen: { tableId: 'b', source: 'host' },
      levi: { tableId: 'b', source: 'host' },
    });
  });

  it('a table the other window removed takes its seats with it, unless this window changed it', () => {
    const base = assign(empty, byId, 'cohen', 'a').plan;
    const server = removeItems(base, new Set(['a']));
    expect(mergePlans(base, base, server).assignments).toEqual({});
    const local = { ...base, tables: base.tables.map((x) => (x.id === 'a' ? { ...x, capacity: 8 } : x)) };
    expect(mergePlans(base, local, server).tables.map((x) => x.id)).toEqual(['b', 'a']);
  });
});

describe('reading the database', () => {
  it('turns seating_state into the editor’s state (numbers from numeric columns, defaults)', () => {
    const state = readState({
      layout: {
        version: 3,
        gridM: '0.50',
        metersPerPixel: '0.02500000',
        source: 'partner',
        landmarks: [],
        settings: {},
      },
      tables: [
        {
          id: 'a',
          number: 1,
          shape: 'rect',
          capacity: 8,
          x: '1.50',
          y: 2,
          w: 2.4,
          h: 0.9,
          rotation: 90,
          zones: ['stage', 'bogus'],
          locked: true,
        },
      ],
      units: [
        {
          id: 'x',
          name: 'כהן',
          status: 'confirmed',
          seats: 3,
          people: ['א', null],
          prefs: { stage: 1, dance: 0, exit: 0 },
        },
        { id: 'y', name: 'לוי', status: 'pending', seats: 2, prefs: { stage: 0, dance: 0, exit: 0 } },
      ],
      assignments: [{ unitId: 'x', tableId: 'a', source: 'solver' }],
      constraints: [{ id: 'r', kind: 'apart', a: 'x', b: 'y', hard: false }],
      venue: null,
    });
    expect(state.version).toBe(3);
    expect(state.plan.layout).toMatchObject({
      gridM: 0.5,
      metersPerPixel: 0.025,
      source: 'partner',
      settings: DEFAULT_SETTINGS,
    });
    expect(state.plan.tables[0]).toMatchObject({ x: 1.5, zones: ['stage'], locked: true, rotation: 90 });
    expect(state.units[0]).toMatchObject({ people: ['א'], status: 'confirmed', seats: 3 });
    expect(state.plan.units).toEqual({
      x: { category: null, prefs: { stage: 1, dance: 0, exit: 0 }, accessible: false },
    });
    expect(state.plan.assignments).toEqual({ x: { tableId: 'a', source: 'solver' } });
    expect(state.plan.rules).toEqual([{ id: 'r', kind: 'apart', a: 'x', b: 'y', hard: false }]);
  });
});

describe('what a save may name', () => {
  const path = LayoutSchema.shape.background.unwrap().shape.path;
  it('takes a stored file in its folder', () => {
    for (const ok of ['u1/inv-2/plan.png', 'venues/ab12/f00d.pdf', 'u1/inv/a..b.webp']) {
      expect(path.safeParse(ok).success).toBe(true);
    }
  });
  it('refuses "." and ".." parts (no way out of the folder)', () => {
    for (const bad of [
      'u1/inv/../other/x.png',
      'u1/./x.png',
      'u1/inv/..',
      'u1/..',
      '../x.png',
      '/u1/x.png',
      'u1',
    ]) {
      expect(path.safeParse(bad).success).toBe(false);
    }
  });
});

describe('print and Excel rows', () => {
  const plan: Plan = {
    ...empty,
    tables: [t('a', 1, 6, { label: 'משפחה' }), t('b', 2)],
    assignments: {
      cohen: { tableId: 'a', source: 'host' },
      levi: { tableId: 'b', source: 'solver' },
      later: { tableId: 'b', source: 'host' },
    },
  };

  it('sorts names A→Z without the family word', () => {
    expect(sortKey('משפחת כהן')).toBe('כהן');
    expect(sortKey("משפ' לוי")).toBe('לוי');
    expect(sortKey('The Smith family')).toBe('Smith family');
    expect(sortKey('Family Jones')).toBe('Jones');
    expect(guestRows(plan, units, 'he').map((r) => [r.name, r.table])).toEqual([
      ['אבוטבול', null],
      ['יעל לוי', 2],
      ['משפחת כהן', 1],
      ['עוד לא ענו', 2],
    ]);
  });

  it('lists the tables by number with who sits there', () => {
    const rows = tableRows(plan, units, 'he');
    expect(rows.map((r) => [r.table.number, r.seated, r.units.map((x) => x.name)])).toEqual([
      [1, 4, ['משפחת כהן']],
      [2, 5, ['יעל לוי', 'עוד לא ענו']],
    ]);
  });

  it('the Excel file: a row per person named in the reply, and a row per table', () => {
    const w = {
      guestsSheet: 'אורחים',
      tablesSheet: 'שולחנות',
      name: 'שם',
      party: 'משפחה',
      seats: 'אנשים',
      table: 'שולחן',
      tableName: 'שם השולחן',
      category: 'קטגוריה',
      status: 'סטטוס',
      capacity: 'מקומות',
      seated: 'יושבים',
      guests: 'מי',
      noTable: '—',
      confirmed: 'מגיעים',
      pending: 'לא ענו',
    };
    const [guests, tables] = excelSheets(plan, units, 'he', w);
    expect(guests!.name).toBe('אורחים');
    expect(guests!.rows[0]).toEqual(['שם', 'משפחה', 'אנשים', 'שולחן', 'שם השולחן', 'קטגוריה', 'סטטוס']);
    // Cohen's four people each have a row, with the party and table 1 (named); Abutbul has no table
    expect(guests!.rows.filter((r) => r[1] === 'משפחת כהן')).toHaveLength(4);
    expect(guests!.rows).toContainEqual(['רותי כהן', 'משפחת כהן', 4, 1, 'משפחה', 'עבודה', 'מגיעים']);
    expect(guests!.rows).toContainEqual(['אבוטבול', 'אבוטבול', 5, '—', null, null, 'מגיעים']);
    expect(guests!.rows).toContainEqual(['עוד לא ענו', 'עוד לא ענו', 3, 2, null, null, 'לא ענו']);
    expect(tables!.rows).toEqual([
      ['שולחן', 'שם השולחן', 'מקומות', 'יושבים', 'מי'],
      [1, 'משפחה', 6, 4, 'משפחת כהן (4)'],
      [2, null, 6, 5, 'יעל לוי (2), עוד לא ענו (3)'],
    ]);
  });
});
