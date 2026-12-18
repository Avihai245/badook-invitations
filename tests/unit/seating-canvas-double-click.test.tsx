// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Plan, type SeatingTable } from '@/features/seating/model';
import { SeatingCanvas, type CanvasControls } from '@/features/seating/ui/SeatingCanvas';
import { UiProvider } from '@/lib/i18n/provider';

// A double click on a table opens "מי יושב בשולחן N?" (council m51-d3). The first click picks the
// table: its panel opens over that spot within a few milliseconds, and the map pans the table out from
// under the pointer (SeatingScreen). The second click then lands on the panel or on the floor — it
// still belongs to the table the first one was on, and presses nothing that is there now.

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

const onOpen = vi.fn<(id: string) => void>();
const onSelect = vi.fn<(ids: string[]) => void>();
const onPanelButton = vi.fn();

/** The map, and a stand-in for the picked table's panel (it opens over the map, as in SeatingScreen). */
function Screen() {
  const controls = useRef<CanvasControls>(null);
  const [selection, setSelection] = useState<string[]>([]);
  return (
    <UiProvider locale="he">
      <SeatingCanvas
        plan={plan}
        occupancy={new Map()}
        planUrl={null}
        selection={selection}
        snap={false}
        dropTarget={null}
        calibrating={false}
        controls={controls}
        onSelect={(ids) => {
          onSelect(ids);
          setSelection(ids);
        }}
        onMove={() => {}}
        onNudge={() => {}}
        onRotate={() => {}}
        onDelete={() => {}}
        onOpenTable={onOpen}
        onCalibrated={() => {}}
      />
      {selection.length === 1 ? (
        <section data-testid="table-inspector">
          <button type="button" onClick={onPanelButton}>
            סיבוב
          </button>
        </section>
      ) : null}
    </UiProvider>
  );
}

const AT = { clientX: 500, clientY: 400 };
let now = 1000;
const tableOf = (n: number) => document.querySelector<SVGGElement>(`[data-table-number="${n}"]`)!;
const svg = () => document.querySelector('svg')!;
const floor = () => svg().querySelector('rect')!;

/** One press and release of the mouse on `on` (the release on `up`: the map holds a press it got). */
function press(on: Element, up: Element, detail: number) {
  fireEvent.pointerDown(on, { ...AT, button: 0 });
  fireEvent.mouseDown(on, { ...AT, button: 0, detail });
  fireEvent.pointerUp(up, AT);
  fireEvent.mouseUp(up, { ...AT, detail });
  fireEvent.click(up, { ...AT, detail });
}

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
  Element.prototype.releasePointerCapture = () => {};
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  onOpen.mockClear();
  onSelect.mockClear();
  onPanelButton.mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  // jsdom has no elementFromPoint (the map's own double click looks under the pointer)
  delete (document as { elementFromPoint?: unknown }).elementFromPoint;
});

describe('a double click on a table', () => {
  it('opens it when its panel opened under the second click — and presses nothing on the panel', () => {
    render(<Screen />);
    press(tableOf(2), svg(), 1);
    expect(onSelect).toHaveBeenLastCalledWith(['t2']);
    // the panel is open where the table was: the second click lands on it
    const panelButton = screen.getByRole('button', { name: 'סיבוב' });
    document.elementFromPoint = () => panelButton;
    now += 120;
    press(panelButton, panelButton, 2);
    fireEvent.dblClick(panelButton, { ...AT, detail: 2 });
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith('t2');
    expect(onPanelButton).not.toHaveBeenCalled();
  });

  it('opens it when the map moved it away and the second click is on the floor — still picked', () => {
    render(<Screen />);
    press(tableOf(1), svg(), 1);
    expect(onSelect).toHaveBeenLastCalledWith(['t1']);
    document.elementFromPoint = () => floor();
    now += 120;
    press(floor(), svg(), 2);
    fireEvent.dblClick(svg(), { ...AT, detail: 2 });
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith('t1');
    // the floor's press didn't drop the table that was just picked
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('table-inspector')).toBeTruthy();
  });

  it('on the table itself (nothing moved): opens it once', () => {
    render(<Screen />);
    press(tableOf(1), svg(), 1);
    document.elementFromPoint = () => tableOf(1).firstElementChild ?? tableOf(1);
    now += 120;
    press(tableOf(1), svg(), 2);
    fireEvent.dblClick(svg(), { ...AT, detail: 2 });
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith('t1');
  });
});

describe('two clicks that are not a double click', () => {
  it('a second click a moment later presses the panel as usual', () => {
    render(<Screen />);
    press(tableOf(2), svg(), 1);
    const panelButton = screen.getByRole('button', { name: 'סיבוב' });
    now += 900;
    press(panelButton, panelButton, 1);
    expect(onPanelButton).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('a quick second click somewhere else presses what is there', () => {
    render(<Screen />);
    press(tableOf(2), svg(), 1);
    const panelButton = screen.getByRole('button', { name: 'סיבוב' });
    now += 120;
    const far = { clientX: AT.clientX - 60, clientY: AT.clientY + 40 };
    fireEvent.pointerDown(panelButton, { ...far, button: 0 });
    fireEvent.pointerUp(panelButton, far);
    fireEvent.click(panelButton, { ...far, detail: 1 });
    expect(onPanelButton).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('Enter on a panel button right after picking the table still presses it (not a pointer click)', () => {
    render(<Screen />);
    press(tableOf(2), svg(), 1);
    const panelButton = screen.getByRole('button', { name: 'סיבוב' });
    now += 50;
    fireEvent.click(panelButton, { detail: 0 });
    expect(onPanelButton).toHaveBeenCalledTimes(1);
  });
});
