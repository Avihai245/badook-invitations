import {
  bodyOf,
  bounds,
  distanceToRect,
  freeSpot,
  hallArea,
  isInside,
  placeArea,
  snapPoint,
  type Point,
  type Rect,
} from './geometry';
import type { Landmark, LandmarkKind, Plan, SeatingTable } from './model';
import { moveItems } from './plan';

/**
 * Moving a table in words ("put table 10 next to table 11"): where it goes, or why it can't. Shared by
 * "write what to change" (arrange.ts) and the agent's tool, so both move a table to the same place.
 * Pure. A table only goes where there is room to walk, inside the hall and near what was asked: when
 * there is no such place it stays, and the reason is said, instead of landing somewhere else.
 */

/** The sides of a table or a landmark on the map as it is drawn (the same in Hebrew: right is right). */
export const SIDES = ['right', 'left', 'above', 'below'] as const;
export type Side = (typeof SIDES)[number];

/** "Next to": at most this far between the two edges, meters. */
export const NEAR_EDGE_M = 2.5;
/** What freeSpot keeps clear around a new table (its own chairs), meters. */
const CLEAR = 0.6;
/** The distance aimed at, edge to edge: both tables' chairs and a way between them; a landmark has no chairs. */
const TABLE_GAP = 1.6;
const MARK_GAP = 1.2;
/** A table that grew is moved aside this far at most: farther than that it would seem to vanish. */
const MAX_SHIFT_M = 4;
const EPS = 0.01;

type Item = Pick<SeatingTable, 'x' | 'y' | 'w' | 'h' | 'rotation'> & Partial<Pick<SeatingTable, 'shape'>>;
const isRound = (i: Item) => i.shape === 'round';

const boxGap = (a: Rect, b: Rect) =>
  Math.hypot(
    Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w), 0),
    Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h), 0),
  );

/** The distance between two items' edges, meters (0: they touch or overlap). */
export function edgeGap(a: Item, b: Item): number {
  if (isRound(a) && isRound(b)) return Math.max(0, Math.hypot(a.x - b.x, a.y - b.y) - (a.w + b.w) / 2);
  if (isRound(a)) return Math.max(0, distanceToRect(a, b) - a.w / 2);
  if (isRound(b)) return Math.max(0, distanceToRect(b, a) - b.w / 2);
  return boxGap(bodyOf(a), bodyOf(b));
}

/** Whether a table stands inside the hall. */
export const inHall = (plan: Plan, item: Item): boolean => isInside(item, placeArea(plan));

/** Whether two items stand on each other — with their chairs, or (`chairs` false) their tops alone. */
export function clash(a: Item, b: Item, chairs = true): boolean {
  const box = chairs ? bounds : bodyOf;
  if (isRound(a) && isRound(b)) return Math.hypot(a.x - b.x, a.y - b.y) < (box(a).w + box(b).w) / 2 - EPS;
  const p = box(a);
  const q = box(b);
  return p.x + p.w > q.x + EPS && q.x + q.w > p.x + EPS && p.y + p.h > q.y + EPS && q.y + q.h > p.y + EPS;
}

/** Everything on the map but these. */
export const others = (plan: Plan, ...ids: (string | undefined)[]): (SeatingTable | Landmark)[] =>
  [...plan.tables, ...plan.layout.landmarks].filter((i) => !ids.includes(i.id));

/** Whether `item` stands on that side of `anchor`, facing it. */
function onSide(item: Item, anchor: Item, side: Side): boolean {
  const b = bodyOf(item);
  const a = bodyOf(anchor);
  const level = b.y < a.y + a.h && b.y + b.h > a.y;
  const inLine = b.x < a.x + a.w && b.x + b.w > a.x;
  if (side === 'right') return level && b.x >= a.x + a.w - EPS;
  if (side === 'left') return level && b.x + b.w <= a.x + EPS;
  if (side === 'above') return inLine && b.y + b.h <= a.y + EPS;
  return inLine && b.y >= a.y + a.h - EPS;
}

/**
 * A free place beside `anchor` for `item` (its id, when it is on the map already, isn't in its own
 * way): facing the anchor, with room to walk around it, inside the hall. On `side` when one is asked;
 * otherwise the side nearest to where the item is now. null: there is none.
 */
export function placeBeside(
  plan: Plan,
  item: Item & { id?: string },
  anchor: Item,
  side: Side | null = null,
): Point | null {
  const own = bodyOf(item);
  const a = bodyOf(anchor);
  const middle = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
  const taken = others(plan, item.id).map((i) => bounds(i));
  const grid = plan.layout.gridM;
  const step = Math.max(grid, 0.5);
  const gap = anchor.shape ? TABLE_GAP : MARK_GAP;
  const near = (p: Point) => edgeGap({ ...item, x: p.x, y: p.y }, anchor) <= NEAR_EDGE_M + EPS;
  const free = (p: Point) => {
    const w = own.w + 2 * CLEAR;
    const h = own.h + 2 * CLEAR;
    const r = { x: p.x - w / 2, y: p.y - h / 2, w, h };
    return taken.every((t) => r.x + r.w <= t.x || t.x + t.w <= r.x || r.y + r.h <= t.y || t.y + t.h <= r.y);
  };

  // the places facing each side, the best first: straight across from the middle, then along the edge
  const spots: { p: Point; rank: number }[] = [];
  for (const s of side ? [side] : SIDES) {
    const across = s === 'right' || s === 'left';
    const away = s === 'right' || s === 'below' ? 1 : -1;
    const reach = (across ? a.h : a.w) / 2;
    for (let along = 0; along <= reach + EPS; along += step)
      for (const sign of along ? [1, -1] : [1])
        for (const g of [gap, gap + 0.5, gap - 0.4]) {
          const out = away * ((across ? a.w + own.w : a.h + own.h) / 2 + g);
          const p = snapPoint(
            across
              ? { x: middle.x + out, y: middle.y + sign * along }
              : { x: middle.x + sign * along, y: middle.y + out },
            grid,
          );
          const from = Math.hypot(p.x - item.x, p.y - item.y);
          if (near(p)) spots.push({ p, rank: along + Math.abs(g - gap) + from * 0.01 });
        }
  }
  spots.sort((x, y) => x.rank - y.rank);
  // inside the walls first; beside a landmark drawn outside them, there
  for (const area of [hallArea(plan), placeArea(plan)]) {
    const found = spots.find(({ p }) => isInside({ ...item, x: p.x, y: p.y }, area) && free(p));
    if (found) return found.p;
  }
  if (side) return null;
  // no place facing it: the nearest free one, if that is still beside it
  const spot = freeSpot(middle, { w: own.w, h: own.h }, taken, grid, placeArea(plan));
  return free(spot) && near(spot) ? spot : null;
}

