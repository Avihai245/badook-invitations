import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, DEFAULT_UNIT, type Plan, type SeatingTable } from '@/features/seating/model';
import { fitsKeepalive, resolveConflict, samePlan, takesOver } from '@/features/seating/sync';

// What the seating's autosave decides (src/features/seating/sync.ts): an answer that was on its way
// while a save was stored never puts the older plan back, and a save that met another window's changes
// the screen only when the other window really changed something.

const t = (id: string, number: number, over: Partial<SeatingTable> = {}): SeatingTable => ({
  id,
  number,
  label: null,
  shape: 'round',
  capacity: 10,
  x: number * 3,
  y: 3,
  w: 1.8,
  h: 1.8,
  rotation: 0,
  zones: [],
  locked: false,
  ...over,
});
const plan = (over: Partial<Plan> = {}): Plan => ({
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
  ...over,
});

describe('an answer from the server', () => {
  const now = { asked: 4, version: 4, server: 5, unsaved: false, saving: false };

  it('a newer plan takes over when nothing here waits', () => {
    expect(takesOver(now)).toBe(true);
  });

  it('never an older one, or the one that is here already', () => {
    expect(takesOver({ ...now, server: 4 })).toBe(false);
    expect(takesOver({ ...now, server: 3 })).toBe(false);
  });

  it('asked for before a save here was stored: it doesn’t know that save', () => {
    // asked at 4; this window stored 5 meanwhile; the answer still says 4 — or says 5, its own
    expect(takesOver({ ...now, version: 5, server: 4 })).toBe(false);
    expect(takesOver({ ...now, version: 5, server: 6 })).toBe(false);
  });

  it('not over changes that wait, or a save on its way', () => {
    expect(takesOver({ ...now, unsaved: true })).toBe(false);
    expect(takesOver({ ...now, saving: true })).toBe(false);
  });
});

describe('another save was first', () => {
  const base = plan();
  const local = plan({ tables: [t('a', 1, { x: 20 }), t('b', 2)] });

  it('it was ours, and only its answer was lost: stored, nothing to show', () => {
    expect(resolveConflict(base, local, structuredClone(local))).toEqual({ kind: 'stored' });
  });

  it('the other window changed nothing this one doesn’t have: saved again, the undo steps stay', () => {
    expect(resolveConflict(base, local, structuredClone(base))).toEqual({ kind: 'again' });
  });

  it('it did change something: both changes', () => {
    const server = plan({ tables: [t('a', 1), t('b', 2, { label: 'VIP' })] });
    const found = resolveConflict(base, local, server);
    expect(found.kind).toBe('merged');
    expect(found.kind === 'merged' && found.plan.tables).toEqual([
      t('a', 1, { x: 20 }),
      t('b', 2, { label: 'VIP' }),
    ]);
  });
});

describe('the same plan', () => {
  it('whatever the order, and with settings at their defaults left out', () => {
    const one = plan({
      assignments: { x: { tableId: 'a', source: 'host' }, y: { tableId: 'b', source: 'host' } },
      units: { x: DEFAULT_UNIT },
    });
    const two = plan({
      tables: [t('b', 2), t('a', 1)],
      assignments: { y: { source: 'host', tableId: 'b' }, x: { source: 'host', tableId: 'a' } },
    });
    expect(samePlan(one, two)).toBe(true);
    expect(samePlan(one, plan())).toBe(false);
    expect(samePlan(one, { ...two, units: { x: { ...DEFAULT_UNIT, accessible: true } } })).toBe(false);
  });
});

describe('a save on the way out', () => {
  it('goes with the page only when it is small enough for the browser (Hebrew counts double)', () => {
    expect(fitsKeepalive({ version: 1, plan: plan() })).toBe(true);
    expect(fitsKeepalive({ text: 'א'.repeat(40_000) })).toBe(false);
    expect(fitsKeepalive({ text: 'a'.repeat(40_000) })).toBe(true);
  });
});
