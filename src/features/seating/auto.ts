import { proximity } from './geometry';
import { unitCategory, unitSettings, type Plan, type UnitInfo } from './model';
import { occupancy, seatsOf, unitsById } from './plan';
import type { SolverInput, SolverResult } from './solver';

/**
 * Between the plan and the automatic seating (solver.ts): what it is asked to seat, and its answer
 * applied back to the plan. Unit-tested in tests/unit/seating-solver.test.ts.
 */

/**
 * Who the automatic seating seats: everyone coming (the reply's people); guests who haven't replied
 * when the host asked for them (by the list's party size) or already seated them by hand; never those
 * who declined. Those at a locked table stay there.
 */
export function seatableUnits(plan: Plan, units: readonly UnitInfo[]): UnitInfo[] {
  return units.filter(
    (u) =>
      u.seats > 0 &&
      (u.status === 'confirmed' ||
        (u.status === 'pending' && (plan.layout.settings.includePending || !!plan.assignments[u.id]))),
  );
}

const NOBODY: ReadonlySet<string> = new Set();

/** The families seated at tables that aren't locked: those the automatic seating may move. */
export function movableSeated(plan: Plan, units: readonly UnitInfo[]): string[] {
  const open = new Set(plan.tables.filter((t) => !t.locked).map((t) => t.id));
  return units
    .filter((u) => u.status !== 'declined' && open.has(plan.assignments[u.id]?.tableId ?? ''))
    .map((u) => u.id);
}

/** What the solver is asked. Those in `keep` stay at the table they have now, as at a locked one. */
export function solverInput(
  plan: Plan,
  units: readonly UnitInfo[],
  seed: number,
  keep: ReadonlySet<string> = NOBODY,
): SolverInput {
  const locked = new Set(plan.tables.filter((t) => t.locked).map((t) => t.id));
  const list = seatableUnits(plan, units);
  const ids = new Set(list.map((u) => u.id));
  const fixed: Record<string, string> = {};
  for (const [unitId, a] of Object.entries(plan.assignments))
    if (ids.has(unitId) && (locked.has(a.tableId) || keep.has(unitId))) fixed[unitId] = a.tableId;
  const { landmarks, settings } = plan.layout;
  return {
    tables: plan.tables.map((t) => ({
      id: t.id,
      capacity: t.capacity,
      locked: t.locked,
      accessible: t.zones.includes('accessible'),
      prox: {
        stage: proximity(t, landmarks, 'stage'),
        dance: proximity(t, landmarks, 'dance'),
        exit: proximity(t, landmarks, 'exit'),
      },
    })),
    units: list.map((u) => {
      const s = unitSettings(plan, u.id);
      return {
        id: u.id,
        seats: u.seats,
        category: unitCategory(plan, u),
        prefs: s.prefs,
        accessible: s.accessible,
      };
    }),
    rules: plan.rules.map((r) => ({ kind: r.kind, a: r.a, b: r.b, hard: r.hard })),
    fixed,
    options: { categories: settings.categories, minFill: settings.minFill, seed },
  };
}

/**
 * The solver's arrangement in the plan as it is now: every unit at an open table goes where the solver
 * put it (or back to the list); locked tables keep exactly who they had, also someone who declined
 * since (they take no seat, and the screen's own notice offers to free them); so does everyone in
 * `keep`. A table that is gone by now, or has no room for the unit any more, seats nobody.
 */
export function applySolution(
  plan: Plan,
  units: readonly UnitInfo[],
  result: SolverResult,
  keep: ReadonlySet<string> = NOBODY,
): Plan {
  const byId = unitsById(units);
  const tables = new Map(plan.tables.map((t) => [t.id, t]));
  const assignments: Plan['assignments'] = {};
  for (const [unitId, a] of Object.entries(plan.assignments))
    if (tables.get(a.tableId)?.locked || (keep.has(unitId) && tables.has(a.tableId))) assignments[unitId] = a;
  // (everyone seated at an open table was part of the solver's input — seatableUnits — so nobody else
  // keeps a seat the solver may have given away)
  const taken = occupancy({ assignments }, byId);
  for (const [unitId, tableId] of Object.entries(result.assignment)) {
    const table = tableId ? tables.get(tableId) : undefined;
    if (assignments[unitId] || !table || table.locked) continue;
    const seats = (taken.get(table.id) ?? 0) + seatsOf(byId.get(unitId));
    if (seats > table.capacity) continue;
    taken.set(table.id, seats);
    assignments[unitId] = { tableId: table.id, source: 'solver' };
  }
  return { ...plan, assignments };
}

/** One run of the automatic seating on the plan: what "undo the arrangement" and "rearrange" go by. */
export interface AutoRun {
  before: Plan;
  after: Plan;
  /** those already seated were to stay where they are */
  keep: boolean;
  /** the units this run was free to place: the next one may place them again */
  placed: ReadonlySet<string>;
}

/**
 * The plan with the seats as they were before a run; whatever changed since and isn't about seats (a
 * table moved, named or locked) stays. null when the run can't be taken back like that any more: people
 * were moved after it, or a table is gone or smaller — or it was undone already.
 */
export function undoRun(plan: Plan, run: AutoRun): Plan | null {
  if (plan === run.after) return run.before;
  if (plan.assignments !== run.after.assignments) return null;
  const capacity = new Map(plan.tables.map((t) => [t.id, t.capacity]));
  if (run.after.tables.some((t) => (capacity.get(t.id) ?? -1) < t.capacity)) return null;
  return { ...plan, assignments: run.before.assignments };
}

/**
 * Who stays in place in a run. The first time: everyone who sits at a table now. "Rearrange" (`last`,
 * the run before it): the same people as then — those that run placed are the ones to arrange again.
 */
export function keptUnits(plan: Plan, keep: boolean, last: AutoRun | null = null): Set<string> {
  if (!keep) return new Set();
  return new Set(Object.keys(plan.assignments).filter((id) => !last?.placed.has(id)));
}
