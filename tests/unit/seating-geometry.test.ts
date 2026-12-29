import { describe, expect, it } from 'vitest';
import {
  bodyOf,
  bounds,
  boxOnScreen,
  calibrate,
  chairPositions,
  contentBounds,
  defaultTableSize,
  distanceToRect,
  fitView,
  freeSpot,
  furthest,
  hallArea,
  holdView,
  isInside,
  keepInside,
  landmarkArea,
  moveInto,
  moveTogether,
  pinch,
  placeArea,
  planScale,
  planSize,
  pointInView,
  proximity,
  rescalePlan,
  rotate,
  snapPoint,
  toScreen,
  toWorld,
  wheelFactor,
  zoomAt,
} from '@/features/seating/geometry';
import { DEFAULT_SETTINGS, type Landmark, type Plan, type SeatingTable } from '@/features/seating/model';

// Seating geometry (src/features/seating/geometry.ts): table sizes and chairs, rotation, snapping,
// proximity to the stage, calibration of the floor plan, and the canvas's zoom / pan / pinch.

const table = (over: Partial<SeatingTable> = {}): SeatingTable => ({
  id: 't',
  number: 1,
  label: null,
  shape: 'round',
  capacity: 10,
  x: 5,
  y: 5,
  w: 1.8,
  h: 1.8,
  rotation: 0,
  zones: [],
  locked: false,
  ...over,
});
const landmark = (over: Partial<Landmark> = {}): Landmark => ({
  id: 'l',
  kind: 'stage',
  x: 5,
  y: 0,
  w: 6,
  h: 2,
  rotation: 0,
  label: null,
  ...over,
});
const layout = (over: Partial<Plan['layout']> = {}): Plan['layout'] => ({
  background: null,
  metersPerPixel: null,
  source: null,
  venuePlan: null,
  gridM: 0.5,
  landmarks: [],
  settings: DEFAULT_SETTINGS,
  ...over,
});

describe('tables', () => {
  it('sizes a table for its seats like venues do', () => {
    expect(defaultTableSize('round', 10)).toEqual({ w: 1.8, h: 1.8 });
    expect(defaultTableSize('round', 12)).toEqual({ w: 2.1, h: 2.1 });
    expect(defaultTableSize('rect', 4)).toEqual({ w: 0.9, h: 0.9 });
    expect(defaultTableSize('rect', 8)).toEqual({ w: 2.4, h: 0.9 });
    expect(defaultTableSize('knights', 20)).toEqual({ w: 6, h: 1 });
  });

  it('a square table is square — whatever its seats — with its chairs on all four sides', () => {
    expect(defaultTableSize('square', 8)).toEqual({ w: 1.5, h: 1.5 });
    expect(defaultTableSize('square', 4)).toEqual({ w: 0.9, h: 0.9 });
    expect(defaultTableSize('square', 12)).toEqual({ w: 2.1, h: 2.1 });
    const chairs = chairPositions(table({ shape: 'square', capacity: 8, w: 1.5, h: 1.5 }));
    expect(chairs).toHaveLength(8);
    const side = (pred: (p: { x: number; y: number }) => boolean) => chairs.filter(pred).length;
    // two on each side, just outside the edge
    expect(side((p) => p.y < -0.75)).toBe(2);
    expect(side((p) => p.y > 0.75)).toBe(2);
    expect(side((p) => p.x < -0.75)).toBe(2);
    expect(side((p) => p.x > 0.75)).toBe(2);
    // an odd count: the extra seats go top, then right
    const ten = chairPositions(table({ shape: 'square', capacity: 10, w: 1.8, h: 1.8 }));
    expect(ten.filter((p) => p.y < -0.9)).toHaveLength(3);
    expect(ten.filter((p) => p.x > 0.9)).toHaveLength(3);
  });

  it('puts a chair per seat: around a round table, along the long sides of the others', () => {
    const round = chairPositions(table({ capacity: 8 }));
    expect(round).toHaveLength(8);
    // all at the same distance from the center, the first straight up
    for (const p of round) expect(Math.hypot(p.x, p.y)).toBeCloseTo(0.9 + 0.32, 1);
    expect(round[0]).toEqual({ x: 0, y: -1.22 });
    const knights = chairPositions(table({ shape: 'knights', capacity: 7, w: 2.4, h: 1 }));
    expect(knights.filter((p) => p.y < 0)).toHaveLength(4);
    expect(knights.filter((p) => p.y > 0)).toHaveLength(3);
    expect(chairPositions(table({ shape: 'rect', capacity: 3, w: 0.9, h: 0.9 }))).toHaveLength(3);
  });

  it('rotates clockwise (y down), and bounds a rotated table with its chairs', () => {
    const p = rotate({ x: 1, y: 0 }, 90);
    expect(p.x).toBeCloseTo(0);
    expect(p.y).toBeCloseTo(1);
    const b = bounds(table({ shape: 'rect', w: 2, h: 1, rotation: 90, x: 0, y: 0 }));
    // rotated a quarter: 1 m wide and 2 m tall, plus the chairs' room on each side
    expect(b.w).toBeCloseTo(1 + 2 * 0.54, 5);
    expect(b.h).toBeCloseTo(2 + 2 * 0.54, 5);
  });

  it('snaps to the grid, and finds a free spot next to other tables', () => {
    expect(snapPoint({ x: 1.26, y: 3.74 }, 0.5)).toEqual({ x: 1.5, y: 3.5 });
    const taken = [bounds(table({ x: 5, y: 5 }))];
    const spot = freeSpot({ x: 5, y: 5 }, { w: 1.8, h: 1.8 }, taken, 0.5);
    expect(Math.hypot(spot.x - 5, spot.y - 5)).toBeGreaterThan(2);
    expect(spot.x % 0.5).toBeCloseTo(0);
  });
});

