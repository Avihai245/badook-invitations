import { describe, expect, it } from 'vitest';
import { bounds, isInside, placeArea } from '@/features/seating/geometry';
import { DEFAULT_SETTINGS, LIMITS, type Plan } from '@/features/seating/model';
import { addTable } from '@/features/seating/plan';
import {
  HALL_TEMPLATES,
  applyTemplate,
  tablesFor,
  templateCount,
  templateItems,
} from '@/features/seating/templates';

const empty = (): Plan =>
  ({
    tables: [],
    assignments: {},
    rules: [],
    units: {},
    layout: {
      background: null,
      metersPerPixel: null,
      source: null,
      venuePlan: null,
      gridM: 0.5,
      landmarks: [],
      settings: DEFAULT_SETTINGS,
    },
  }) as unknown as Plan;

const overlap = (a: ReturnType<typeof bounds>, b: ReturnType<typeof bounds>) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('hall templates — a ready-made room to dress up', () => {
  it('as many tables as the guests need, inside the room, never on the stage, the dance floor or a door', () => {
    for (const key of HALL_TEMPLATES) {
      const { landmarks, tables } = templateItems(key, 120);
      expect(landmarks.length).toBeGreaterThanOrEqual(3);
      expect(tables.length).toBeGreaterThanOrEqual(Math.min(tablesFor(key, 120), 6));
      for (const t of tables) {
        const b = bounds(t);
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w).toBeLessThanOrEqual(LIMITS.roomW);
        expect(b.y + b.h).toBeLessThanOrEqual(LIMITS.roomH);
        for (const m of landmarks)
          expect(overlap(b, bounds(m)), `${key}: a table on the ${m.kind}`).toBe(false);
      }
      // tables don't overlap each other
      for (let i = 0; i < tables.length; i++)
        for (let j = i + 1; j < tables.length; j++)
          expect(overlap(bounds(tables[i]!), bounds(tables[j]!))).toBe(false);
    }
  });

  it('120 guests at a classic hall: twelve round tables of ten', () => {
    expect(tablesFor('classic', 120)).toBe(12);
    const { tables } = templateItems('classic', 120);
    expect(tables).toHaveLength(12);
    expect(new Set(tables.map((t) => `${t.shape}:${t.capacity}`))).toEqual(new Set(['round:10']));
  });

  it('a banquet hall has a head table before the stage, and long tables', () => {
    const { tables } = templateItems('banquet', 100);
    expect(tables[0]).toMatchObject({ shape: 'knights', capacity: 12 });
    expect(tables.slice(1).every((t) => t.shape === 'knights')).toBe(true);
  });

  it('applies to a plan: the landmarks replaced, the tables numbered, one plan to undo', () => {
    const plan = applyTemplate(empty(), 'garden', 60);
    expect(plan.layout.landmarks.map((m) => m.kind)).toContain('dance');
    expect(plan.tables.map((t) => t.number)).toEqual(plan.tables.map((_, i) => i + 1));
    expect(new Set(plan.tables.map((t) => t.id)).size).toBe(plan.tables.length);
  });

  it('says how many tables really stand in it: a room full before every guest has a seat', () => {
    expect(templateCount('classic', 120)).toEqual({ tables: 12, besideHead: 12, needed: 12 });
    const banquet = templateCount('banquet', 100);
    expect(banquet).toEqual({ tables: 5, besideHead: 4, needed: 5 });
    for (const key of HALL_TEMPLATES) {
      const full = templateCount(key, 900);
      expect(full.tables).toBe(templateItems(key, 900).tables.length);
      expect(full.tables).toBeLessThan(full.needed);
    }
  });

  it('over tables that are there already: none on another, all in the hall, nobody’s table moved', () => {
    for (const key of HALL_TEMPLATES) {
      let plan = empty();
      for (let i = 0; i < 6; i++) plan = addTable(plan, 'round', { x: 5 + i * 4, y: 14 }).plan;
      const next = applyTemplate(plan, key, 100);
      expect(next.tables.slice(0, 6)).toEqual(plan.tables);
      expect(next.tables.length).toBe(6 + templateItems(key, 100).tables.length);
      const area = placeArea(next);
      const added = next.tables.slice(6);
      expect(added.map((t) => t.number)).toEqual(added.map((_, i) => 7 + i));
      for (const t of added) expect(isInside(t, area)).toBe(true);
      const boxes = next.tables.map((t) => bounds(t));
      for (let i = 0; i < boxes.length; i++)
        for (let j = Math.max(6, i + 1); j < boxes.length; j++)
          expect(overlap(boxes[i]!, boxes[j]!), `${key}: tables ${i + 1} and ${j + 1}`).toBe(false);
    }
  });

  it('applied twice, it still puts no table on another; and never more than can be saved', () => {
    const twice = applyTemplate(applyTemplate(empty(), 'classic', 60), 'classic', 60);
    expect(new Set(twice.tables.map((t) => `${t.x},${t.y}`)).size).toBe(12);
    let plan = empty();
    for (let i = 0; i < LIMITS.tables - 2; i++) plan = addTable(plan, 'round', null, 2).plan;
    expect(applyTemplate(plan, 'classic', 100).tables).toHaveLength(LIMITS.tables);
  });
});
