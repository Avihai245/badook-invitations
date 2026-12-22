'use client';

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
} from 'react';
import { useUi } from '@/lib/i18n/client';
import {
  bounds as boundsOf,
  boxOnScreen,
  contentBounds,
  fitView,
  furthest,
  hallArea,
  holdView,
  isInside,
  moveInto,
  moveTogether,
  pinch,
  planSize,
  pointInView,
  toWorld,
  wheelFactor,
  zoomAt,
  type Point,
  type Rect,
  type View,
} from '../geometry';
import type { Landmark, Plan, SeatingTable } from '../model';
import { LandmarkGlyph, TableGlyph } from './glyphs';

/** What the toolbar asks the canvas to do. */
export interface CanvasControls {
  zoom(factor: number): void;
  fit(): void;
  /** the world point in the middle of the view (where a new table goes) */
  center(): Point;
  /** brings a world point into the middle of the view (a table picked in the guest list) */
  reveal(p: Point): void;
  /** where a table (with its chairs) or a landmark is on the map (pixels from its top left corner) */
  boxOf(item: SeatingTable | Landmark): Rect;
  /** moves the map by so many pixels, to show something beside its panel (`settle` takes it back) */
  panBy(dx: number, dy: number): void;
  /** nothing is picked any more: the map goes back to the whole hall, if that is where it moved from */
  settle(): void;
  /** a finger or the mouse is down on the map */
  busy(): boolean;
}

type Gesture =
  | {
      kind: 'drag';
      pointerId: number;
      start: Point;
      /** the spot of the hall that was pressed: it stays under the pointer */
      grip: Point;
      /** the table or landmark that was pressed, and where each one that moves with it stood */
      lead: string;
      origin: Map<string, Point>;
      /** a Shift-press on a picked one: unpicked when the press ends without a move */
      unpick: boolean;
      moved: boolean;
    }
  | { kind: 'pan'; pointerId: number; start: Point; view: View; moved: boolean }
  | { kind: 'pinch'; a: Point; b: Point; view: View }
  | { kind: 'calibrate'; pointerId: number; a: Point; b: Point };

const DRAG_THRESHOLD = 4;
/** Kept between the map's edge and a table brought back into view by the keyboard, px */
const VIEW_GAP = 12;
/** The two presses of a double click: this quick (ms) and this close (px; a finger: three times) */
const DOUBLE_MS = 500;
const DOUBLE_PX = 8;

/**
 * The seating map (SVG, meters): the floor plan under a grid, the landmarks and the tables. Mouse:
 * drag a table to move it (it follows the pointer and stops at the hall's walls), drag the floor to
 * pan, the wheel zooms. Touch: tap a table to pick it, then drag it; one finger on the floor pans, two
 * fingers pinch. Keyboard: Tab to a table, arrows move it (Shift: bigger steps), R rotates, Delete
 * removes, Enter seats guests there. A family dragged from the guest list shows whether it fits the
 * table under the pointer (`dropTarget`).
 */