describe('proximity', () => {
  it('is 1 when the host marked the table, else measured from the landmarks: near 1, far 0', () => {
    expect(proximity(table({ zones: ['stage'] }), [], 'stage')).toBe(1);
    expect(proximity(table(), [], 'stage')).toBe(0);
    // the stage's edge is at y = 1; the table's edge at y = 4.1 → 3.1 m apart
    const near = proximity(table(), [landmark()], 'stage');
    expect(near).toBeGreaterThan(0.8);
    expect(near).toBeLessThan(1);
    expect(proximity(table({ y: 30 }), [landmark()], 'stage')).toBe(0);
    expect(proximity(table({ y: 2 }), [landmark()], 'stage')).toBe(1);
    // an entrance counts as a way out
    expect(proximity(table({ y: 2 }), [landmark({ kind: 'entrance' })], 'exit')).toBe(1);
  });

  it('measures to a rotated rectangle', () => {
    expect(distanceToRect({ x: 0, y: 0 }, { x: 0, y: 0, w: 2, h: 2, rotation: 45 })).toBe(0);
    expect(distanceToRect({ x: 3, y: 0 }, { x: 0, y: 0, w: 2, h: 2, rotation: 0 })).toBeCloseTo(2);
    expect(distanceToRect({ x: 3, y: 0 }, { x: 0, y: 0, w: 2, h: 2, rotation: 45 })).toBeCloseTo(
      3 - Math.SQRT2,
    );
  });
});

describe('the floor plan and calibration', () => {
  it('sits at the origin, sized by its scale (a typical hall until calibrated)', () => {
    const bg = { path: 'a/b/c.png', type: 'image/png' as const, width: 2000, height: 1000 };
    expect(planScale(layout({ background: bg }))).toBeCloseTo(30 / 2000);
    expect(planSize(layout({ background: bg, metersPerPixel: 0.02 }))).toEqual({ w: 40, h: 20 });
    expect(planSize(layout())).toBeNull();
    expect(contentBounds({ layout: layout(), tables: [] })).toEqual({ x: 0, y: 0, w: 30, h: 20 });
  });

  it('a line of known length gives the meters per pixel', () => {
    // at 0.015 m/px, a 6 m line on screen is 400 px of the image; it is really 10 m
    expect(calibrate({ x: 0, y: 0 }, { x: 6, y: 0 }, 10, 0.015)).toBeCloseTo(0.025);
    expect(calibrate({ x: 0, y: 0 }, { x: 3, y: 4 }, 10, 0.01)).toBeCloseTo(0.02);
    // too short to measure, or nonsense
    expect(calibrate({ x: 0, y: 0 }, { x: 0.01, y: 0 }, 10, 0.015)).toBeNull();
    expect(calibrate({ x: 0, y: 0 }, { x: 6, y: 0 }, 0, 0.015)).toBeNull();
  });

  it('a new scale keeps tables on their spots of the plan, at their real size; landmarks scale with it', () => {
    const plan = {
      tables: [table({ x: 10, y: 4 })],
      layout: layout({ landmarks: [landmark({ x: 6, y: 2, w: 6, h: 2 })] }),
    };
    const next = rescalePlan(plan, 1.5);
    expect(next.tables[0]).toMatchObject({ x: 15, y: 6, w: 1.8, h: 1.8 });
    expect(next.layout.landmarks[0]).toMatchObject({ x: 9, y: 3, w: 9, h: 3 });
    expect(rescalePlan(plan, 1)).toBe(plan);
  });

  it('a much smaller scale never makes a landmark too thin to be saved', () => {
    const plan = { tables: [], layout: layout({ landmarks: [landmark({ w: 4, h: 0.5 })] }) };
    expect(rescalePlan(plan, 0.01).layout.landmarks[0]).toMatchObject({ w: 0.2, h: 0.2 });
  });
});

