import { moveInto, type Point, type Rect } from './geometry';

/**
 * Where a picked table's (or landmark's) panel opens over the map: on the side that leaves it in
 * sight, so the map itself stays still. Pure, in pixels from the map's top left corner. Unit-tested in
 * tests/unit/seating-panel.test.ts.
 */

export type Side = 'left' | 'right';

/** The panel as it opens: along the bottom (`sheet`), or down one side of the map. */
export interface PanelPlace {
  sheet: boolean;
  side: Side;
  /** its width, and how far from the map's edge it is on each side (what floats there stays clear) */
  width: number;
  inset: Record<Side, number>;
}

/** Between the panel and the map's bottom edge, and between the panel and the item, px */
const EDGE = 12;
const GAP = 8;
/** A map narrower than this has no side to spare: the panel lies along its bottom, as on a phone. */
const NARROW = 480;
/** With less than this, the panel is a little narrower, so a table in the middle still shows beside it. */
const ROOMY = 760;
const WIDTH = 330;
const WIDTH_TIGHT = 288;

/** The panel's shape for the space there is (a phone's screen: along the bottom). */
export const panelShape = (map: { w: number }, phone: boolean): { sheet: boolean; width: number } => ({
  sheet: phone || map.w < NARROW,
  width: map.w < ROOMY ? WIDTH_TIGHT : WIDTH,
});

const crosses = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The part of the map the panel takes: up to the map's edge (nobody looks at the strip beside it). */
function covered(map: { w: number; h: number }, height: number, p: PanelPlace, side: Side): Rect {
  const h = Math.min(map.h, height + EDGE);
  if (p.sheet) return { x: 0, y: map.h - h, w: map.w, h };
  const w = Math.min(map.w, p.width + p.inset[side]);
  return { x: side === 'left' ? 0 : map.w - w, y: map.h - h, w, h };
}

/** What is left of the map beside the panel and above it, with a little air. */
function free(map: { w: number; h: number }, taken: Rect): Rect[] {
  const air = (x: number, y: number, w: number, h: number): Rect => ({
    x: x + GAP,
    y: y + GAP,
    w: w - 2 * GAP,
    h: h - 2 * GAP,
  });
  return [
    air(taken.x + taken.w, 0, map.w - taken.x - taken.w, map.h),
    air(0, 0, taken.x, map.h),
    air(0, 0, map.w, taken.y),
  ].filter((r) => r.w > 0 && r.h > 0);
}

const inSight = (box: Rect, room: Rect) => {
  const w = Math.min(box.x + box.w, room.x + room.w) - Math.max(box.x, room.x);
  const h = Math.min(box.y + box.h, room.y + room.h) - Math.max(box.y, room.y);
  return w > 0 && h > 0 ? (w * h) / (box.w * box.h) : 0;
};

/**
 * The side for the panel (`height`: as it is on the screen), and how far the map has to move. The side
 * it has is kept while the item shows beside it, else the other one is taken. Only when the item would
 * be covered on both (or by the panel along the bottom), or is out of the map, does the map move: the
 * shortest way to where it shows whole — or as much of it as can.
 */
export function placePanel(
  item: Rect,
  map: { w: number; h: number },
  height: number,
  place: PanelPlace,
): { side: Side; by: Point } {
  const still = { x: 0, y: 0 };
  const sides: Side[] = place.sheet
    ? [place.side]
    : place.side === 'left'
      ? ['left', 'right']
      : ['right', 'left'];
  const middle = { x: item.x + item.w / 2, y: item.y + item.h / 2 };
  const onMap = middle.x >= 0 && middle.y >= 0 && middle.x <= map.w && middle.y <= map.h;
  if (onMap)
    for (const side of sides)
      if (!crosses(item, covered(map, height, place, side))) return { side, by: still };
  let best: { side: Side; by: Point; seen: number; far: number } | null = null;
  for (const side of sides)
    for (const room of free(map, covered(map, height, place, side))) {
      const by = moveInto(item, room);
      const seen = inSight({ ...item, x: item.x + by.x, y: item.y + by.y }, room);
      const far = Math.hypot(by.x, by.y);
      if (!best || seen > best.seen + 0.01 || (seen > best.seen - 0.01 && far < best.far))
        best = { side, by, seen, far };
    }
  return best ? { side: best.side, by: best.by } : { side: place.side, by: still };
}