export function SeatingCanvas({
  plan,
  occupancy,
  planUrl,
  selection,
  snap,
  dropTarget,
  calibrating,
  controls,
  onSelect,
  onMove,
  onNudge,
  onRotate,
  onDelete,
  onOpenTable,
  onCalibrated,
  onPress,
  onResized,
}: {
  plan: Plan;
  occupancy: ReadonlyMap<string, number>;
  planUrl: string | null;
  selection: readonly string[];
  snap: boolean;
  dropTarget: { tableId: string; ok: boolean } | null;
  calibrating: boolean;
  controls: Ref<CanvasControls>;
  onSelect(ids: string[]): void;
  onMove(moves: Map<string, Point>): void;
  onNudge(ids: readonly string[], dx: number, dy: number): void;
  onRotate(ids: readonly string[], degrees: number): void;
  onDelete(ids: readonly string[]): void;
  onOpenTable(id: string): void;
  onCalibrated(a: Point, b: Point): void;
  /** a finger or the mouse went down on the map (true), and the last one is up again (false) */
  onPress?(down: boolean): void;
  /** the map's size on the screen changed, and what it shows with it */
  onResized?(): void;
}) {
  const { t, fmt: f } = useUi();
  const s = t.seating;
  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setViewState] = useState<View>({ scale: 20, tx: 0, ty: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  // true while the view is the fitted one: a new size fits again; once the host zooms or pans, a new
  // size keeps what they were looking at in the middle
  const asFitted = useRef(true);
  // …and it moved a little by itself since, so that a picked table shows beside its panel: still the
  // fitted one as far as the host is concerned, and it goes back once the panel is gone (settle)
  const aside = useRef(false);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const onPressRef = useRef(onPress);
  onPressRef.current = onPress;
  /** a pointer went up, or was lost: true when it was down (a press ends once) */
  const lift = (pointerId: number): boolean => {
    if (!pointers.current.delete(pointerId)) return false;
    if (pointers.current.size === 0) onPressRef.current?.(false);
    return true;
  };
  const [preview, setPreviewState] = useState<Map<string, Point> | null>(null);
  // the latest drag positions for the pointer's release (state lags a render behind)
  const previewRef = useRef<Map<string, Point> | null>(null);
  const setPreview = (next: Map<string, Point> | null) => {
    previewRef.current = next;
    setPreviewState(next);
  };
  const [line, setLine] = useState<{ a: Point; b: Point } | null>(null);
  const selected = useMemo(() => new Set(selection), [selection]);

  // A double click opens its table even when the first click moved things: it picks the table, whose
  // panel opens on the map, and when it would cover the table the map moves a little (SeatingScreen).
  // The second press then lands on the panel or on the floor: it still belongs to the table the first
  // one was on, and presses nothing that is there now (a button of the panel; the floor's "unpick").
  const firstPress = useRef<{ id: string; x: number; y: number; at: number } | null>(null);
  // the table of the press just made, when it was the second of a double click
  const secondOf = useRef<string | null>(null);
  const onOpenRef = useRef(onOpenTable);
  onOpenRef.current = onOpenTable;
  useEffect(() => {
    let swallow = false;
    // where the press now down began, and whether it moved: what moved was a drag, not a click
    let from: Point | null = null;
    let dragged = false;
    const stop = (e: Event) => {
      if (!swallow) return;
      e.stopPropagation();
      e.preventDefault();
    };
    const onDown = (e: PointerEvent) => {
      swallow = false;
      dragged = false;
      from = { x: e.clientX, y: e.clientY };
      secondOf.current = null;
      const first = firstPress.current;
      firstPress.current = null;
      if (!first || e.isPrimary === false) return;
      const near = e.pointerType === 'mouse' ? DOUBLE_PX : DOUBLE_PX * 3;
      if (performance.now() - first.at > DOUBLE_MS) return;
      if (Math.hypot(e.clientX - first.x, e.clientY - first.y) > near) return;
      secondOf.current = first.id;
      const on = e.target instanceof Element ? e.target.closest<SVGGElement>('[data-table-id]') : null;
      // on the table itself: the map handles the press as usual
      if (on?.dataset.tableId === first.id && svg.current?.contains(on)) return;
      swallow = true;
      stop(e);
    };
    // a quick click and then a drag: the table moves, and doesn't open
    const onDrag = (e: PointerEvent) => {
      if (!from || dragged) return;
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_THRESHOLD) return;
      dragged = true;
      secondOf.current = null;
    };
    const onUp = () => {
      from = null;
    };
    // a click from the keyboard (detail 0) is never the second press
    const onClick = (e: MouseEvent) => {
      if (e.detail > 0) stop(e);
    };
    const onDouble = (e: MouseEvent) => {
      const id = secondOf.current;
      secondOf.current = null;
      swallow = false;
      const on = e.target instanceof Node && svg.current?.contains(e.target);
      if (!id && !(dragged && on)) return;
      e.stopPropagation();
      if (!id) return;
      onOpenRef.current(id);
    };
    const swallowed = ['pointerup', 'mousedown', 'mouseup'] as const;
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onDrag, true);
    window.addEventListener('pointerup', onUp, true);
    for (const type of swallowed) window.addEventListener(type, stop, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('dblclick', onDouble, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onDrag, true);
      window.removeEventListener('pointerup', onUp, true);
      for (const type of swallowed) window.removeEventListener(type, stop, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('dblclick', onDouble, true);
    };
  }, []);

  // the size the map last had on screen (while the phone shows the guest list instead, it has none)
  const dims = useRef({ w: 0, h: 0 });
  const bounds = useMemo(() => contentBounds(plan), [plan]);
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  /** the host's own zoom and pan: never so far that nothing of the hall is left in view */
  const setView = (next: (v: View) => View) => {
    asFitted.current = false;
    setViewState((v) => holdView(next(v), boundsRef.current, dims.current.w, dims.current.h));
  };
  /** The map moves by itself: the host didn't ask for another view of the hall. */
  const stepAside = (by: Point) => {
    aside.current = asFitted.current;
    setViewState((v) =>
      holdView({ ...v, tx: v.tx + by.x, ty: v.ty + by.y }, boundsRef.current, dims.current.w, dims.current.h),
    );
  };
  const outMost = () => furthest(boundsRef.current, dims.current.w, dims.current.h);
  const fit = useCallback(() => {
    const { w, h } = dims.current;
    if (w <= 0 || h <= 0) return;
    asFitted.current = true;
    aside.current = false;
    setViewState(fitView(bounds, w, h, w < 500 ? 12 : 32));
  }, [bounds]);
  const fitRef = useRef(fit);
  fitRef.current = fit;

  // the canvas's size (full screen, a turned phone, a resized window): the first time it has one,
  // everything is fitted in view
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const next = { w: el.clientWidth, h: el.clientHeight };
      if (next.w > 0 && next.h > 0) dims.current = next;
      setSize(next);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const lastSize = useRef({ w: 0, h: 0 });
  const onResizedRef = useRef(onResized);
  onResizedRef.current = onResized;
  useEffect(() => {
    const prev = lastSize.current;
    // hidden, or no change
    if (size.w <= 0 || size.h <= 0 || (prev.w === size.w && prev.h === size.h)) return;
    lastSize.current = size;
    if (asFitted.current) fitRef.current();
    else
      setViewState((v) =>
        holdView(
          { ...v, tx: v.tx + (size.w - prev.w) / 2, ty: v.ty + (size.h - prev.h) / 2 },
          boundsRef.current,
          size.w,
          size.h,
        ),
      );
    onResizedRef.current?.();
  }, [size]);

  // a new plan, or a new scale: everything in view again
  const planKey = `${plan.layout.background?.path ?? ''}|${plan.layout.metersPerPixel ?? ''}`;
  const shownPlan = useRef(planKey);
  useEffect(() => {
    if (shownPlan.current === planKey) return;
    shownPlan.current = planKey;
    fit();
  }, [planKey, fit]);

  useImperativeHandle(
    controls,
    () => ({
      zoom: (factor) =>
        setView((v) => zoomAt(v, factor, { x: dims.current.w / 2, y: dims.current.h / 2 }, outMost())),
      fit,
      center: () => toWorld(viewRef.current, { x: dims.current.w / 2, y: dims.current.h / 2 }),
      reveal: (p) =>
        setView((v) => ({
          ...v,
          tx: dims.current.w / 2 - p.x * v.scale,
          ty: dims.current.h / 2 - p.y * v.scale,
        })),
      boxOf: (item) => boxOnScreen(viewRef.current, boundsOf(item)),
      panBy: (dx, dy) => stepAside({ x: dx, y: dy }),
      settle: () => {
        if (asFitted.current && aside.current) fit();
      },
      busy: () => pointers.current.size > 0,
    }),
    [fit],
  );

  /** where the pointer is on the map, in its own pixels (larger text zooms the page: site.css) */
  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = svg.current!.getBoundingClientRect();
    const own = r.width > 0 && dims.current.w > 0 ? dims.current.w / r.width : 1;
    return { x: (e.clientX - r.left) * own, y: (e.clientY - r.top) * own };
  };

  // the wheel zooms around the pointer (a trackpad's pinch comes as a wheel with ctrlKey) — not while
  // something is pressed: the map would slide from under the table being dragged
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (pointers.current.size) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? dims.current.h : 1;
      const factor = wheelFactor(e.deltaY * unit, e.ctrlKey);
      const at = local(e);
      setView((v) => zoomAt(v, factor, at, outMost()));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  /** the spot of the hall under the pointer (past the map's edge: at the edge, so it stays in sight) */
  const grip = (p: Point): Point => toWorld(viewRef.current, pointInView(p, dims.current.w, dims.current.h));
  const positionOf = (id: string): Point | null => {
    const item = plan.tables.find((x) => x.id === id) ?? plan.layout.landmarks.find((x) => x.id === id);
    return item ? { x: item.x, y: item.y } : null;
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    svg.current?.setPointerCapture(e.pointerId);
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    if (pointers.current.size === 1) onPress?.(true);
    if (pointers.current.size === 2) {
      // a second finger: pinch (whatever the first one was doing is dropped)
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: 'pinch', a: a!, b: b!, view: viewRef.current };
      setPreview(null);
      return;
    }
    if (pointers.current.size > 2) return;
    if (calibrating) {
      const w = toWorld(viewRef.current, p);
      gesture.current = { kind: 'calibrate', pointerId: e.pointerId, a: w, b: w };
      setLine({ a: w, b: w });
      return;
    }
    const target = (e.target as Element).closest<SVGGElement>('[data-item-id]');
    const id = target?.dataset.itemId;
    const touch = e.pointerType === 'touch';
    // maybe the first press of a double click (not when it is the second one)
    if (target?.dataset.tableId && id && !secondOf.current)
      firstPress.current = { id, x: e.clientX, y: e.clientY, at: performance.now() };
    if (id) {
      const already = selected.has(id);
      // (Shift on a picked one: it moves with the rest, or is unpicked when the press didn't move)
      const ids = already ? [...selection] : e.shiftKey ? [...selection, id] : [id];
      if (!already) onSelect(ids);
      // a finger on a table that wasn't picked yet pans (no accidental moves while looking around)
      if (!(touch && !already)) {
        const origin = new Map<string, Point>();
        for (const x of ids) {
          const pos = positionOf(x);
          if (pos) origin.set(x, pos);
        }
        gesture.current = {
          kind: 'drag',
          pointerId: e.pointerId,
          start: p,
          grip: grip(p),
          lead: id,
          origin,
          unpick: already && e.shiftKey,
          moved: false,
        };
        return;
      }
    } else if (!e.shiftKey && selection.length) onSelect([]);
    gesture.current = { kind: 'pan', pointerId: e.pointerId, start: p, view: viewRef.current, moved: false };
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    // the mouse's button is up, and nobody said so (released over another window, or a menu)
    if (e.pointerType === 'mouse' && e.buttons === 0) return end(e.pointerId, false);
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'pinch') {
      const [a, b] = [...pointers.current.values()];
      if (a && b) setView(() => pinch(g.view, g.a, g.b, a, b, outMost()));
      return;
    }
    if (g.pointerId !== e.pointerId) return;
    if (g.kind === 'calibrate') {
      g.b = toWorld(viewRef.current, p);
      setLine({ a: g.a, b: g.b });
      return;
    }
    const dx = p.x - g.start.x;
    const dy = p.y - g.start.y;
    if (!g.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    // a press that moves the map or a table is no first click of a double click
    if (!g.moved) firstPress.current = null;
    g.moved = true;
    if (g.kind === 'pan') {
      setView(() => ({ ...g.view, tx: g.view.tx + dx, ty: g.view.ty + dy }));
      return;
    }
    // where the pointer is in the hall, less where it was: right at any zoom, and wherever the map is
    // by now. Shown where it would be put down, inside the walls.
    const at = grip(p);
    const delta = { x: at.x - g.grip.x, y: at.y - g.grip.y };
    setPreview(moveTogether(plan, g.origin, delta, { grid: snap ? plan.layout.gridM : 0, lead: g.lead }));
  };

  /**
   * A press is over: released, taken away by the browser (`cancelled`: what was dragged goes back), or
   * lost. It ends once, whichever is heard first (a release is followed by "lost capture").
   */
  const end = (pointerId: number, cancelled: boolean) => {
    if (!lift(pointerId)) return;
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'pinch') {
      if (pointers.current.size === 0) gesture.current = null;
      return;
    }
    if (g.pointerId !== pointerId) return;
    gesture.current = null;
    if (g.kind === 'calibrate') {
      setLine(null);
      const scale = viewRef.current.scale;
      // a click without a line measures nothing
      const drawn = Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y) * scale >= DRAG_THRESHOLD;
      if (!cancelled && drawn) onCalibrated(g.a, g.b);
      return;
    }
    if (g.kind === 'drag') {
      const moved = previewRef.current;
      if (g.moved && moved && !cancelled) onMove(moved);
      if (!g.moved && g.unpick && !cancelled) onSelect(selection.filter((x) => x !== g.lead));
      setPreview(null);
    }
  };
  // the window went to the back while pressed (Alt+Tab, a system dialog): the release may never be heard
  const endRef = useRef(end);
  endRef.current = end;
  useEffect(() => {
    const onBlur = () => {
      for (const pointerId of [...pointers.current.keys()]) endRef.current(pointerId, false);
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, []);

  // a table moved with the arrow keys stays in view
  const [nudged, setNudged] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (!nudged) return;
    const mine = (x: { id: string }) => x.id === nudged.id;
    const item = plan.tables.find(mine) ?? plan.layout.landmarks.find(mine);
    const { w, h } = dims.current;
    if (!item || w <= 0 || h <= 0) return;
    const room = { x: VIEW_GAP, y: VIEW_GAP, w: w - 2 * VIEW_GAP, h: h - 2 * VIEW_GAP };
    const by = moveInto(boxOnScreen(viewRef.current, boundsOf(item)), room);
    if (by.x || by.y) stepAside(by);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once a key press, on the plan it made
  }, [nudged]);

  // Tab onto a table picks it (a mouse press picks it in onPointerDown — its focus is left alone, or it
  // would undo a Shift-click)
  const focusPicks = (el: SVGGElement, id: string) => {
    if (el.matches(':focus-visible') && !selected.has(id)) onSelect([id]);
  };

  const onKeyDown = (e: ReactKeyboardEvent<SVGGElement>, id: string, isTable: boolean) => {
    const ids = selected.has(id) ? selection : [id];
    const step = (snap ? plan.layout.gridM : 0.1) * (e.shiftKey ? 5 : 1);
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[e.key];
    if (move) {
      e.preventDefault();
      onNudge(ids, move[0], move[1]);
      setNudged({ id });
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      onRotate(ids, e.shiftKey ? -15 : 15);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      onDelete(ids);
    } else if (e.key === 'Enter' && isTable) {
      e.preventDefault();
      onOpenTable(id);
    } else if (e.key === 'Escape') {
      // the table's own: the screen doesn't step back further on the same press (useEscapeBack)
      e.preventDefault();
      onSelect([]);
      (e.currentTarget as SVGGElement).blur();
    }
  };

  // text stays readable at any zoom: about 12px on screen, never bigger than its table allows
  const fontSize = Math.max(0.3, 12 / view.scale);
  const planDims = planSize(plan.layout);
  // the room drawn without a plan: larger only once its tables stand past its walls (hallArea)
  const room = useMemo(() => {
    const own = hallArea({ ...plan, tables: [] });
    const whole = planSize(plan.layout) ? own : hallArea(plan);
    return whole.w > own.w && plan.tables.some((x) => !isInside(x, own)) ? whole : own;
  }, [plan]);
  // the grid: half a meter close up, coarser as the view zooms out (never denser than ~10px)
  let gridStep = plan.layout.gridM;
  while (gridStep * view.scale < 10) gridStep *= 2;
  const at = <T extends SeatingTable | Landmark>(item: T): T => {
    const p = preview?.get(item.id);
    return p ? { ...item, x: p.x, y: p.y } : item;
  };
  const tables = [...plan.tables].sort((a, b) => a.number - b.number);

  return (
    <div
      ref={box}
      className="relative h-full w-full overflow-hidden bg-[#ebe8e3] select-none dark:bg-canvas-editor"
      style={{ touchAction: 'none' }}
      data-testid="seating-canvas"
    >
      <svg
        ref={svg}
        width="100%"
        height="100%"
        role="group"
        aria-label={s.canvas.label}
        className={calibrating ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => end(e.pointerId, false)}
        onPointerCancel={(e) => end(e.pointerId, true)}
        // (the map's own capture: a finger's first belongs to the table under it, and passes to the map)
        onLostPointerCapture={(e) => {
          if (e.target === e.currentTarget) end(e.pointerId, false);
        }}
        onDoubleClick={(e) => {
          // (a double click whose first press was on a table opened it already, above)
          // the map holds the pointer while pressed (setPointerCapture), so the browser aims the
          // click at the map itself: the table is the one under the pointer
          const under = document.elementFromPoint(e.clientX, e.clientY) ?? (e.target as Element);
          const id = under.closest<SVGGElement>('[data-table-id]')?.dataset.tableId;
          if (id) onOpenTable(id);
        }}
      >
        <defs>
          <pattern id="seating-grid" width={gridStep} height={gridStep} patternUnits="userSpaceOnUse">
            <path
              d={`M ${gridStep} 0 L 0 0 0 ${gridStep}`}
              fill="none"
              style={{ stroke: 'var(--color-line)' }}
              strokeWidth={1 / view.scale}
            />
          </pattern>
        </defs>
        <g transform={`translate(${view.tx} ${view.ty}) scale(${view.scale})`}>
          {/* no picture of the hall: a drawn one — a warm floor inside its walls (templates.ts fills it) */}
          <rect
            x={room.x}
            y={room.y}
            width={room.w}
            height={room.h}
            className={planUrl ? undefined : 'fill-[#fbf7f1] dark:fill-[#26221f]'}
            style={planUrl ? { fill: 'var(--color-surface)' } : undefined}
          />
          {planUrl && planDims ? (
            <image
              href={planUrl}
              x={0}
              y={0}
              width={planDims.w}
              height={planDims.h}
              preserveAspectRatio="none"
              data-testid="seating-plan-image"
            />
          ) : null}
          <rect
            x={bounds.x - 50}
            y={bounds.y - 50}
            width={bounds.w + 100}
            height={bounds.h + 100}
            fill="url(#seating-grid)"
            opacity={planUrl ? 0.5 : 1}
            style={{ pointerEvents: 'none' }}
          />
          {planUrl ? (
            <rect
              x={room.x}
              y={room.y}
              width={room.w}
              height={room.h}
              fill="none"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
              style={{ stroke: 'var(--color-faint)', pointerEvents: 'none' }}
            />
          ) : (
            // the walls: 25 cm thick, drawn outside the room's floor
            <rect
              x={room.x - 0.125}
              y={room.y - 0.125}
              width={room.w + 0.25}
              height={room.h + 0.25}
              rx={0.3}
              fill="none"
              strokeWidth={0.25}
              className="stroke-[#a8977f] dark:stroke-[#6b5f52]"
              style={{ pointerEvents: 'none' }}
            />
          )}
          {plan.layout.landmarks.map((m) => {
            const label = m.label || s.landmarks[m.kind];
            return (
              <g
                key={m.id}
                data-item-id={m.id}
                tabIndex={0}
                role="button"
                aria-label={f(s.canvas.landmarkAria, { label })}
                aria-pressed={selected.has(m.id)}
                className="outline-none focus-visible:[&>g>rect]:stroke-[#2563eb]"
                onFocus={(e) => focusPicks(e.currentTarget, m.id)}
                onKeyDown={(e) => onKeyDown(e, m.id, false)}
              >
                <LandmarkGlyph
                  landmark={at(m)}
                  label={label}
                  fontSize={fontSize * 1.1}
                  selected={selected.has(m.id)}
                />
              </g>
            );
          })}
          {tables.map((table) => {
            const seated = occupancy.get(table.id) ?? 0;
            const over = seated > table.capacity;
            return (
              <g
                key={table.id}
                data-item-id={table.id}
                data-table-id={table.id}
                data-table-number={table.number}
                tabIndex={0}
                role="button"
                aria-pressed={selected.has(table.id)}
                aria-label={
                  f(s.canvas.tableAria, {
                    number: table.number,
                    label: table.label ? ` (${table.label})` : '',
                    seated,
                    capacity: table.capacity,
                    locked: table.locked ? s.canvas.lockedAria : '',
                  }) + (over ? s.canvas.overAria : '')
                }
                className="outline-none"
                onFocus={(e) => focusPicks(e.currentTarget, table.id)}
                onKeyDown={(e) => onKeyDown(e, table.id, true)}
              >
                <TableGlyph
                  table={at(table)}
                  seated={seated}
                  fontSize={fontSize}
                  selected={selected.has(table.id)}
                  drop={dropTarget?.tableId === table.id ? dropTarget.ok : null}
                />
              </g>
            );
          })}
          {line ? (
            <g style={{ pointerEvents: 'none' }}>
              <line
                x1={line.a.x}
                y1={line.a.y}
                x2={line.b.x}
                y2={line.b.y}
                stroke="#2563eb"
                strokeWidth={3}
                vectorEffect="non-scaling-stroke"
                strokeLinecap="round"
              />
              <circle cx={line.a.x} cy={line.a.y} r={5 / view.scale} fill="#2563eb" />
              <circle cx={line.b.x} cy={line.b.y} r={5 / view.scale} fill="#2563eb" />
            </g>
          ) : null}
        </g>
      </svg>
      {plan.tables.length === 0 && plan.layout.background && !calibrating ? (
        <p className="pointer-events-none absolute inset-x-4 top-1/2 mx-auto max-w-[340px] -translate-y-1/2 rounded-card bg-surface/90 px-4 py-3 text-center text-[13px] text-muted shadow-sm">
          {s.canvas.empty}
        </p>
      ) : null}
    </div>
  );
}
