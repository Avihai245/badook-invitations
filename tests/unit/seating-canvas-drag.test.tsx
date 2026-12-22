// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Point } from '@/features/seating/geometry';
import { DEFAULT_SETTINGS, type Plan, type SeatingTable } from '@/features/seating/model';
import { SeatingCanvas, type CanvasControls } from '@/features/seating/ui/SeatingCanvas';
import { UiProvider } from '@/lib/i18n/provider';

// Dragging on the seating map: the table follows the pointer and stops at the walls, a press ends once
// (however the browser says so), and what else happens meanwhile (a wheel, a lost release, a quick
// click before the drag) doesn't throw the table anywhere. The map has no size in jsdom, so its view
// stays the first one: 20 px a meter from the corner.

const PX = 20;

// jsdom has no PointerEvent: a mouse event with the pointer's fields is enough for the handlers
class FakePointerEvent extends MouseEvent {
  pointerId: number;
  pointerType: string;
  isPrimary = true;
  constructor(type: string, init: MouseEventInit & { pointerId?: number; pointerType?: string } = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? 'mouse';
  }
}

const table = (id: string, number: number, x: number): SeatingTable => ({
  id,
  number,
  label: null,
  shape: 'round',
  capacity: 10,
  x,
  y: 5,
  w: 1.8,
  h: 1.8,
  rotation: 0,
  zones: [],
  locked: false,
});
const plan: Plan = {
  layout: {
    background: null,
    metersPerPixel: null,
    source: null,
    venuePlan: null,
    gridM: 0.5,
    landmarks: [],
    settings: DEFAULT_SETTINGS,
  },
  tables: [table('t1', 1, 5), table('t2', 2, 10)],
  assignments: {},
  rules: [],
  units: {},
};

const onMove = vi.fn<(moves: Map<string, Point>) => void>();
const onSelect = vi.fn<(ids: string[]) => void>();
const onOpen = vi.fn<(id: string) => void>();
const onCalibrated = vi.fn();
const onPress = vi.fn<(down: boolean) => void>();
let controls: { current: CanvasControls | null };

function Hall({ picked = [], calibrating = false }: { picked?: string[]; calibrating?: boolean }) {
  const ref = useRef<CanvasControls>(null);
  controls = ref;
  const [selection, setSelection] = useState(picked);
  return (
    <UiProvider locale="he">
      <SeatingCanvas
        plan={plan}
        occupancy={new Map()}
        planUrl={null}
        selection={selection}
        snap={false}
        dropTarget={null}
        calibrating={calibrating}
        controls={ref}
        onSelect={(ids) => {
          onSelect(ids);
          setSelection(ids);
        }}
        onMove={onMove}
        onNudge={() => {}}
        onRotate={() => {}}
        onDelete={() => {}}
        onOpenTable={onOpen}
        onCalibrated={onCalibrated}
        onPress={onPress}
      />
    </UiProvider>
  );
}

const svg = () => document.querySelector('svg')!;
const tableOf = (n: number) => document.querySelector<SVGGElement>(`[data-table-number="${n}"]`)!;
const spot = (x: number, y: number) => ({ clientX: x * PX, clientY: y * PX });
const down = (on: Element, x: number, y: number, more = {}) =>
  fireEvent.pointerDown(on, { ...spot(x, y), button: 0, buttons: 1, ...more });
const move = (x: number, y: number, more = {}) =>
  fireEvent.pointerMove(svg(), { ...spot(x, y), buttons: 1, ...more });
const up = (x: number, y: number) => {
  fireEvent.pointerUp(svg(), spot(x, y));
  fireEvent.lostPointerCapture(svg(), spot(x, y));
};
const movedTo = () => Object.fromEntries(onMove.mock.calls.at(-1)![0]);

beforeEach(() => {
  window.PointerEvent = FakePointerEvent as unknown as typeof PointerEvent;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  Element.prototype.setPointerCapture = () => {};
  document.elementFromPoint = () => tableOf(1);
  for (const f of [onMove, onSelect, onOpen, onCalibrated, onPress]) f.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (document as { elementFromPoint?: unknown }).elementFromPoint;
});