describe('where things may stand', () => {
  const hall = { x: 0, y: 0, w: 30, h: 20 };

  it('the hall, and the landmarks on its walls — never as far as a landmark that is way out', () => {
    expect(placeArea({ layout: layout(), tables: [] })).toEqual(hall);
    const door = landmark({ kind: 'entrance', x: 15, y: 20.2, w: 4, h: 0.8 });
    const withDoor = placeArea({ layout: layout({ landmarks: [door] }), tables: [] });
    expect(withDoor).toMatchObject({ x: 0, y: 0, w: 30 });
    expect(withDoor.h).toBeCloseTo(20.6);
    const far = landmark({ x: 70, y: 60 });
    expect(placeArea({ layout: layout({ landmarks: [far] }), tables: [] })).toEqual(hall);
    expect(landmarkArea({ layout: layout({ landmarks: [far] }), tables: [] })).toEqual({
      x: -1,
      y: -1,
      w: 32,
      h: 22,
    });
  });

  it('a table outside doesn’t widen it, and 40 tables fit the hall as it is', () => {
    const stray = table({ id: 's', x: 59, y: 18 });
    expect(placeArea({ layout: layout(), tables: [stray] })).toEqual(hall);
    const forty = Array.from({ length: 40 }, (_, i) => table({ id: `t${i}` }));
    expect(hallArea({ layout: layout(), tables: forty })).toEqual(hall);
  });

  it('grows evenly, and only so far, when the hall can’t hold its tables', () => {
    const many = (n: number, over: Partial<SeatingTable> = {}) =>
      hallArea({
        layout: layout(),
        tables: Array.from({ length: n }, (_, i) => table({ id: `t${i}`, ...over })),
      });
    const a = many(150);
    expect(a.x).toBeLessThan(0);
    expect(a.w / a.h).toBeCloseTo(1.5, 1);
    expect(a.x + a.w / 2).toBeCloseTo(15, 1);
    expect(a.y + a.h / 2).toBeCloseTo(10, 1);
    expect(many(300).w).toBeGreaterThan(a.w);
    expect(many(300, { w: 50, h: 50 }).w).toBeLessThanOrEqual(120.1);
  });

  it('keeps a table’s whole top inside; one too big for the hall stands in the middle', () => {
    expect(keepInside(table({ x: 59, y: -4 }), hall)).toEqual({ x: 29.1, y: 0.9 });
    expect(keepInside(table({ x: 12, y: 7 }), hall)).toEqual({ x: 12, y: 7 });
    const long = table({ shape: 'knights', w: 6, h: 1, x: 1, y: 10 });
    expect(keepInside(long, hall)).toEqual({ x: 3, y: 10 });
    // turned a quarter it is narrow, and may stand closer to the side wall
    expect(keepInside({ ...long, rotation: 90 }, hall)).toEqual({ x: 1, y: 10 });
    expect(keepInside(table({ shape: 'rect', w: 40, h: 1, x: 3, y: 30 }), hall)).toEqual({ x: 15, y: 19.5 });
    expect(isInside(table({ shape: 'rect', w: 40, h: 1, x: 15, y: 19.5 }), hall)).toBe(true);
    expect(isInside(table({ x: 29.1, y: 19.1 }), hall)).toBe(true);
    expect(isInside(table({ x: 29.3, y: 19.1 }), hall)).toBe(false);
  });

  it('a free spot is always in the hall, also for a table by its walls and in a full one', () => {
    const size = { w: 1.8, h: 1.8 };
    const small = { x: 0, y: 0, w: 5, h: 2 };
    // the middle taken: the spiral's points don't fit, the ones against the walls do
    const spot = freeSpot({ x: 2.5, y: 1 }, size, [{ x: 0, y: 0, w: 2.5, h: 2 }], 0.5, small);
    expect(spot.x - 0.9).toBeGreaterThanOrEqual(2.5);
    expect(spot.x + 0.9).toBeLessThanOrEqual(5);
    const full = freeSpot({ x: 90, y: 90 }, size, [small], 0.5, small);
    expect(isInside({ ...table(), ...full }, small)).toBe(true);
    // a hall narrower than the table: in the middle of it
    expect(freeSpot({ x: 0, y: 9 }, { w: 6, h: 1 }, [], 0.5, { x: 0, y: 0, w: 5, h: 20 }).x).toBe(2.5);
  });
});

