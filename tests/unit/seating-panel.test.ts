import { describe, expect, it } from 'vitest';
import { panelShape, placePanel, type PanelPlace } from '@/features/seating/panel';

// Where a picked table's panel opens over the map (src/features/seating/panel.ts): beside the table, so
// the map stays still; the map moves only when the table would be covered whichever side it is on.

const place = (over: Partial<PanelPlace> = {}): PanelPlace => ({
  sheet: false,
  side: 'right',
  width: 330,
  inset: { left: 12, right: 12 },
  ...over,
});
/** a table's box, by its middle */
const at = (x: number, y: number, size = 58) => ({ x: x - size / 2, y: y - size / 2, w: size, h: size });
const map = { w: 1000, h: 560 };
const HEIGHT = 480;
const still = { x: 0, y: 0 };

describe('the panel’s side', () => {
  it('stays where it is while it doesn’t cover the table, else goes to the other side', () => {
    expect(placePanel(at(200, 300), map, HEIGHT, place())).toEqual({ side: 'right', by: still });
    expect(placePanel(at(200, 300), map, HEIGHT, place({ side: 'left' }))).toEqual({
      side: 'right',
      by: still,
    });
    expect(placePanel(at(900, 300), map, HEIGHT, place())).toEqual({ side: 'left', by: still });
    expect(placePanel(at(500, 300), map, HEIGHT, place({ side: 'left' }))).toEqual({
      side: 'left',
      by: still,
    });
    // above a panel that is not as tall as the map
    expect(placePanel(at(900, 30, 40), map, HEIGHT, place())).toEqual({ side: 'right', by: still });
  });

  it('a laptop’s map (1366 px screen): narrower, so a table anywhere on it shows without a move', () => {
    const laptop = { w: 664, h: 531 };
    const shape = panelShape(laptop, false);
    expect(shape.sheet).toBe(false);
    for (let x = 32; x <= 632; x += 10)
      for (let y = 32; y <= 500; y += 26)
        for (const side of ['left', 'right'] as const) {
          const found = placePanel(at(x, y), laptop, 500, place({ ...shape, side }));
          expect(found.by, `${x},${y}`).toEqual(still);
        }
  });

  it('covered on both sides: the map moves the shortest way that shows it whole', () => {
    const small = { w: 600, h: 500 };
    const found = placePanel(at(300, 300, 120), small, 450, place({ width: 288 }));
    // beside the panel there are 300 px, less the air
    expect(Math.abs(found.by.x)).toBeLessThanOrEqual(70);
    expect(found.by.y).toBe(0);
    const left = 300 - 60 + found.by.x;
    if (found.side === 'right') expect(left + 120).toBeLessThanOrEqual(300);
    else expect(left).toBeGreaterThanOrEqual(300);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(left + 120).toBeLessThanOrEqual(600);
  });

  it('a phone’s panel along the bottom: up just enough, and never past the top edge', () => {
    const phone = { w: 356, h: 420 };
    const sheet = place({ ...panelShape(phone, true) });
    expect(sheet.sheet).toBe(true);
    expect(placePanel(at(180, 60), phone, 240, sheet).by).toEqual(still);
    const low = placePanel(at(180, 380), phone, 240, sheet).by;
    expect(low.x).toBe(0);
    expect(380 + 29 + low.y).toBeLessThanOrEqual(168);
    expect(380 - 29 + low.y).toBeGreaterThanOrEqual(0);
    // taller than what is left above the panel: as much of it as can be, inside the map
    const big = placePanel(at(180, 300, 200), phone, 240, sheet).by;
    expect(300 - 100 + big.y).toBeLessThanOrEqual(8);
    expect(300 + 100 + big.y).toBeGreaterThan(100);
  });

  it('a table that left the map (an undo, a reveal) comes back into it', () => {
    const found = placePanel(at(-300, 300), map, HEIGHT, place());
    expect(-300 - 29 + found.by.x).toBeGreaterThanOrEqual(0);
    // half in sight and just clicked: the map stays still
    expect(placePanel(at(5, 300), map, HEIGHT, place())).toEqual({ side: 'right', by: still });
  });

  it('a very narrow map has the panel along its bottom, like a phone', () => {
    expect(panelShape({ w: 330 }, false).sheet).toBe(true);
    expect(panelShape({ w: 1000 }, false)).toEqual({ sheet: false, width: 330 });
  });
});