describe('dragging a table', () => {
  it('follows the pointer, and is put down once (a release is followed by "lost capture")', () => {
    render(<Hall />);
    down(tableOf(1), 5.2, 5);
    expect(controls.current!.busy()).toBe(true);
    move(8.2, 6);
    move(9.2, 7.5);
    up(9.2, 7.5);
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(movedTo()).toEqual({ t1: { x: 9, y: 7.5 } });
    expect(controls.current!.busy()).toBe(false);
    expect(onPress.mock.calls).toEqual([[true], [false]]);
  });

  it('stops at the hall’s walls, on the screen as in what is kept', () => {
    render(<Hall />);
    down(tableOf(1), 5, 5);
    move(60, -40);
    expect(tableOf(1).querySelector('g')!.getAttribute('transform')).toContain('translate(29.1 0.9)');
    up(60, -40);
    expect(movedTo()).toEqual({ t1: { x: 29.1, y: 0.9 } });
  });

  it('the wheel does nothing to the map while a table is held', () => {
    render(<Hall />);
    const group = () => svg().querySelector(':scope > g')!.getAttribute('transform');
    const before = group();
    down(tableOf(1), 5, 5);
    move(7, 5);
    fireEvent.wheel(svg(), { deltaY: 400, ...spot(7, 5) });
    expect(group()).toBe(before);
    move(8, 5);
    up(8, 5);
    expect(movedTo()).toEqual({ t1: { x: 8, y: 5 } });
    fireEvent.wheel(svg(), { deltaY: -100, ...spot(7, 5) });
    expect(group()).not.toBe(before);
  });

  it('a release nobody heard: the table stays where it was last seen, and moves no more', () => {
    render(<Hall />);
    down(tableOf(1), 5, 5);
    move(8, 6);
    // back over the map with no button down
    move(20, 15, { buttons: 0 });
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(movedTo()).toEqual({ t1: { x: 8, y: 6 } });
    expect(controls.current!.busy()).toBe(false);
    // the same when the window goes to the back
    down(tableOf(2), 10, 5);
    move(12, 5);
    fireEvent.blur(window);
    expect(onMove).toHaveBeenCalledTimes(2);
    expect(controls.current!.busy()).toBe(false);
    up(12, 5);
    expect(onMove).toHaveBeenCalledTimes(2);
  });

  it('taken away by the browser: the table goes back', () => {
    render(<Hall />);
    down(tableOf(1), 5, 5);
    move(8, 6);
    fireEvent.pointerCancel(svg(), spot(8, 6));
    fireEvent.lostPointerCapture(svg(), spot(8, 6));
    expect(onMove).not.toHaveBeenCalled();
    expect(controls.current!.busy()).toBe(false);
  });

  it('Shift on a picked table: a drag moves it with the rest, a click alone unpicks it', () => {
    render(<Hall picked={['t1', 't2']} />);
    down(tableOf(1), 5, 5, { shiftKey: true });
    move(7, 6, { shiftKey: true });
    up(7, 6);
    expect(movedTo()).toEqual({ t1: { x: 7, y: 6 }, t2: { x: 12, y: 6 } });
    expect(onSelect).not.toHaveBeenCalled();
    down(tableOf(1), 5, 5, { shiftKey: true });
    up(5, 5);
    expect(onSelect).toHaveBeenLastCalledWith(['t2']);
  });

  it('a quick click and then a drag moves the table, and doesn’t open it', () => {
    render(<Hall />);
    down(tableOf(1), 5, 5);
    up(5, 5);
    down(tableOf(1), 5, 5);
    move(8, 5);
    up(8, 5);
    fireEvent.dblClick(svg(), { ...spot(8, 5), detail: 2 });
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('measuring the picture', () => {
  it('a line is measured; a click without one is not', () => {
    render(<Hall calibrating />);
    down(svg(), 5, 5);
    up(5, 5);
    expect(onCalibrated).not.toHaveBeenCalled();
    down(svg(), 5, 5);
    move(9, 5);
    up(9, 5);
    expect(onCalibrated).toHaveBeenCalledWith({ x: 5, y: 5 }, { x: 9, y: 5 });
  });
});