describe('a drag', () => {
  const a = table({ id: 'a', x: 5, y: 5 });
  const b = table({ id: 'b', number: 2, x: 9.2, y: 6 });
  const stray = table({ id: 's', number: 3, x: 59, y: 18 });
  const plan = { layout: layout(), tables: [a, b, stray] };
  const from = (...list: SeatingTable[]) => new Map(list.map((t) => [t.id, { x: t.x, y: t.y }]));

  it('stops at the walls', () => {
    expect(moveTogether(plan, from(a), { x: 500, y: -500 }).get('a')).toEqual({ x: 29.1, y: 0.9 });
    expect(moveTogether(plan, from(a), { x: -500, y: 500 }).get('a')).toEqual({ x: 0.9, y: 19.1 });
    expect(moveTogether(plan, from(a), { x: 1.2, y: 0 }).get('a')).toEqual({ x: 6.2, y: 5 });
  });

  it('with the grid, the one under the pointer lands on it and the others keep their distance', () => {
    const to = moveTogether(plan, from(a, b), { x: 1.2, y: 1.3 }, { grid: 0.5, lead: 'b' });
    expect(to.get('b')).toEqual({ x: 10.5, y: 7.5 });
    expect(to.get('a')).toEqual({ x: 6.3, y: 6.5 });
  });

  it('a group stops together when the first of them reaches a wall', () => {
    const to = moveTogether(plan, from(a, b), { x: 500, y: 0 });
    expect(to.get('b')).toEqual({ x: 29.1, y: 6 });
    expect(to.get('a')!.x).toBeCloseTo(24.9);
  });

  it('one that starts outside comes in, and doesn’t hold the others back', () => {
    expect(moveTogether(plan, from(stray), { x: -5, y: 0 }).get('s')).toEqual({ x: 29.1, y: 18 });
    expect(moveTogether(plan, from(stray), { x: -40, y: -8 }).get('s')).toEqual({ x: 19, y: 10 });
    const to = moveTogether(plan, from(a, stray), { x: 2, y: 0 });
    expect(to.get('a')).toEqual({ x: 7, y: 5 });
    expect(to.get('s')).toEqual({ x: 29.1, y: 18 });
  });

  it('a landmark reaches a little past the walls (a door), and not further with every push', () => {
    let door = landmark({ id: 'd', kind: 'entrance', x: 15, y: 19.6, w: 4, h: 0.8 });
    for (let i = 0; i < 20; i++) {
      const now = { layout: layout({ landmarks: [door] }), tables: [] };
      const to = moveTogether(now, new Map([['d', { x: door.x, y: door.y }]]), { x: 0, y: 3 });
      door = { ...door, ...to.get('d')! };
    }
    expect(door.y).toBeCloseTo(20.6);
  });
});