/** The landmarks of a kind, the nearest to a point first. */
export const landmarksOf = (plan: Plan, kind: LandmarkKind, from: Point | null = null): Landmark[] => {
  const marks = plan.layout.landmarks.filter((m) => m.kind === kind);
  return from
    ? marks.sort((a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y))
    : marks;
};

/** Where a table is asked to go: beside a table (its id) or a landmark, or to another table's place. */
export type MoveTo =
  { table: string; side?: Side | null } | { landmark: LandmarkKind; side?: Side | null } | { swap: string };

export type MoveResult =
  | { ok: true; plan: Plan }
  /** `same`: it is there already; `no_room`: no free place there (or one table doesn't fit in the other's) */
  | { ok: false; reason: 'same' | 'no_room' | 'no_landmark' };

/** Moves a table beside another one or a landmark, or swaps two tables' places. */
export function moveTable(plan: Plan, id: string, to: MoveTo): MoveResult {
  const table = plan.tables.find((t) => t.id === id);
  if (!table) return { ok: false, reason: 'same' };
  if ('swap' in to) return swapTables(plan, table, to.swap);

  const side = to.side ?? null;
  let anchors: Item[];
  if ('table' in to) anchors = plan.tables.filter((t) => t.id === to.table && t.id !== id);
  else {
    anchors = landmarksOf(plan, to.landmark, table);
    if (!anchors.length) return { ok: false, reason: 'no_landmark' };
  }
  if (!anchors.length) return { ok: false, reason: 'same' };
  // there already — unless it stands outside the hall or on something, and has to come out of it
  const stands = inHall(plan, table) && !others(plan, id).some((o) => clash(table, o, false));
  if (stands && anchors.some((a) => edgeGap(table, a) <= NEAR_EDGE_M && (!side || onSide(table, a, side))))
    return { ok: false, reason: 'same' };
  for (const anchor of anchors) {
    const p = placeBeside(plan, table, anchor, side);
    if (p) return { ok: true, plan: moveItems(plan, new Map([[id, p]])) };
  }
  return { ok: false, reason: 'no_room' };
}

function swapTables(plan: Plan, a: SeatingTable, otherId: string): MoveResult {
  const b = plan.tables.find((t) => t.id === otherId);
  if (!b || b.id === a.id || (a.x === b.x && a.y === b.y)) return { ok: false, reason: 'same' };
  const newA = { ...a, x: b.x, y: b.y };
  const newB = { ...b, x: a.x, y: a.y };
  const rest = others(plan, a.id, b.id);
  // what already stood close to a place may stay so: two tables of one size always swap
  const worse = (now: Item, before: Item) => rest.some((o) => clash(now, o) && !clash(before, o));
  if (
    !inHall(plan, newA) ||
    !inHall(plan, newB) ||
    worse(newA, b) ||
    worse(newB, a) ||
    (clash(newA, newB) && !clash(a, b))
  )
    return { ok: false, reason: 'no_room' };
  return {
    ok: true,
    plan: moveItems(
      plan,
      new Map([
        [a.id, { x: b.x, y: b.y }],
        [b.id, { x: a.x, y: a.y }],
      ]),
    ),
  };
}

/**
 * After a table's shape or seats changed (from `before`): where its new size stands on a neighbour, or
 * leaves the hall, it moves to the nearest free place — or stays, when that is not close by.
 */
export function settleTable(
  before: Plan,
  plan: Plan,
  id: string,
): { plan: Plan; state: 'fine' | 'shifted' | 'crowded' } {
  const table = plan.tables.find((t) => t.id === id);
  if (!table) return { plan, state: 'fine' };
  const was = new Map(
    [...before.tables, ...before.layout.landmarks].map((i): [string, SeatingTable | Landmark] => [i.id, i]),
  );
  const old = was.get(id);
  // tables the host put close together on purpose are left alone: only what the change brought counts
  const crowded = others(plan, id).some((o) => {
    const then = was.get(o.id);
    return clash(table, o) && !(old && then && clash(old, then));
  });
  const left = !inHall(plan, table) && (!old || inHall(before, old));
  if (!crowded && !left) return { plan, state: 'fine' };
  const box = bodyOf(table);
  const taken = others(plan, id).map((i) => bounds(i));
  const spot = freeSpot(table, { w: box.w, h: box.h }, taken, plan.layout.gridM, placeArea(plan));
  const moved = { ...table, x: spot.x, y: spot.y };
  if (
    Math.hypot(spot.x - table.x, spot.y - table.y) > MAX_SHIFT_M ||
    !inHall(plan, moved) ||
    others(plan, id).some((o) => clash(moved, o))
  )
    return { plan, state: 'crowded' };
  return { plan: moveItems(plan, new Map([[id, spot]])), state: 'shifted' };
}
