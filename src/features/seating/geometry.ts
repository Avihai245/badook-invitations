import {
  LIMITS,
  type Landmark,
  type LandmarkKind,
  type Layout,
  type Plan,
  type PrefZone,
  type SeatingTable,
  type TableShape,
} from './model';

/**
 * Seating geometry — pure, in meters (x right, y down; rotation in degrees clockwise, as SVG draws it).
 * Unit-tested in tests/unit/seating-geometry.test.ts.
 */

export interface Point {
  x: number;
  y: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const round1 = (v: number) => Math.round(v * 10) / 10;

/** A seat's share of a table's edge (a chair and elbow room), meters. */
export const SEAT_PITCH = 0.6;
/** How far a chair's center sits from the table's edge, and its radius (drawing only). */
export const CHAIR_OFFSET = 0.32;
export const CHAIR_RADIUS = 0.22;

/** The usual capacity of a new table of each shape. */
export const DEFAULT_CAPACITY: Record<TableShape, number> = { round: 10, square: 8, rect: 8, knights: 20 };

/**
 * A table's size for its shape and seats — what venues use: round tables whose edge gives each seat
 * ~0.56 m (10 seats → 1.8 m, 12 → 2.1 m); square tables with the seats on all four sides (8 → 1.5 m a
 * side); rectangular tables 0.9 m deep with 0.6 m per seat along both long sides (a small one is
 * square); knights (banquet) tables 1 m deep, seats along both long sides.
 */
export function defaultTableSize(shape: TableShape, capacity: number): { w: number; h: number } {
  const n = Math.max(1, Math.round(capacity));
  if (shape === 'round') {
    const d = Math.max(0.8, round1((n * 0.56) / Math.PI));
    return { w: d, h: d };
  }
  if (shape === 'square') {
    const side = Math.max(0.9, round1(Math.ceil(n / 4) * SEAT_PITCH + 0.3));
    return { w: side, h: side };
  }
  if (shape === 'rect') {
    if (n <= 4) return { w: 0.9, h: 0.9 };
    return { w: round1(Math.ceil(n / 2) * SEAT_PITCH), h: 0.9 };
  }
  return { w: round1(Math.max(2, Math.ceil(n / 2) * SEAT_PITCH)), h: 1 };
}

/** Rotates p around the origin by `deg` degrees clockwise (y down). */
export function rotate(p: Point, deg: number): Point {
  if (!deg) return p;
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

/**
 * Where a table's chairs go, relative to its center before rotation: evenly around a round table;
 * evenly on all four sides of a square one (top, then right, bottom, left take the extra seats); along
 * the two long sides of a rectangular one (a small one: one per side); along the long sides only for a
 * knights table.
 */
export function chairPositions(t: Pick<SeatingTable, 'shape' | 'capacity' | 'w' | 'h'>): Point[] {
  const n = Math.max(0, Math.round(t.capacity));
  if (n === 0) return [];
  if (t.shape === 'round') {
    const r = t.w / 2 + CHAIR_OFFSET;
    return Array.from({ length: n }, (_, i) => {
      const a = (2 * Math.PI * i) / n - Math.PI / 2;
      return { x: round2(r * Math.cos(a)), y: round2(r * Math.sin(a)) };
    });
  }
  const hw = t.w / 2;
  const hh = t.h / 2;
  const along = (count: number, y: number): Point[] =>
    Array.from({ length: count }, (_, i) => ({ x: round2(-hw + (t.w * (i + 0.5)) / count), y }));
  if (t.shape === 'square') {
    const per = [0, 1, 2, 3].map((side) => Math.floor(n / 4) + (side < n % 4 ? 1 : 0));
    const down = (count: number, x: number): Point[] =>
      Array.from({ length: count }, (_, i) => ({ x, y: round2(-hh + (t.h * (i + 0.5)) / count) }));
    return [
      ...along(per[0]!, round2(-hh - CHAIR_OFFSET)),
      ...down(per[1]!, round2(hw + CHAIR_OFFSET)),
      ...along(per[2]!, round2(hh + CHAIR_OFFSET)),
      ...down(per[3]!, round2(-hw - CHAIR_OFFSET)),
    ];
  }
  if (t.shape === 'rect' && n <= 4) {
    const sides: Point[] = [
      { x: 0, y: -hh - CHAIR_OFFSET },
      { x: 0, y: hh + CHAIR_OFFSET },
      { x: -hw - CHAIR_OFFSET, y: 0 },
      { x: hw + CHAIR_OFFSET, y: 0 },
    ];
    return sides.slice(0, n);
  }
  const top = Math.ceil(n / 2);
  const bottom = Math.floor(n / 2);
  return [...along(top, round2(-hh - CHAIR_OFFSET)), ...along(bottom, round2(hh + CHAIR_OFFSET))];
}

/** The four corners of a (rotated) rectangle centered at (x, y), in world coordinates. */
export function corners(r: { x: number; y: number; w: number; h: number; rotation: number }): Point[] {
  return [
    { x: -r.w / 2, y: -r.h / 2 },
    { x: r.w / 2, y: -r.h / 2 },
    { x: r.w / 2, y: r.h / 2 },
    { x: -r.w / 2, y: r.h / 2 },
  ].map((p) => {
    const q = rotate(p, r.rotation);
    return { x: r.x + q.x, y: r.y + q.y };
  });
}

/** The axis-aligned box around a table with its chairs (or a landmark). */
export function bounds(item: {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  shape?: TableShape;
}): Rect {
  const pad = item.shape ? CHAIR_OFFSET + CHAIR_RADIUS : 0;
  if (item.shape === 'round') {
    const r = item.w / 2 + pad;
    return { x: item.x - r, y: item.y - r, w: 2 * r, h: 2 * r };
  }
  const pts = corners({ ...item, w: item.w + 2 * pad, h: item.h + 2 * pad });
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export function union(a: Rect | null, b: Rect): Rect {
  if (!a) return b;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** The plan's scale: calibrated, or a typical hall's width assumed across the image. */
export function planScale(layout: Pick<Layout, 'background' | 'metersPerPixel'>): number | null {
  const b = layout.background;
  if (!b?.width) return null;
  return layout.metersPerPixel ?? LIMITS.assumedPlanWidth / b.width;
}

/** The floor plan's size in meters (null: no plan image yet) — it sits at (0, 0). */
export function planSize(
  layout: Pick<Layout, 'background' | 'metersPerPixel'>,
): { w: number; h: number } | null {
  const b = layout.background;
  const s = planScale(layout);
  if (!b?.width || !b.height || !s) return null;
  return { w: b.width * s, h: b.height * s };
}

// ─── where things may stand ──────────────────────────────────────────────────────────────────────

/** How far past the walls a landmark may reach, meters: a door is drawn on the wall, or just outside it. */
export const LANDMARK_MARGIN = 1;
/** Kept free around a table that is put in a free spot: its chairs and a way through, meters. */
const AROUND = 0.6;
/** The share of a floor that tables with their chairs and aisles can really fill. */
const PACKED = 0.6;
/** A room too small for its tables grows at most this many times wider and deeper. */
const MAX_GROWTH = 4;
/** Positions are kept to a centimeter: an edge this close to the wall is on it. */
const EDGE = 0.011;

type Box = { x: number; y: number; w: number; h: number; rotation: number; shape?: TableShape };

const grown = (r: Rect, x: number, y = x): Rect => ({
  x: r.x - x,
  y: r.y - y,
  w: r.w + 2 * x,
  h: r.h + 2 * y,
});
const within = (r: Rect, box: Rect) =>
  r.x >= box.x - EDGE &&
  r.y >= box.y - EDGE &&
  r.x + r.w <= box.x + box.w + EDGE &&
  r.y + r.h <= box.y + box.h + EDGE;
/** The part of `r` inside `box` (null: none). */
function clip(r: Rect, box: Rect): Rect | null {
  const x = Math.max(r.x, box.x);
  const y = Math.max(r.y, box.y);
  const w = Math.min(r.x + r.w, box.x + box.w) - x;
  const h = Math.min(r.y + r.h, box.y + box.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** The space a table's top (its chairs aside: they may touch the wall) or a landmark covers. */
export function bodyOf(item: Box): Rect {
  if (item.shape === 'round') return { x: item.x - item.w / 2, y: item.y - item.w / 2, w: item.w, h: item.w };
  const { x, y, w, h, rotation } = item;
  return bounds({ x, y, w, h, rotation });
}

/**
 * The hall's floor: the plan's image, or the empty room. When it truly can't hold its tables (hundreds
 * of them in the drawn 30×20 m room), it is a larger floor, grown evenly on all sides, so that every
 * table has a place and none is out of reach.
 */
export function hallArea(plan: Pick<Plan, 'layout' | 'tables'>): Rect {
  const size = planSize(plan.layout);
  const hall: Rect = { x: 0, y: 0, w: size?.w ?? LIMITS.roomW, h: size?.h ?? LIMITS.roomH };
  const floor = hall.w * hall.h;
  let marks = 0;
  for (const m of plan.layout.landmarks) {
    const on = clip(bodyOf(m), hall);
    if (on) marks += on.w * on.h;
  }
  let tables = 0;
  for (const t of plan.tables) tables += (t.w + 2 * AROUND) * (t.h + 2 * AROUND);
  const need = (tables / PACKED + Math.min(marks, floor / 2)) / floor;
  if (need <= 1) return hall;
  const by = Math.min(MAX_GROWTH, Math.sqrt(need)) - 1;
  return grown(hall, round2((hall.w * by) / 2), round2((hall.h * by) / 2));
}

/** Where landmarks may stand: the hall and a little past its walls, for the doors in them. */
export const landmarkArea = (plan: Pick<Plan, 'layout' | 'tables'>): Rect =>
  grown(hallArea(plan), LANDMARK_MARGIN);

/**
 * Where tables may stand: the hall and the landmarks marked on its walls. A landmark widens it only as
 * far as landmarks may go, and tables don't widen it at all, so nothing creeps out of the hall.
 */
export function placeArea(plan: Pick<Plan, 'layout' | 'tables'>): Rect {
  const hall = hallArea(plan);
  const reach = grown(hall, LANDMARK_MARGIN);
  let box = hall;
  for (const m of plan.layout.landmarks) {
    const on = clip(bodyOf(m), reach);
    if (on) box = union(box, on);
  }
  return box;
}

/** The nearest place to `item`'s where all of it is inside `area` (too big for it: in the middle). */
export function keepInside(item: Box, area: Rect): Point {
  const b = bodyOf(item);
  const along = (at: number, from: number, size: number, start: number, room: number) =>
    size > room
      ? start + room / 2
      : from < start
        ? at + start - from
        : from + size > start + room
          ? at + start + room - from - size
          : at;
  return {
    x: round2(along(item.x, b.x, b.w, area.x, area.w)),
    y: round2(along(item.y, b.y, b.h, area.y, area.h)),
  };
}

/** Is all of it inside `area`? (Too big for it: is it in the middle?) */
export function isInside(item: Box, area: Rect): boolean {
  if (within(bodyOf(item), area)) return true;
  const p = keepInside(item, area);
  return Math.abs(p.x - item.x) <= EDGE && Math.abs(p.y - item.y) <= EDGE;
}

/**
 * Where a drag, or the arrow keys, take tables and landmarks: all by the same `delta`, so they keep
 * their formation, and only as far as the walls let every one of them go. One that starts outside the
 * hall doesn't hold the others back: it simply comes in. With a `grid`, `lead` (the one under the
 * pointer) lands on it. `origin`: where each stood when the move began.
 */
export function moveTogether(
  plan: Pick<Plan, 'layout' | 'tables'>,
  origin: ReadonlyMap<string, Point>,
  delta: Point,
  { grid = 0, lead = null }: { grid?: number; lead?: string | null } = {},
): Map<string, Point> {
  const tableArea = placeArea(plan);
  const markArea = landmarkArea(plan);
  const items = [
    ...plan.tables.map((t) => ({ item: t as Box & { id: string }, area: tableArea })),
    ...plan.layout.landmarks.map((m) => ({ item: m as Box & { id: string }, area: markArea })),
  ].flatMap(({ item, area }) => {
    const at = origin.get(item.id);
    return at ? [{ id: item.id, item: { ...item, x: at.x, y: at.y }, area }] : [];
  });
  let { x: dx, y: dy } = delta;
  const first = items.find((i) => i.id === lead) ?? items[0];
  if (first && grid > 0) {
    const to = snapPoint({ x: first.item.x + dx, y: first.item.y + dy }, grid);
    dx = to.x - first.item.x;
    dy = to.y - first.item.y;
  }
  const inside = items.map(({ item, area }) => isInside(item, area));
  items.forEach(({ item, area }, i) => {
    if (!inside[i]) return;
    const b = bodyOf(item);
    const room = (d: number, from: number, size: number, start: number, length: number) =>
      size > length ? 0 : Math.min(Math.max(d, start - from), start + length - from - size);
    dx = room(dx, b.x, b.w, area.x, area.w);
    dy = room(dy, b.y, b.h, area.y, area.h);
  });
  return new Map(
    items.map(({ id, item, area }, i) => {
      const to = { x: round2(item.x + dx), y: round2(item.y + dy) };
      return [id, inside[i] ? to : keepInside({ ...item, ...to }, area)];
    }),
  );
}

/** Everything there is to see: the plan (or an empty room), the tables and the landmarks. */
export function contentBounds(plan: Pick<Plan, 'layout' | 'tables'>): Rect {
  const size = planSize(plan.layout);
  let box: Rect = { x: 0, y: 0, w: size?.w ?? LIMITS.roomW, h: size?.h ?? LIMITS.roomH };
  for (const t of plan.tables) box = union(box, bounds(t));
  for (const m of plan.layout.landmarks) box = union(box, bounds(m));
  return box;
}

/** The tables and landmarks with some room around them (null: there are none) — a print without a plan. */
export function itemsBounds(plan: Pick<Plan, 'layout' | 'tables'>, margin = 1.5): Rect | null {
  let box: Rect | null = null;
  for (const t of plan.tables) box = union(box, bounds(t));
  for (const m of plan.layout.landmarks) box = union(box, bounds(m));
  return box && { x: box.x - margin, y: box.y - margin, w: box.w + 2 * margin, h: box.h + 2 * margin };
}

export const snap = (v: number, grid: number) => (grid > 0 ? Math.round(v / grid) * grid : v);
export const snapPoint = (p: Point, grid: number): Point => ({
  x: round2(snap(p.x, grid)),
  y: round2(snap(p.y, grid)),
});
export const clampCoord = (v: number) => Math.min(LIMITS.maxCoord, Math.max(LIMITS.minCoord, round2(v)));
export const normalizeRotation = (deg: number) => ((Math.round(deg) % 360) + 360) % 360;

/** Distance from a point to a (rotated) rectangle: 0 inside it. */
export function distanceToRect(
  p: Point,
  r: { x: number; y: number; w: number; h: number; rotation: number },
): number {
  const q = rotate({ x: p.x - r.x, y: p.y - r.y }, -r.rotation);
  const dx = Math.max(Math.abs(q.x) - r.w / 2, 0);
  const dy = Math.max(Math.abs(q.y) - r.h / 2, 0);
  return Math.hypot(dx, dy);
}

/** Which landmarks count for a zone: the stage, the dance floor, the exits and entrances. */
const ZONE_LANDMARKS: Record<PrefZone, readonly LandmarkKind[]> = {
  stage: ['stage'],
  dance: ['dance'],
  exit: ['exit', 'entrance'],
};
/** "Near": within NEAR_M meters of the table's edge counts fully; by FAR_M it doesn't count at all. */
export const NEAR_M = 2;
export const FAR_M = 12;

/**
 * How near a table is to a zone, 0–1: 1 when the host marked it so; otherwise from the landmarks drawn
 * on the plan — 1 within 2 m of its edge, fading to 0 at 12 m; 0 when there is nothing to measure from.
 */
export function proximity(table: SeatingTable, landmarks: readonly Landmark[], zone: PrefZone): number {
  if (table.zones.includes(zone)) return 1;
  const kinds = ZONE_LANDMARKS[zone];
  let best = Infinity;
  const edge = table.shape === 'round' ? table.w / 2 : Math.min(table.w, table.h) / 2;
  for (const m of landmarks) {
    if (!kinds.includes(m.kind)) continue;
    best = Math.min(best, Math.max(0, distanceToRect(table, m) - edge));
  }
  if (best === Infinity) return 0;
  if (best <= NEAR_M) return 1;
  if (best >= FAR_M) return 0;
  return round2(1 - (best - NEAR_M) / (FAR_M - NEAR_M));
}

// ─── calibration ─────────────────────────────────────────────────────────────────────────────────

/**
 * Calibration: a line drawn on the plan from `a` to `b` (meters at the current scale) is really
 * `meters` long. Returns the plan's new meters-per-pixel, or null for a line too short to measure.
 */
export function calibrate(a: Point, b: Point, meters: number, currentScale: number): number | null {
  const drawn = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(meters > 0) || !(currentScale > 0) || drawn / currentScale < 4) return null;
  return meters / (drawn / currentScale);
}

/**
 * A new scale for the plan keeps everything on the same spot of the image: table positions and the
 * landmarks (drawn over the plan's own stage, bar…) scale with it; tables keep their real size. (A
 * landmark's sides stay within what can be saved and seen: 0.2 to 500 m.)
 */
export function rescalePlan<P extends Pick<Plan, 'tables' | 'layout'>>(plan: P, factor: number): P {
  if (!(factor > 0) || factor === 1) return plan;
  const side = (v: number) => Math.min(500, Math.max(0.2, round2(v * factor)));
  return {
    ...plan,
    tables: plan.tables.map((t) => ({ ...t, x: clampCoord(t.x * factor), y: clampCoord(t.y * factor) })),
    layout: {
      ...plan.layout,
      landmarks: plan.layout.landmarks.map((m) => ({
        ...m,
        x: clampCoord(m.x * factor),
        y: clampCoord(m.y * factor),
        w: side(m.w),
        h: side(m.h),
      })),
    },
  };
}

// ─── the view (zoom and pan) ─────────────────────────────────────────────────────────────────────

/** The canvas view: screen pixels per meter, and the screen position of the world's origin. */
export interface View {
  scale: number;
  tx: number;
  ty: number;
}
export const MIN_SCALE = 2;
export const MAX_SCALE = 400;

export const toScreen = (v: View, p: Point): Point => ({ x: p.x * v.scale + v.tx, y: p.y * v.scale + v.ty });
export const toWorld = (v: View, p: Point): Point => ({
  x: (p.x - v.tx) / v.scale,
  y: (p.y - v.ty) / v.scale,
});

/**
 * Zooms by `factor` keeping the world point under the screen point `at` in place (wheel, pinch), no
 * further out than `min` (a view that is further out already stays there: it isn't thrown closer).
 */
export function zoomAt(v: View, factor: number, at: Point, min = MIN_SCALE): View {
  const scale = Math.min(MAX_SCALE, Math.max(Math.min(min, v.scale), v.scale * factor));
  const f = scale / v.scale;
  return { scale, tx: at.x - (at.x - v.tx) * f, ty: at.y - (at.y - v.ty) * f };
}

/** The view that shows `box` whole in a viewport of `vw` × `vh` pixels, with a margin. */
export function fitView(box: Rect, vw: number, vh: number, margin = 24): View {
  const w = Math.max(1, box.w);
  const h = Math.max(1, box.h);
  const scale = Math.min(
    MAX_SCALE,
    Math.max(MIN_SCALE, Math.min((vw - 2 * margin) / w, (vh - 2 * margin) / h)),
  );
  return { scale, tx: (vw - w * scale) / 2 - box.x * scale, ty: (vh - h * scale) / 2 - box.y * scale };
}

/** A pinch: two pointers moved from (a0, b0) to (a1, b1) — zoom by the change in their distance, pan by
 * the move of their midpoint. */
export function pinch(v: View, a0: Point, b0: Point, a1: Point, b1: Point, min = MIN_SCALE): View {
  const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y);
  const d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
  const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
  const m1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
  const zoomed = d0 > 0 ? zoomAt(v, d1 / d0, m0, min) : v;
  return { ...zoomed, tx: zoomed.tx + m1.x - m0.x, ty: zoomed.ty + m1.y - m0.y };
}

/** How far out the view zooms: about half the size at which everything fits. */
export const furthest = (content: Rect, vw: number, vh: number): number =>
  Math.max(MIN_SCALE, fitView(content, vw, vh).scale / 2);

/** The most one wheel event zooms (as a power of e): a mouse's notch is less, a hard swipe is more. */
const WHEEL_MOST = 0.2;
/** One wheel event's zoom, for `delta` pixels (`pinching`: a trackpad's pinch, in smaller steps). */
export function wheelFactor(delta: number, pinching: boolean): number {
  const by = -delta * (pinching ? 0.01 : 0.0015);
  return Math.exp(Math.min(WHEEL_MOST, Math.max(-WHEEL_MOST, by)));
}

/** The share of the view that always shows something of the hall, and at least this many pixels. */
const IN_VIEW = 0.2;
const IN_VIEW_PX = 80;
/** The view, moved back just enough when the hall and what is in it were about to leave it. */
export function holdView(v: View, content: Rect, vw: number, vh: number): View {
  if (vw <= 0 || vh <= 0) return v;
  const along = (t: number, from: number, size: number, room: number) => {
    const keep = Math.min(size, room, Math.max(IN_VIEW_PX, room * IN_VIEW));
    return Math.min(Math.max(t, keep - from - size), room - keep - from);
  };
  const tx = along(v.tx, content.x * v.scale, content.w * v.scale, vw);
  const ty = along(v.ty, content.y * v.scale, content.h * v.scale, vh);
  return tx === v.tx && ty === v.ty ? v : { ...v, tx, ty };
}

/** The shortest move (pixels) that brings `box` into `room`; one bigger than the room fills it. */
export function moveInto(box: Rect, room: Rect): Point {
  const along = (from: number, size: number, start: number, length: number) => {
    const before = start - from;
    const after = start + length - from - size;
    // (`before` > 0: it sticks out at the start; `after` < 0: at the end)
    if (size <= length) return before > 0 ? before : Math.min(0, after);
    return before < 0 ? before : Math.max(0, after);
  };
  return { x: along(box.x, box.w, room.x, room.w), y: along(box.y, box.h, room.y, room.h) };
}

/** A world box on the screen. */
export const boxOnScreen = (v: View, r: Rect): Rect => ({
  x: r.x * v.scale + v.tx,
  y: r.y * v.scale + v.ty,
  w: r.w * v.scale,
  h: r.h * v.scale,
});

/** A pointer that left the map (it stays captured while pressed) counts at the map's edge. */
export const pointInView = (p: Point, vw: number, vh: number, edge = 8): Point =>
  vw <= 2 * edge || vh <= 2 * edge
    ? p
    : { x: Math.min(Math.max(p.x, edge), vw - edge), y: Math.min(Math.max(p.y, edge), vh - edge) };

/**
 * A free spot for a table near `near`: the first place along a spiral that doesn't overlap, then any
 * place at all. With `within` (the hall and what is in it) it is always inside it: when there is no
 * room for the chairs any more it stands closer to the others, and in a hall with no gap left, on top
 * of them — in sight, to be moved by hand.
 */
export function freeSpot(
  near: Point,
  size: { w: number; h: number },
  taken: readonly Rect[],
  grid: number,
  within: Rect | null = null,
): Point {
  const step = Math.max(grid, 0.5);
  const fits = (p: Point, around = AROUND) => {
    const r = grown({ x: p.x - size.w / 2, y: p.y - size.h / 2, w: size.w, h: size.h }, around);
    return taken.every((t) => r.x + r.w <= t.x || t.x + t.w <= r.x || r.y + r.h <= t.y || t.y + t.h <= r.y);
  };
  // where its center may be: inside the walls, or their middle for a table wider than the hall
  const range = (start: number, room: number, own: number): [number, number] =>
    own > room ? [start + room / 2, start + room / 2] : [start + own / 2, start + room - own / 2];
  const [x0, x1] = within ? range(within.x, within.w, size.w) : [0, Infinity];
  const [y0, y1] = within ? range(within.y, within.h, size.h) : [0, Infinity];
  const inside = (p: Point) => p.x >= x0 - 1e-6 && p.x <= x1 + 1e-6 && p.y >= y0 - 1e-6 && p.y <= y1 + 1e-6;
  // what the host is looking at, brought inside the walls
  const from = within
    ? { x: Math.min(Math.max(near.x, x0), x1), y: Math.min(Math.max(near.y, y0), y1) }
    : near;
  const start = snapPoint(from, grid);
  if ((!within || inside(start)) && fits(start)) return start;
  for (let ring = 1; ring < 60; ring++) {
    for (let i = 0; i < ring * 8; i++) {
      const a = (2 * Math.PI * i) / (ring * 8);
      const p = snapPoint(
        { x: start.x + Math.cos(a) * ring * step * 2, y: start.y + Math.sin(a) * ring * step * 2 },
        grid,
      );
      if (inside(p) && fits(p)) return p;
    }
  }
  if (!within) return start;
  // the spiral skips places, and never tries the ones against a wall that is off the grid
  const stops = (a: number, b: number) => {
    const list = [a];
    for (let v = Math.ceil(a / step) * step; v < b; v += step) if (v > a) list.push(v);
    if (b > a) list.push(b);
    return list;
  };
  const all = stops(x0, x1)
    .flatMap((x) => stops(y0, y1).map((y) => ({ x: round2(x), y: round2(y) })))
    .sort((a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y));
  return all.find((p) => fits(p)) ?? all.find((p) => fits(p, 0)) ?? { x: round2(from.x), y: round2(from.y) };
}