describe('the view', () => {
  it('maps world to screen and back', () => {
    const v = { scale: 20, tx: 100, ty: 50 };
    expect(toScreen(v, { x: 2, y: 3 })).toEqual({ x: 140, y: 110 });
    expect(toWorld(v, { x: 140, y: 110 })).toEqual({ x: 2, y: 3 });
  });

  it('zooms around the pointer: the point under it stays put', () => {
    const v = { scale: 20, tx: 100, ty: 50 };
    const at = { x: 300, y: 200 };
    const before = toWorld(v, at);
    const z = zoomAt(v, 2, at);
    expect(z.scale).toBe(40);
    const after = toWorld(z, at);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    // clamped
    expect(zoomAt(v, 1e6, at).scale).toBe(400);
  });

  it('fits a box in the viewport, centered', () => {
    const v = fitView({ x: 0, y: 0, w: 30, h: 20 }, 648, 448, 24);
    expect(v.scale).toBe(20);
    expect(toScreen(v, { x: 15, y: 10 })).toEqual({ x: 324, y: 224 });
  });

  it('pinch: fingers apart zoom in around their middle; moving together pans', () => {
    const v = { scale: 10, tx: 0, ty: 0 };
    const z = pinch(v, { x: 100, y: 100 }, { x: 200, y: 100 }, { x: 50, y: 100 }, { x: 250, y: 100 });
    expect(z.scale).toBe(20);
    expect(toWorld(z, { x: 150, y: 100 })).toEqual(toWorld(v, { x: 150, y: 100 }));
    const p = pinch(v, { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 10, y: 5 }, { x: 110, y: 5 });
    expect(p).toEqual({ scale: 10, tx: 10, ty: 5 });
  });

  it('zooms out only to about half the size at which everything fits', () => {
    const content = { x: 0, y: 0, w: 30, h: 20 };
    const min = furthest(content, 648, 448);
    expect(min).toBe(10);
    const at = { x: 324, y: 224 };
    let v = fitView(content, 648, 448);
    for (let i = 0; i < 50; i++) v = zoomAt(v, 0.8, at, min);
    expect(v.scale).toBe(10);
    // a view that is further out already isn't thrown closer
    expect(zoomAt({ scale: 6, tx: 0, ty: 0 }, 0.9, at, min).scale).toBe(6);
    expect(pinch(v, { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 0 }, { x: 5, y: 0 }, min).scale).toBe(10);
  });

  it('a mouse’s notch zooms as always; one hard swipe on a touchpad no more than a little over it', () => {
    expect(wheelFactor(100, false)).toBeCloseTo(Math.exp(-0.15));
    expect(wheelFactor(-100, false)).toBeCloseTo(Math.exp(0.15));
    expect(wheelFactor(5000, false)).toBeCloseTo(Math.exp(-0.2));
    expect(wheelFactor(-5000, true)).toBeCloseTo(Math.exp(0.2));
    expect(wheelFactor(4, true)).toBeCloseTo(Math.exp(-0.04));
  });

  it('something of the hall is always in view, and a view that shows it isn’t touched', () => {
    const content = { x: 0, y: 0, w: 30, h: 20 };
    const v = { scale: 20, tx: 100, ty: 50 };
    expect(holdView(v, content, 700, 500)).toBe(v);
    const far = holdView({ scale: 20, tx: 9000, ty: -9000 }, content, 700, 500);
    // a fifth of the view: 140 px across, 100 px down
    expect(far).toEqual({ scale: 20, tx: 560, ty: -300 });
    // a map not on the screen (a phone's guest list): nothing to hold
    expect(holdView(v, content, 0, 0)).toBe(v);
  });

  it('moves the shortest way into a part of the view; what is bigger fills it', () => {
    const room = { x: 10, y: 10, w: 100, h: 100 };
    expect(moveInto({ x: 20, y: 20, w: 30, h: 30 }, room)).toEqual({ x: 0, y: 0 });
    expect(moveInto({ x: -40, y: 95, w: 30, h: 30 }, room)).toEqual({ x: 50, y: -15 });
    expect(moveInto({ x: -50, y: 40, w: 300, h: 10 }, room)).toEqual({ x: 0, y: 0 });
    expect(moveInto({ x: 60, y: 40, w: 300, h: 10 }, room)).toEqual({ x: -50, y: 0 });
  });

  it('a pointer past the map’s edge counts at the edge', () => {
    expect(pointInView({ x: 900, y: -30 }, 700, 500)).toEqual({ x: 692, y: 8 });
    expect(pointInView({ x: 90, y: 30 }, 700, 500)).toEqual({ x: 90, y: 30 });
    expect(pointInView({ x: 90, y: 30 }, 0, 0)).toEqual({ x: 90, y: 30 });
    expect(boxOnScreen({ scale: 10, tx: 5, ty: 5 }, bodyOf(table()))).toEqual({ x: 46, y: 46, w: 18, h: 18 });
  });
});
