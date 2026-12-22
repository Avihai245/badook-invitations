import 'server-only';
import { z } from 'zod';
import { frozenChanges, positionOf } from '@/features/event-day/freeze';
import { eventDayDb } from '@/features/event-day/server/db';
import type { Feature } from '@/features/flags/features';
import { loadSeating, readWords, saveSeating } from '@/features/seating/api';
import { applySolution, keptUnits, seatableUnits, solverInput } from '@/features/seating/auto';
import {
  CATEGORY_MODES,
  LANDMARK_KINDS,
  LIMITS,
  newId,
  PlanSchema,
  PREF_ZONES,
  TABLE_SHAPES,
  unitSettings,
  type Plan,
  type SeatingState,
  type SeatingTable,
  type UnitInfo,
} from '@/features/seating/model';
import {
  clash,
  moveTable,
  others,
  settleTable,
  SIDES,
  type MoveTo,
  type Side,
} from '@/features/seating/move';
import {
  addTable,
  assign,
  dropStale,
  occupancy,
  removeItems,
  samePair,
  seatingStats,
  seatsOf,
  setUnitSettings,
  unassign,
  unitsAt,
  unitsById,
  updateTable,
  type UnitsById,
} from '@/features/seating/plan';
import { seatingDeps } from '@/features/seating/server';
import { solve, type SolverResult } from '@/features/seating/solver';
import { HALL_TEMPLATES, applyTemplate, tablesFor, templateTable } from '@/features/seating/templates';
import { wordsChange } from '@/features/seating/words';
import type { Card } from '../types';
import {
  defineTool,
  fromApi,
  InvitationIdSchema,
  toolError,
  type ToolContext,
  type ToolDef,
  type ToolOutcome,
} from '../server/registry';

/**
 * Seating (docs/chat-agent/PLAN.md, phase 6): the plan as the seating screen keeps it — tables, who sits
 * where, the host's together/apart rules — read, edited op by op, restored, and seated automatically by
 * the same solver the screen runs (here on the server, with a time cap). Every read and save goes
 * through the screen's own API functions (loadSeating / saveSeating: ownership, the `seating` feature,
 * the plan's validation, the version check); every change is one of plan.ts's pure operations.
 *
 * A "guest" here is a unit of the seating plan: a family or a party from the guest list, always seated
 * whole at one table (the plan has no single seats).
 */

const seatingHref = (id: string) => `/app/invitations/${id}/seating`;

/** The time cap on the server-side solver (the screen allows 10 s on the device). */
export const AUTO_MAX_MS = 4000;
/** A fixed seed: the same plan and guests give the same arrangement (solver.ts is deterministic). */
export const AUTO_SEED = 1_337;

// ─── helpers ─────────────────────────────────────────────────────────────────────────────────────

/** A failure inside a step, carried out to the tool's answer. */
class Refusal {
  constructor(readonly outcome: ToolOutcome) {}
}
function refuse(error: string, message: string, details?: unknown): never {
  throw new Refusal(toolError(error, message, details));
}

/** A failed outcome as a preview's error. */
const previewError = (out: ToolOutcome) =>
  out.ok ? { error: 'failed' } : { error: out.error, ...(out.message ? { message: out.message } : {}) };

/** The event's features (HostDeps.features; absent: everything, as in tests and scripts). */
async function featureOff(ctx: ToolContext, id: string, needed: Feature[]): Promise<ToolOutcome | null> {
  if (!ctx.deps.features) return null;
  const on = await ctx.deps.features(id);
  const missing = needed.find((f) => !on.has(f));
  return missing
    ? toolError('feature_off', "This feature isn't on for the event or its plan.", { feature: missing })
    : null;
}

type Loaded = { state: SeatingState } | { fail: ToolOutcome };

async function load(ctx: ToolContext, id: string): Promise<Loaded> {
  const res = await loadSeating(ctx.userId, id, seatingDeps);
  if (res.status !== 200 || res.body.ok === false) return { fail: fromApi(res, () => ({ data: null })) };
  return { state: res.body.state as SeatingState };
}

type Saved = { version: number } | { conflict: true } | { fail: ToolOutcome };

async function save(ctx: ToolContext, id: string, version: number, plan: Plan): Promise<Saved> {
  const res = await saveSeating(ctx.userId, id, { version, plan }, seatingDeps);
  if (res.status === 409) return { conflict: true };
  if (res.status !== 200 || res.body.ok === false) {
    const out = fromApi(res, () => ({ data: null }));
    if (!out.ok && out.error === 'over_capacity')
      return {
        fail: { ...out, message: 'A table would have more people than seats (details.table is its number).' },
      };
    return { fail: out };
  }
  return { version: typeof res.body.version === 'number' ? res.body.version : version + 1 };
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Whether two plans are the same to the host: the hall, the tables, who sits where, the rules and the
 * wishes. (Not who placed them, nor a unit's settings that say only the defaults.)
 */
export function samePlan(a: Plan, b: Plan): boolean {
  if (a === b) return true;
  if (!sameJson(a.layout, b.layout) || !sameJson(a.tables, b.tables)) return false;
  const seats = (p: Plan) =>
    Object.entries(p.assignments)
      .map(([id, at]) => `${id}:${at.tableId}`)
      .sort();
  const rules = (p: Plan) => p.rules.map((x) => `${x.kind}:${[x.a, x.b].sort().join()}:${x.hard}`).sort();
  if (!sameJson(seats(a), seats(b)) || !sameJson(rules(a), rules(b))) return false;
  const settings = (p: Plan, id: string) => {
    const { category, accessible, prefs } = unitSettings(p, id);
    return [category, accessible, prefs.stage, prefs.dance, prefs.exit];
  };
  return [...Object.keys(a.units), ...Object.keys(b.units)].every((id) =>
    sameJson(settings(a, id), settings(b, id)),
  );
}

/**
 * The families a change moves, renumbers or unseats after they were told their table's number, by
 * name: the seating screen asks the host about them first (event-day/freeze.ts), and so does the chat.
 */
async function toldFamilies(
  ctx: ToolContext,
  id: string,
  before: Plan,
  after: Plan,
  units: readonly UnitInfo[],
): Promise<string[]> {
  const moved = units.filter((u) => {
    const a = positionOf(before, u.id);
    const b = positionOf(after, u.id);
    return a?.tableId !== b?.tableId || a?.number !== b?.number;
  });
  if (!moved.length) return [];
  const notices = await eventDayDb.notices(id, ctx.userId);
  const told = Object.fromEntries((notices?.rows ?? []).flatMap((n) => (n.told ? [[n.unitId, n.told]] : [])));
  const names = new Map(units.map((u) => [u.id, u.name]));
  return frozenChanges(before, after, told).flatMap((f) => names.get(f.unitId) ?? []);
}

/** The same after a change was saved: for the answer only, so a failure to read it isn't the change's. */
const toldAfter = (...args: Parameters<typeof toldFamilies>) => toldFamilies(...args).catch(() => []);

const someNames = (list: readonly string[], max = 6) =>
  list.slice(0, max).join(', ') + (list.length > max ? ` +${list.length - max}` : '');

/** What the model is told of families whose table's number isn't the one they were told any more. */
const toldData = (names: readonly string[]) =>
  names.length
    ? {
        toldAnotherNumber: {
          families: names.length,
          names: names.slice(0, 20),
          note: 'These families were already told another table number. Tell the host; the seating screen can send them the new one.',
        },
      }
    : {};

/**
 * Load, change, save on the loaded version; when someone saved in between (409), load again and make
 * the same change on what is stored now, once. `change` may throw a Refusal; when it changes nothing
 * (`same`), nothing is saved and the version stays.
 */
async function loadChangeSave<R>(
  ctx: ToolContext,
  id: string,
  change: (state: SeatingState) => { plan: Plan; result: R; same?: boolean },
): Promise<
  | { ok: true; saved: boolean; before: Plan; after: Plan; state: SeatingState; version: number; result: R }
  | { ok: false; outcome: ToolOutcome }
> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const loaded = await load(ctx, id);
    if ('fail' in loaded) return { ok: false, outcome: loaded.fail };
    const { state } = loaded;
    let changed: { plan: Plan; result: R; same?: boolean };
    try {
      changed = change(state);
    } catch (err) {
      if (err instanceof Refusal) return { ok: false, outcome: err.outcome };
      throw err;
    }
    if (changed.same)
      return {
        ok: true,
        saved: false,
        before: state.plan,
        after: state.plan,
        state,
        version: state.version,
        result: changed.result,
      };
    const saved = await save(ctx, id, state.version, changed.plan);
    if ('fail' in saved) return { ok: false, outcome: saved.fail };
    if ('version' in saved)
      return {
        ok: true,
        saved: true,
        before: state.plan,
        after: changed.plan,
        state,
        version: saved.version,
        result: changed.result,
      };
  }
  return {
    ok: false,
    outcome: toolError(
      'conflict',
      'The plan was changed elsewhere twice while saving; read it again and retry.',
    ),
  };
}

/**
 * The undo of a change: the plan as it was, and the version the change saved — restore_seating refuses
 * when the plan was saved again since (from the screen, or another change), so an undo never wipes out
 * later work.
 */
const restoreStep = (invitationId: string, plan: Plan, version: number, label = 'ביטול השינוי בסידור') => ({
  tool: 'restore_seating',
  input: { invitationId, plan, version },
  label,
});

const HALL_HE: Record<(typeof HALL_TEMPLATES)[number], string> = {
  classic: 'קלאסי',
  wide: 'אולם רחב',
  garden: 'גן',
  banquet: 'שולחנות ארוכים',
};
const ZONE_HE: Record<(typeof PREF_ZONES)[number], string> = {
  stage: 'הבמה',
  dance: 'רחבת הריקודים',
  exit: 'היציאה',
};

const MARK_HE: Record<(typeof LANDMARK_KINDS)[number], string> = {
  stage: 'הבמה',
  dance: 'רחבת הריקודים',
  bar: 'הבר',
  buffet: 'המזנון',
  entrance: 'הכניסה',
  exit: 'היציאה',
};
const SIDE_HE: Record<Side, string> = {
  right: 'לצד ימין של',
  left: 'לצד שמאל של',
  above: 'לצד העליון של',
  below: 'לצד התחתון של',
};

const tableName = (t: SeatingTable) => (t.label ? `${t.number} (${t.label})` : String(t.number));

/** Hebrew niqqud and quote marks out, spaces folded, lower case: names compared the way people type them. */
const norm = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[\u0591-\u05C7]/g, '')
    .replace(/["'`\u05F3\u05F4\u2018\u2019\u201C\u201D]/g, '')
    .replace(/[\s\-_.,]+/g, ' ')
    .trim()
    .toLowerCase();

/**
 * The units the host named: a unit id or a guest id, or a name — the unit's (the guest list's name) or a
 * person coming in it. An exact name first, then a part of one; more than one match is an error with
 * the candidates (one that didn't decline wins over those who did).
 */
export function resolveGuests(plan: Plan, units: readonly UnitInfo[], refs: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of refs) {
    const ref = raw.trim();
    const byId = units.find((u) => u.id === ref || u.guestId === ref);
    if (byId) {
      if (!out.includes(byId.id)) out.push(byId.id);
      continue;
    }
    const n = norm(ref);
    const names = (u: UnitInfo) => [u.name, ...u.people].map(norm).filter(Boolean);
    let found = n ? units.filter((u) => names(u).includes(n)) : [];
    if (!found.length && n.length >= 2) found = units.filter((u) => names(u).some((x) => x.includes(n)));
    if (found.length > 1) {
      const coming = found.filter((u) => u.status !== 'declined');
      if (coming.length === 1) found = coming;
    }
    if (!found.length)
      refuse('guest_not_found', `No guest in the seating list matches "${ref}".`, { name: ref });
    if (found.length > 1)
      refuse('ambiguous_guest', `"${ref}" matches several guests; ask the host which one, then use its id.`, {
        name: ref,
        candidates: found.slice(0, 8).map((u) => ({
          id: u.id,
          name: u.name,
          people: u.people.slice(0, 6),
          seats: u.seats,
          status: u.status,
          table: tableNumberOf(plan, u.id),
        })),
      });
    if (!out.includes(found[0]!.id)) out.push(found[0]!.id);
  }
  return out;
}

const tableNumberOf = (plan: Plan, unitId: string) => {
  const tableId = plan.assignments[unitId]?.tableId;
  return tableId ? (plan.tables.find((t) => t.id === tableId)?.number ?? null) : null;
};

/** A table the host named: its id, its number ("5", "שולחן 5") or its name. */
export function resolveTable(plan: Plan, raw: string): SeatingTable {
  const ref = raw.trim();
  const byId = plan.tables.find((t) => t.id === ref);
  if (byId) return byId;
  const num = ref.match(/^(?:table|שולחן)?\s*(?:#|מס['׳]?\s*)?(\d{1,3})$/i);
  if (num) {
    const t = plan.tables.find((x) => x.number === Number(num[1]));
    if (t) return t;
  }
  const n = norm(ref);
  let found = plan.tables.filter((t) => t.label && norm(t.label) === n);
  if (!found.length && n.length >= 2) found = plan.tables.filter((t) => t.label && norm(t.label).includes(n));
  if (found.length === 1) return found[0]!;
  if (found.length > 1)
    refuse('ambiguous_table', `"${ref}" matches several tables; use the table's id or number.`, {
      table: ref,
      candidates: found.slice(0, 8).map((t) => ({ id: t.id, number: t.number, name: t.label })),
    });
  return refuse('table_not_found', `No table matches "${ref}".`, {
    table: ref,
    tables: plan.tables.slice(0, 40).map((t) => ({ id: t.id, number: t.number, name: t.label })),
  });
}

// ─── edit ops ────────────────────────────────────────────────────────────────────────────────────

const GuestRefs = z
  .array(z.string().min(1).max(120))
  .min(1)
  .max(200)
  .describe(
    'Guests: unit ids from get_seating, or names (the guest list name, e.g. "משפחת כהן", or a person coming). A unit is a whole family/party and always sits together.',
  );
const TableRef = z
  .string()
  .min(1)
  .max(60)
  .describe('A table: its id from get_seating, its number ("5"), or its name');
const Hard = z
  .boolean()
  .optional()
  .describe('true (default): must; false: a preference the automatic seating tries to keep');

const EditOp = z.discriminatedUnion('op', [
  z
    .strictObject({
      op: z.literal('add_table'),
      name: z
        .string()
        .max(LIMITS.label)
        .optional()
        .describe('A name for the table (with count > 1, numbered: "name 1", "name 2"…)'),
      capacity: z.number().int().min(1).max(LIMITS.capacity).describe('Seats at the table'),
      shape: z
        .enum(TABLE_SHAPES)
        .optional()
        .describe('round (default), square, rect or knights (a long table)'),
      count: z.number().int().min(1).max(50).optional().describe('How many such tables to add (default 1)'),
    })
    .describe('Adds tables (placed in a free spot on the map, numbered with the next free numbers)'),
  z
    .strictObject({ op: z.literal('remove_table'), table: TableRef })
    .describe('Removes a table; whoever sat there goes back to the unseated list'),
  z
    .strictObject({
      op: z.literal('rename_table'),
      table: TableRef,
      name: z.string().max(LIMITS.label).describe('The new name ("" clears it; the number stays)'),
    })
    .describe("Names a table (its number doesn't change)"),
  z
    .strictObject({
      op: z.literal('set_capacity'),
      table: TableRef.optional().describe('The table (omit with all: true)'),
      all: z.boolean().optional().describe('true: every table'),
      capacity: z.number().int().min(1).max(LIMITS.capacity).describe('Seats'),
    })
    .describe("Changes the seats at a table (or every table); it can't go below the people seated there"),
  z
    .strictObject({
      op: z.literal('move_table'),
      table: TableRef.describe('The table that moves on the map (its guests stay at it)'),
      nearTable: TableRef.optional().describe('Put it next to this table'),
      nearLandmark: z
        .enum(LANDMARK_KINDS)
        .optional()
        .describe('Put it next to the stage, dance floor, bar, buffet, entrance or exit drawn on the map'),
      swapWith: TableRef.optional().describe('Change places with this table'),
      side: z
        .enum(SIDES)
        .optional()
        .describe('With nearTable or nearLandmark: the side of it on the map, only when the host says one'),
    })
    .describe(
      'Moves a TABLE to another place on the map ("put table 10 next to table 11"): give exactly one of nearTable, nearLandmark and swapWith. It goes to a free spot there, inside the hall, or fails if there is none. Also brings back a table that stands outside the hall. An exact spot, turning a table, and moving the stage or a door are done by hand on the seating screen',
    ),
  z
    .strictObject({ op: z.literal('seat_guests'), guests: GuestRefs, table: TableRef })
    .describe('Seats guests at a table (moving them if they sat elsewhere); fails if the table has no room'),
  z
    .strictObject({ op: z.literal('unseat_guests'), guests: GuestRefs })
    .describe('Takes guests off their tables (back to the unseated list)'),
  z
    .strictObject({
      op: z.literal('move_guests'),
      guests: GuestRefs.optional().describe('The guests to move (or use fromTable)'),
      fromTable: TableRef.optional().describe('Move everyone seated at this table'),
      table: TableRef.describe('The table they move to'),
    })
    .describe(
      'Moves GUESTS to sit at another table (with fromTable: everyone who sits at that table). The tables themselves stay where they are on the map; to move a table, use move_table',
    ),
  z
    .strictObject({
      op: z.literal('keep_together'),
      guests: GuestRefs.min(2).describe('Two or more guests (units) who should sit at the same table'),
      hard: Hard,
    })
    .describe('A rule for the automatic seating: these sit together'),
  z
    .strictObject({
      op: z.literal('keep_apart'),
      guests: GuestRefs.min(2).describe('Two or more guests (units) who should not share a table'),
      hard: Hard,
    })
    .describe('A rule for the automatic seating: these sit apart (every pair of them)'),
  z
    .strictObject({
      op: z.literal('remove_rule'),
      guests: GuestRefs.min(2).max(2).describe('The two guests whose together/apart rule is dropped'),
    })
    .describe('Drops the rule between two guests'),
  z
    .strictObject({
      op: z.literal('hall_template'),
      template: z
        .enum(HALL_TEMPLATES)
        .describe(
          'classic (round tables around the dance floor), wide (a wide hall), garden (an outdoor event), banquet (long tables)',
        ),
      guests: z
        .number()
        .int()
        .min(1)
        .max(5000)
        .optional()
        .describe(
          'How many people to set tables for (default: everyone coming, and those who have not replied)',
        ),
    })
    .describe(
      "A ready-made hall: the stage, the dance floor, the bar and the doors in place, and as many tables as the guests need, numbered after the ones there. Who is already seated stays. For a host without their venue's plan",
    ),
  z
    .strictObject({
      op: z.literal('prefer_zone'),
      guests: GuestRefs,
      zone: z.enum(PREF_ZONES).describe('stage, dance (the dance floor) or exit'),
      near: z.boolean().nullable().describe('true: near it; false: far from it; null: no preference'),
    })
    .describe(
      'A wish for the automatic seating: these guests near (or far from) the stage, the dance floor or the exit',
    ),
  z
    .strictObject({
      op: z.literal('set_accessible'),
      guests: GuestRefs,
      accessible: z.boolean().describe('true: needs an accessible table (wheelchair, walker); false: not'),
    })
    .describe('Marks guests who need an accessible table (the automatic seating places them at one)'),
  z
    .strictObject({
      op: z.literal('seating_options'),
      categories: z
        .enum(CATEGORY_MODES)
        .optional()
        .describe("The guest list's groups: group (seat each group together), mix, ignore"),
      minFill: z
        .number()
        .min(0)
        .max(1)
        .optional()
        .describe('How full a used table should be at least (0 to 1; default 0.6)'),
      includePending: z
        .boolean()
        .optional()
        .describe('Also seat guests who have not replied (by their party size)'),
    })
    .describe("The automatic seating's settings"),
]);
export type EditOp = z.infer<typeof EditOp>;

export interface OpsResult {
  plan: Plan;
  /** what each op did, for the model (`unchanged`: it was so already) */
  done: unknown[];
  /** what really changed, in Hebrew, for the card */
  lines: string[];
  /** false: the plan is as it was */
  changed: boolean;
}

/** The ops on a plan, in order (pure; throws a Refusal at the first op that can't be done). */
export function applyOps(state: Pick<SeatingState, 'plan' | 'units'>, ops: readonly EditOp[]): OpsResult {
  const byId: UnitsById = unitsById(state.units);
  const start = dropStale(state.plan, byId);
  let plan = start;
  const done: unknown[] = [];
  const lines: string[] = [];
  const nameOf = (id: string) => byId.get(id)?.name ?? id;
  const names = (ids: string[]) => someNames(ids.map(nameOf));

  /** Seats them there; the ones who weren't there before. */
  const seat = (ids: string[], table: SeatingTable, i: number): string[] => {
    const coming = ids.filter((uid) => plan.assignments[uid]?.tableId !== table.id);
    for (const uid of coming) {
      const r = assign(plan, byId, uid, table.id);
      if (!r.check.ok) {
        if (r.check.reason === 'full')
          refuse(
            'table_full',
            `Table ${table.number} has ${r.check.free} free seats; ${nameOf(uid)} needs ${r.check.needed}. Nothing was saved.`,
            { op: i, table: table.number, free: r.check.free, needed: r.check.needed, guest: nameOf(uid) },
          );
        refuse(
          r.check.reason === 'declined' ? 'guest_declined' : 'guest_not_found',
          r.check.reason === 'declined'
            ? `${nameOf(uid)} declined the invitation and can't be seated. Nothing was saved.`
            : `Unknown guest ${uid}.`,
          { op: i, guest: nameOf(uid) },
        );
      }
      plan = r.plan;
    }
    return coming;
  };
  /** A table that got another size, clear of its neighbours; where it still stands on one, it is said. */
  const settle = (before: Plan, t: SeatingTable): 'fine' | 'shifted' | 'crowded' => {
    const settled = settleTable(before, plan, t.id);
    plan = settled.plan;
    if (settled.state === 'shifted')
      lines.push(`שולחן ${tableName(t)} זז קצת הצידה כדי לפנות מקום לגודל החדש`);
    if (settled.state === 'crowded')
      lines.push(`שולחן ${tableName(t)} גדול מהמקום שיש לו ועולה על מה שלידו: כדאי לגרור אותו במפה`);
    return settled.state;
  };

  ops.forEach((op, i) => {
    switch (op.op) {
      case 'add_table': {
        const count = op.count ?? 1;
        if (plan.tables.length + count > LIMITS.tables)
          refuse('limit', `A plan holds at most ${LIMITS.tables} tables.`, { op: i });
        const added: { id: string; number: number }[] = [];
        for (let k = 0; k < count; k++) {
          const res = addTable(plan, op.shape ?? 'round', null, op.capacity);
          plan = res.plan;
          const name = op.name?.trim() ? (count > 1 ? `${op.name.trim()} ${k + 1}` : op.name.trim()) : null;
          if (name) {
            const up = updateTable(plan, byId, res.id, { label: name });
            if (up.ok) plan = up.plan;
          }
          added.push({ id: res.id, number: plan.tables.find((t) => t.id === res.id)!.number });
        }
        const crowded = added
          .filter((x) => {
            const t = plan.tables.find((y) => y.id === x.id)!;
            return others(plan, t.id).some((o) => clash(t, o));
          })
          .map((x) => x.number);
        done.push({
          op: op.op,
          tables: added,
          ...(crowded.length ? { noFreeSpotInTheHall: crowded } : {}),
        });
        lines.push(
          count === 1
            ? `נוסף שולחן ${added[0]!.number} (${op.capacity} מקומות)`
            : `נוספו ${count} שולחנות (${added.map((t) => t.number).join(', ')}), ${op.capacity} מקומות כל אחד`,
        );
        if (crowded.length)
          lines.push(`אין מספיק מקום פנוי באולם: ${crowded.join(', ')} עומדים צמוד לאחרים או עליהם`);
        break;
      }
      case 'remove_table': {
        const t = resolveTable(plan, op.table);
        const freed = unitsAt(plan, t.id);
        plan = removeItems(plan, new Set([t.id]));
        done.push({ op: op.op, table: t.number, unseated: freed.map(nameOf) });
        lines.push(`הוסר שולחן ${tableName(t)}${freed.length ? ` (${freed.length} חזרו לרשימה)` : ''}`);
        break;
      }
      case 'rename_table': {
        const t = resolveTable(plan, op.table);
        const name = op.name.trim() || null;
        const same = (t.label || null) === name;
        const up = same ? null : updateTable(plan, byId, t.id, { label: name });
        if (up?.ok) plan = up.plan;
        done.push({ op: op.op, table: t.number, name, ...(same ? { unchanged: true } : {}) });
        if (!same) lines.push(name ? `שולחן ${t.number} נקרא "${name}"` : `הוסר השם של שולחן ${t.number}`);
        break;
      }
      case 'set_capacity': {
        if (!op.all && !op.table) refuse('invalid', 'set_capacity needs a table or all: true.', { op: i });
        const asked = op.all ? plan.tables : [resolveTable(plan, op.table!)];
        // (a table that has them already keeps the size it was given)
        const targets = asked.filter((t) => t.capacity !== op.capacity);
        const before = plan;
        for (const t of targets) {
          const up = updateTable(plan, byId, t.id, { capacity: op.capacity });
          if (!up.ok)
            refuse(
              'below_seated',
              `Table ${t.number} already has ${up.reason === 'below_seated' ? up.seated : '?'} people seated; unseat some first. Nothing was saved.`,
              { op: i, table: t.number, ...(up.reason === 'below_seated' ? { seated: up.seated } : {}) },
            );
          else plan = up.plan;
        }
        if (targets.length)
          lines.push(
            op.all
              ? `לכל השולחנות ${op.capacity} מקומות`
              : `לשולחן ${tableName(targets[0]!)} ${op.capacity} מקומות`,
          );
        const crowded = targets.filter((t) => settle(before, t) === 'crowded').map((t) => t.number);
        done.push({
          op: op.op,
          tables: targets.map((t) => t.number),
          capacity: op.capacity,
          ...(targets.length ? {} : { unchanged: true }),
          ...(crowded.length ? { standOnTheirNeighbours: crowded } : {}),
        });
        break;
      }
      case 'move_table': {
        const t = resolveTable(plan, op.table);
        const given = [op.nearTable, op.nearLandmark, op.swapWith].filter((x) => x !== undefined);
        if (given.length !== 1)
          refuse('invalid', 'move_table needs exactly one of nearTable, nearLandmark and swapWith.', {
            op: i,
          });
        const other = op.nearTable ?? op.swapWith;
        const near = other === undefined ? null : resolveTable(plan, other);
        if (near?.id === t.id)
          refuse('invalid', 'move_table needs another table.', { op: i, table: t.number });
        const side = op.side ?? null;
        const to: MoveTo = op.nearLandmark
          ? { landmark: op.nearLandmark, side }
          : op.swapWith !== undefined
            ? { swap: near!.id }
            : { table: near!.id, side };
        const place = op.nearLandmark ? MARK_HE[op.nearLandmark] : `שולחן ${tableName(near!)}`;
        const res = moveTable(plan, t.id, to);
        if (!res.ok && res.reason === 'no_landmark')
          refuse('no_landmark', `There is no ${op.nearLandmark} drawn on the map. Nothing was saved.`, {
            op: i,
          });
        if (!res.ok && res.reason === 'no_room')
          refuse(
            'no_room',
            op.swapWith !== undefined
              ? `Tables ${t.number} and ${near!.number} can't change places: one doesn't fit where the other stands. Nothing was saved.`
              : `There is no free spot there for table ${t.number}. Nothing was saved; the host can make room, or drag it on the seating screen.`,
            { op: i, table: t.number },
          );
        if (res.ok) {
          plan = res.plan;
          lines.push(
            op.swapWith !== undefined
              ? `שולחן ${tableName(t)} ו${place} התחלפו במקום`
              : `שולחן ${tableName(t)} עבר ${side ? SIDE_HE[side] : 'ליד'} ${place}`,
          );
        }
        done.push({
          op: op.op,
          table: t.number,
          ...(op.nearLandmark ? { nearLandmark: op.nearLandmark } : {}),
          ...(near ? { [op.swapWith !== undefined ? 'swapWith' : 'nearTable']: near.number } : {}),
          ...(res.ok ? {} : { unchanged: true }),
        });
        break;
      }
      case 'seat_guests': {
        const ids = resolveGuests(plan, state.units, op.guests);
        const t = resolveTable(plan, op.table);
        const coming = seat(ids, t, i);
        done.push({
          op: op.op,
          table: t.number,
          guests: coming.map(nameOf),
          ...(coming.length < ids.length
            ? { alreadyThere: ids.filter((uid) => !coming.includes(uid)).map(nameOf) }
            : {}),
        });
        if (coming.length) lines.push(`${names(coming)} ← שולחן ${tableName(t)}`);
        break;
      }
      case 'unseat_guests': {
        const ids = resolveGuests(plan, state.units, op.guests);
        const seated = ids.filter((id) => plan.assignments[id]);
        plan = unassign(plan, ids);
        done.push({
          op: op.op,
          unseated: seated.map(nameOf),
          notSeatedBefore: ids.filter((id) => !seated.includes(id)).map(nameOf),
        });
        if (seated.length) lines.push(`${names(seated)} הוסרו מהשולחן`);
        break;
      }
      case 'move_guests': {
        if (!op.guests?.length && !op.fromTable)
          refuse('invalid', 'move_guests needs guests or fromTable.', { op: i });
        const to = resolveTable(plan, op.table);
        let ids: string[];
        if (op.guests?.length) ids = resolveGuests(plan, state.units, op.guests);
        else {
          const from = resolveTable(plan, op.fromTable!);
          ids = unitsAt(plan, from.id);
          if (!ids.length) refuse('empty_table', `Nobody sits at table ${from.number}.`, { op: i });
        }
        const coming = seat(ids, to, i);
        done.push({
          op: op.op,
          table: to.number,
          guests: coming.map(nameOf),
          ...(coming.length < ids.length
            ? { alreadyThere: ids.filter((uid) => !coming.includes(uid)).map(nameOf) }
            : {}),
        });
        if (coming.length) lines.push(`${names(coming)} עברו לשולחן ${tableName(to)}`);
        break;
      }
      case 'keep_together':
      case 'keep_apart': {
        const ids = resolveGuests(plan, state.units, op.guests);
        if (ids.length < 2) refuse('invalid', 'A rule needs two different guests.', { op: i });
        const kind = op.op === 'keep_together' ? 'together' : 'apart';
        const hard = op.hard ?? true;
        const made = wordsChange(
          plan,
          { rules: [{ kind, hard, units: ids }], zones: [], accessible: [] },
          newId,
        );
        if (made.overRules) refuse('limit', `A plan holds at most ${LIMITS.constraints} rules.`, { op: i });
        plan = made.plan;
        done.push({
          op: op.op,
          guests: ids.map(nameOf),
          hard,
          ...(made.rules ? {} : { unchanged: true }),
        });
        if (made.rules)
          lines.push(`${names(ids)}: ${kind === 'together' ? 'יחד' : 'בנפרד'}${hard ? '' : ' (רצוי)'}`);
        break;
      }
      case 'remove_rule': {
        const ids = resolveGuests(plan, state.units, op.guests);
        if (ids.length !== 2) refuse('invalid', 'remove_rule needs two different guests.', { op: i });
        const pair = { a: ids[0]!, b: ids[1]! };
        const before = plan.rules.length;
        plan = { ...plan, rules: plan.rules.filter((r) => !samePair(r, pair)) };
        done.push({ op: op.op, guests: ids.map(nameOf), removed: before - plan.rules.length });
        if (before !== plan.rules.length) lines.push(`הוסר הכלל בין ${names(ids)}`);
        break;
      }
      case 'hall_template': {
        const people =
          op.guests ??
          state.units
            .filter((u) => u.status === 'confirmed' || u.status === 'pending')
            .reduce((n, u) => n + u.seats, 0);
        const count = tablesFor(op.template, people);
        if (plan.tables.length + count > LIMITS.tables)
          refuse('limit', `A plan holds at most ${LIMITS.tables} tables.`, { op: i });
        const before = plan.tables.length;
        plan = applyTemplate(plan, op.template, people);
        const added = plan.tables.slice(before);
        const t = templateTable(op.template);
        done.push({
          op: op.op,
          template: op.template,
          people,
          tables: added.map((x) => x.number),
          shape: t.shape,
          capacity: t.capacity,
        });
        lines.push(
          `תבנית אולם "${HALL_HE[op.template]}": ${added.length} שולחנות של ${t.capacity} ל־${people} איש`,
        );
        break;
      }
      case 'prefer_zone': {
        const pref = op.near === null ? 0 : op.near ? 1 : -1;
        const ids = resolveGuests(plan, state.units, op.guests);
        const fresh = ids.filter((id) => unitSettings(plan, id).prefs[op.zone] !== pref);
        for (const id of fresh) plan = setUnitSettings(plan, id, { prefs: { [op.zone]: pref } as never });
        done.push({
          op: op.op,
          guests: ids.map(nameOf),
          zone: op.zone,
          near: op.near,
          ...(fresh.length ? {} : { unchanged: true }),
        });
        if (fresh.length)
          lines.push(
            `${names(fresh)}: ${op.near === null ? 'בלי העדפה לגבי ' : op.near ? 'קרוב ל' : 'רחוק מ'}${ZONE_HE[op.zone]}`,
          );
        break;
      }
      case 'set_accessible': {
        const ids = resolveGuests(plan, state.units, op.guests);
        const fresh = ids.filter((id) => unitSettings(plan, id).accessible !== op.accessible);
        for (const id of fresh) plan = setUnitSettings(plan, id, { accessible: op.accessible });
        done.push({
          op: op.op,
          guests: ids.map(nameOf),
          accessible: op.accessible,
          ...(fresh.length ? {} : { unchanged: true }),
        });
        if (fresh.length)
          lines.push(`${names(fresh)}: ${op.accessible ? 'צריכים שולחן נגיש' : 'לא צריכים שולחן נגיש'}`);
        break;
      }
      case 'seating_options': {
        const patch = {
          ...(op.categories ? { categories: op.categories } : {}),
          ...(op.minFill !== undefined ? { minFill: op.minFill } : {}),
          ...(op.includePending !== undefined ? { includePending: op.includePending } : {}),
        };
        const settings = { ...plan.layout.settings, ...patch };
        const same = sameJson(settings, plan.layout.settings);
        if (!same) plan = { ...plan, layout: { ...plan.layout, settings } };
        done.push({ op: op.op, settings, ...(same ? { unchanged: true } : {}) });
        if (!same) lines.push('הגדרות ההושבה האוטומטית עודכנו');
        break;
      }
    }
  });
  // ops that take each other back come to nothing: nothing is said to have changed
  const changed = !samePlan(start, plan);
  return { plan: changed ? plan : start, done, lines: changed ? lines : [], changed };
}

// ─── the automatic seating ───────────────────────────────────────────────────────────────────────

/** Who the automatic seating would place: everyone it seats, less (with keepExisting) those already seated. */
function toPlace(plan: Plan, units: readonly UnitInfo[], keepExisting: boolean): UnitInfo[] {
  const locked = new Set(plan.tables.filter((t) => t.locked).map((t) => t.id));
  return seatableUnits(plan, units).filter((u) => {
    const at = plan.assignments[u.id];
    if (!at) return true;
    return !keepExisting && !locked.has(at.tableId);
  });
}

/**
 * Runs the solver on the server (AUTO_MAX_MS, AUTO_SEED). With keepExisting, everyone already seated
 * stays where they are and only the rest are placed, by the rules with those seated too; without it,
 * everyone but those at locked tables may move. The same as the seating screen's own run (auto.ts).
 */
export function autoSeat(
  plan: Plan,
  units: readonly UnitInfo[],
  keepExisting: boolean,
): { plan: Plan; result: SolverResult } {
  const keep = keptUnits(plan, keepExisting);
  const input = solverInput(plan, units, AUTO_SEED, keep);
  input.options.maxMs = AUTO_MAX_MS;
  const result = solve(input);
  return { plan: applySolution(plan, units, result, keep), result };
}

/** The solver's issues in short (for the model to explain in words). */
function issuesSummary(result: SolverResult, nameOf: (id: string) => string) {
  const rules = result.issues.filter((x) => x.code === 'rule');
  const unseated = result.issues.filter((x) => x.code === 'unseated');
  return {
    unseated: unseated.slice(0, 15).map((x) => ({ guest: nameOf(x.unit), seats: x.seats, reason: x.reason })),
    brokenHardRules: rules
      .filter((x) => x.hard)
      .slice(0, 10)
      .map((x) => ({ kind: x.kind, a: nameOf(x.a), b: nameOf(x.b) })),
    brokenSoftRules: rules.filter((x) => !x.hard).length,
    conflictingRules: result.issues.filter((x) => x.code === 'conflict').length,
    tooBigTogether: result.issues.filter((x) => x.code === 'too_big_together').length,
    underfilledTables: result.issues.filter((x) => x.code === 'underfilled').length,
  };
}

// ─── tools ───────────────────────────────────────────────────────────────────────────────────────

const EventInput = z.strictObject({ invitationId: InvitationIdSchema });

const getSeating = defineTool({
  name: 'get_seating',
  group: 'seating',
  label: 'בודק את סידור השולחנות',
  description:
    "Reads the event's seating plan: every table (id, number, name, shape, seats, people seated, the guests at it), who is coming without a seat yet, the together/apart rules, the automatic seating's settings and the plan's version. Read it before edit_seating or auto_seat; guests and tables can then be named by id.",
  risk: 'R0',
  event: true,
  input: EventInput,
  run: async (ctx, input) => {
    const loaded = await load(ctx, input.invitationId);
    if ('fail' in loaded) return loaded.fail;
    const { plan, units, version } = loaded.state;
    const byId = unitsById(units);
    const taken = occupancy(plan, byId);
    const stats = seatingStats(plan, units);
    const nameOf = (id: string) => byId.get(id)?.name ?? '?';
    const tables = plan.tables.map((t) => {
      const at = unitsAt(plan, t.id).filter((id) => byId.has(id));
      return {
        id: t.id,
        number: t.number,
        name: t.label,
        shape: t.shape,
        capacity: t.capacity,
        seated: taken.get(t.id) ?? 0,
        ...(t.locked ? { locked: true } : {}),
        guests: at.slice(0, 15).map((id) => ({ id, name: nameOf(id), seats: seatsOf(byId.get(id)) })),
        ...(at.length > 15 ? { moreGuests: at.length - 15 } : {}),
      };
    });
    const unseated = units.filter((u) => u.status === 'confirmed' && u.seats > 0 && !plan.assignments[u.id]);
    const pending = units.filter((u) => u.status === 'pending' && u.seats > 0 && !plan.assignments[u.id]);
    const card: Card = {
      title: 'סידור השולחנות',
      lines: [
        { label: 'שולחנות', value: `${plan.tables.length} (${stats.seats} מקומות)` },
        { label: 'מאשרים משובצים', value: `${stats.seatedConfirmed} מתוך ${stats.confirmed}` },
        { label: 'מחכים לשולחן', value: `${unseated.length} משפחות` },
        ...(stats.over.length
          ? [{ label: 'שולחנות עמוסים מדי', value: stats.over.map((t) => t.number).join(', ') }]
          : []),
      ],
      link: { href: seatingHref(input.invitationId), label: 'לסידור השולחנות' },
    };
    return {
      ok: true,
      data: {
        version,
        tables,
        unseated: {
          units: unseated.length,
          people: unseated.reduce((n, u) => n + u.seats, 0),
          guests: unseated.slice(0, 30).map((u) => ({ id: u.id, name: u.name, seats: u.seats })),
          ...(unseated.length > 30 ? { more: unseated.length - 30 } : {}),
          notRepliedYet: pending.length,
        },
        rules: plan.rules
          .slice(0, 40)
          .map((r) => ({ kind: r.kind, hard: r.hard, a: nameOf(r.a), b: nameOf(r.b) })),
        ...(plan.rules.length > 40 ? { moreRules: plan.rules.length - 40 } : {}),
        settings: plan.layout.settings,
        stats: {
          confirmedPeople: stats.confirmed,
          seatedConfirmedPeople: stats.seatedConfirmed,
          seatedPeople: stats.seated,
          seats: stats.seats,
          overCapacityTables: stats.over.map((t) => t.number),
          declinedButSeated: stats.declinedSeated.map(nameOf),
        },
      },
      card,
    };
  },
});

const NOTHING_CHANGED = 'The plan is already like that: nothing was changed and nothing was saved.';

/** The ops on the plan as it is stored now, saving nothing: what the host is asked about. */
async function tryOps(
  ctx: ToolContext,
  input: { invitationId: string; ops: EditOp[] },
): Promise<{ state: SeatingState; made: OpsResult } | { fail: ToolOutcome }> {
  const off = await featureOff(ctx, input.invitationId, ['seating']);
  if (off) return { fail: off };
  const loaded = await load(ctx, input.invitationId);
  if ('fail' in loaded) return loaded;
  try {
    return { state: loaded.state, made: applyOps(loaded.state, input.ops) };
  } catch (err) {
    if (err instanceof Refusal) return { fail: err.outcome };
    throw err;
  }
}

const editSeating = defineTool({
  name: 'edit_seating',
  group: 'seating',
  label: 'מעדכן את סידור השולחנות',
  description:
    'Changes the seating plan with a list of ops, applied in order and saved once (all or nothing): add_table, remove_table, rename_table, set_capacity (one table or all), seat_guests, unseat_guests, move_table (a table to another place on the map: next to a table or a landmark, or swapped with another table), move_guests (guests, or everyone at a table, to sit at another table), keep_together / keep_apart (rules for the automatic seating), remove_rule, hall_template (a ready-made hall with its tables), prefer_zone (near or far from the stage, the dance floor, the exit), set_accessible and seating_options (the settings of the automatic seating). Guests are units (a whole family/party, never split) named by id or by name; a name that matches several guests returns the candidates — ask the host. Tables are named by id, number or name. A table never gets more people than seats. Families who were already told their table number are moved only after the host confirms on a card. The result has `unchanged` for an op that was so already, and changed: false when nothing was saved: then tell the host nothing changed. Undoable.',
  risk: 'R1',
  event: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    ops: z.array(EditOp).min(1).max(50).describe('The changes, applied in this order'),
  }),
  // done at once, unless it moves families who were already told their table: then the host confirms
  riskFor: async (ctx, input) => {
    const tried = await tryOps(ctx, input);
    // (what can't be done is refused by the run itself; a failure to read who was told waits for the host)
    if ('fail' in tried) return 'R1';
    const { state, made } = tried;
    return (await toldFamilies(ctx, input.invitationId, state.plan, made.plan, state.units)).length
      ? 'R2'
      : 'R1';
  },
  preview: async (ctx, input) => {
    const tried = await tryOps(ctx, input);
    if ('fail' in tried) return previewError(tried.fail);
    const { state, made } = tried;
    if (!made.changed) return { error: 'nothing_changed', message: NOTHING_CHANGED };
    const told = await toldFamilies(ctx, input.invitationId, state.plan, made.plan, state.units);
    return {
      title: 'שינוי בסידור השולחנות',
      ...(told.length
        ? {
            lines: [
              { label: 'כבר קיבלו מספר שולחן', value: `${told.length} משפחות: ${someNames(told)}` },
              { label: 'אחרי השינוי', value: 'צריך לשלוח להן את המספר החדש, ממסך הסידור' },
            ],
          }
        : {}),
      items: made.lines.slice(0, 20),
      link: { href: seatingHref(input.invitationId), label: 'לסידור השולחנות' },
    };
  },
  run: async (ctx, input) => {
    const off = await featureOff(ctx, input.invitationId, ['seating']);
    if (off) return off;
    const res = await loadChangeSave(ctx, input.invitationId, (state) => {
      const r = applyOps(state, input.ops);
      return { plan: r.plan, result: r, same: !r.changed };
    });
    if (!res.ok) return res.outcome;
    if (!res.saved)
      return {
        ok: true,
        data: { changed: false, version: res.version, done: res.result.done, note: NOTHING_CHANGED },
        card: {
          title: 'שום דבר לא השתנה: הסידור כבר כזה',
          link: { href: seatingHref(input.invitationId), label: 'לסידור השולחנות' },
        },
      };
    const after = res.after;
    const told = await toldAfter(ctx, input.invitationId, res.before, after, res.state.units);
    const byId = unitsById(res.state.units);
    const unseated = res.state.units.filter(
      (u) => u.status === 'confirmed' && u.seats > 0 && !after.assignments[u.id],
    ).length;
    return {
      ok: true,
      data: {
        changed: true,
        version: res.version,
        done: res.result.done,
        tables: after.tables.length,
        seats: after.tables.reduce((n, t) => n + t.capacity, 0),
        seatedPeople: [...occupancy(after, byId).values()].reduce((a, b) => a + b, 0),
        unseatedConfirmedUnits: unseated,
        ...toldData(told),
      },
      card: {
        title: 'סידור השולחנות עודכן',
        items: res.result.lines.slice(0, 20),
        link: { href: seatingHref(input.invitationId), label: 'לסידור השולחנות' },
      },
      undo: restoreStep(input.invitationId, res.before, res.version),
      changed: ['seating'],
    };
  },
});

const restoreSeating = defineTool({
  name: 'restore_seating',
  group: 'seating',
  label: 'משחזר את סידור השולחנות',
  description:
    'Saves a previous seating plan back (the undo step of edit_seating and auto_seat). Not for the model.',
  risk: 'R1',
  event: true,
  hidden: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    plan: PlanSchema.describe('The whole plan to restore, as it was before the change'),
    version: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('The version the change saved; refused when the plan was saved again since'),
  }),
  run: async (ctx, input) => {
    const off = await featureOff(ctx, input.invitationId, ['seating']);
    if (off) return off;
    const target = input.plan as Plan;
    const res = await loadChangeSave(ctx, input.invitationId, (state) => {
      if (input.version !== undefined && state.version !== input.version)
        refuse(
          'changed_since',
          'The seating plan was changed after this change (on the seating screen or by another change), so undoing it would wipe that out. Read it with get_seating and make the change back with edit_seating.',
          { savedVersion: input.version, currentVersion: state.version },
        );
      // guests removed from the list since then lose their seats and rules
      return { plan: dropStale(target, unitsById(state.units)), result: null };
    });
    if (!res.ok) return res.outcome;
    return {
      ok: true,
      data: { version: res.version, restored: true },
      card: {
        title: 'סידור השולחנות שוחזר',
        link: { href: seatingHref(input.invitationId), label: 'לסידור השולחנות' },
      },
      undo: restoreStep(input.invitationId, res.before, res.version, 'החזרת השינוי'),
      changed: ['seating'],
    };
  },
});

const readSeatingWishes = defineTool({
  name: 'read_seating_wishes',
  group: 'seating',
  label: 'קורא את הבקשות להושבה',
  description:
    'Reads the host\'s seating wishes written in words ("the Cohens with the Levis, grandma near the exit in a wheelchair, the army friends far from the stage") into rules against the real guest list: together / apart (must or preferred), near or far from a zone, accessible tables, and what was unclear. Saves nothing: show the host what was understood, then apply it with edit_seating (keep_together, keep_apart, prefer_zone, set_accessible) using the ids it returns. Needs the automatic seating feature.',
  risk: 'R0',
  event: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    text: z.string().trim().min(3).max(800).describe("The host's wishes, in their words"),
  }),
  run: async (ctx, input) => {
    const off = await featureOff(ctx, input.invitationId, ['seating', 'seating_auto']);
    if (off) return off;
    const res = await readWords(
      ctx.userId,
      input.invitationId,
      { text: input.text, locale: 'he' },
      seatingDeps,
    );
    if (res.status !== 200 || res.body.ok === false) return fromApi(res, () => ({ data: null }));
    const answer = res.body.answer as {
      rules: { kind: 'together' | 'apart'; units: string[]; hard: boolean }[];
      zones: { units: string[]; zone: string; near: boolean }[];
      accessible: string[];
      unclear: string[];
    };
    const loaded = await load(ctx, input.invitationId);
    const byId = 'state' in loaded ? unitsById(loaded.state.units) : new Map<string, UnitInfo>();
    const who = (ids: string[]) => ids.map((id) => ({ id, name: byId.get(id)?.name ?? id }));
    const names = (ids: string[]) => ids.map((id) => byId.get(id)?.name ?? id).join(', ');
    return {
      ok: true,
      data: {
        rules: answer.rules.map((r) => ({ kind: r.kind, hard: r.hard, guests: who(r.units) })),
        zones: answer.zones.map((z_) => ({ zone: z_.zone, near: z_.near, guests: who(z_.units) })),
        accessible: who(answer.accessible),
        unclear: answer.unclear,
      },
      card: {
        title: 'כך הבנתי את הבקשות להושבה',
        items: [
          ...answer.rules.map(
            (r) => `${names(r.units)}: ${r.kind === 'together' ? 'יחד' : 'בנפרד'}${r.hard ? '' : ' (רצוי)'}`,
          ),
          ...answer.zones.map(
            (z_) =>
              `${names(z_.units)}: ${z_.near ? 'קרוב ל' : 'רחוק מ'}${ZONE_HE[z_.zone as keyof typeof ZONE_HE] ?? z_.zone}`,
          ),
          ...(answer.accessible.length ? [`שולחן נגיש: ${names(answer.accessible)}`] : []),
          ...answer.unclear.map((u) => `לא ברור: ${u}`),
        ].slice(0, 30),
      },
    };
  },
});

const AutoInput = z.strictObject({
  invitationId: InvitationIdSchema,
  keepExisting: z
    .boolean()
    .optional()
    .describe(
      'true (default): guests already seated stay where they are and only the rest are placed; false: everyone may move (except at locked tables)',
    ),
});

const autoSeatTool = defineTool({
  name: 'auto_seat',
  group: 'seating',
  label: 'מסדר את האורחים בשולחנות',
  description:
    "Seats the guests automatically with the seating screen's solver, by the host's rules (together/apart, near/far from the stage, dance floor and exits, accessible tables, grouping by category, minimum fill). Needs tables first (edit_seating add_table). Families are never split and tables never overfilled; whoever doesn't fit stays unseated and is reported, with any rule it had to break. The host confirms first. Undoable.",
  risk: 'R2',
  event: true,
  input: AutoInput,
  preview: async (ctx, input) => {
    const off = await featureOff(ctx, input.invitationId, ['seating', 'seating_auto']);
    if (off) return previewError(off);
    const loaded = await load(ctx, input.invitationId);
    if ('fail' in loaded) return previewError(loaded.fail);
    const { plan, units } = loaded.state;
    const keep = input.keepExisting ?? true;
    if (!plan.tables.length)
      return { error: 'no_tables', message: 'Add tables first (edit_seating add_table).' };
    const list = toPlace(plan, units, keep);
    if (!list.length) return { error: 'nothing_to_seat', message: 'Everyone coming already has a seat.' };
    const byId = unitsById(units);
    const taken = occupancy(plan, byId);
    const seats = plan.tables.reduce((n, t) => n + t.capacity, 0);
    const free = plan.tables.reduce((n, t) => n + Math.max(0, t.capacity - (taken.get(t.id) ?? 0)), 0);
    const people = list.reduce((n, u) => n + u.seats, 0);
    const seatedNow = Object.keys(plan.assignments).filter((id) => byId.has(id)).length;
    // who may move, of those who were told their table: the host decides knowing it
    const mayMove = new Set(list.map((u) => u.id));
    const told = ((await eventDayDb.notices(input.invitationId, ctx.userId))?.rows ?? [])
      .filter((n) => n.told && mayMove.has(n.unitId))
      .flatMap((n) => byId.get(n.unitId)?.name ?? []);
    return {
      title: 'הושבה אוטומטית',
      lines: [
        { label: 'יושבו', value: `${list.length} משפחות (${people} אנשים)` },
        { label: 'שולחנות', value: `${plan.tables.length} שולחנות, ${seats} מקומות (${free} פנויים)` },
        {
          label: 'מי שכבר משובץ',
          value: !seatedNow
            ? 'אין עדיין משובצים'
            : keep
              ? `${seatedNow} משפחות יישארו במקומן`
              : 'עשויים לזוז (חוץ משולחנות נעולים)',
        },
        ...(told.length
          ? [
              {
                label: 'כבר קיבלו מספר שולחן',
                value: `${told.length} משפחות, והמספר שלהן עשוי להשתנות: ${someNames(told)}`,
              },
            ]
          : []),
        { label: 'כללים', value: plan.rules.length ? `${plan.rules.length} כללי יחד/בנפרד` : 'אין' },
        ...(people > (keep ? free : seats)
          ? [{ label: 'שימו לב', value: 'אין מספיק מקומות לכולם; מי שלא ייכנס יישאר ברשימה' }]
          : []),
      ],
      link: { href: seatingHref(input.invitationId), label: 'לסידור השולחנות' },
    };
  },
  run: async (ctx, input) => {
    const off = await featureOff(ctx, input.invitationId, ['seating', 'seating_auto']);
    if (off) return off;
    const keep = input.keepExisting ?? true;
    const res = await loadChangeSave(ctx, input.invitationId, ({ plan, units }) => {
      if (!plan.tables.length) refuse('no_tables', 'Add tables first (edit_seating add_table).');
      if (!toPlace(plan, units, keep).length)
        refuse('nothing_to_seat', 'Everyone coming already has a seat.');
      const start = dropStale(plan, unitsById(units));
      const made = autoSeat(start, units, keep);
      return { ...made, same: samePlan(start, made.plan) };
    });
    if (!res.ok) return res.outcome;
    const { units } = res.state;
    const byId = unitsById(units);
    const nameOf = (id: string) => byId.get(id)?.name ?? '?';
    const seatable = seatableUnits(res.after, units);
    const newly = seatable.filter((u) => !res.before.assignments[u.id] && res.after.assignments[u.id]);
    const left = seatable.filter((u) => !res.after.assignments[u.id]);
    // those who sat somewhere already: at another table now, or without one
    const moved = units.filter((u) => {
      const from = res.before.assignments[u.id]?.tableId;
      return !!from && u.status !== 'declined' && from !== res.after.assignments[u.id]?.tableId;
    });
    const told = res.saved ? await toldAfter(ctx, input.invitationId, res.before, res.after, units) : [];
    const issues = issuesSummary(res.result, nameOf);
    return {
      ok: true,
      data: {
        changed: res.saved,
        ...(res.saved ? {} : { note: 'Nobody could be placed or moved: nothing was changed or saved.' }),
        version: res.version,
        newlySeated: { units: newly.length, people: newly.reduce((n, u) => n + u.seats, 0) },
        withoutSeat: {
          units: left.length,
          people: left.reduce((n, u) => n + u.seats, 0),
          guests: left.slice(0, 20).map((u) => u.name),
        },
        moved: { units: moved.length, guests: moved.slice(0, 20).map((u) => u.name) },
        ...toldData(told),
        keptExisting: keep,
        score: res.result.score,
        issues,
      },
      card: {
        title: res.saved ? 'ההושבה האוטומטית הסתיימה' : 'ההושבה האוטומטית לא שינתה כלום',
        lines: [
          {
            label: 'הושבו עכשיו',
            value: `${newly.length} משפחות (${newly.reduce((n, u) => n + u.seats, 0)} אנשים)`,
          },
          ...(moved.length ? [{ label: 'עברו ממקומם', value: `${moved.length} משפחות` }] : []),
          ...(told.length
            ? [{ label: 'קיבלו קודם מספר שולחן אחר', value: `${told.length} משפחות: ${someNames(told)}` }]
            : []),
          { label: 'נשארו בלי מקום', value: left.length ? `${left.length} משפחות` : 'אף אחד' },
          ...(issues.brokenHardRules.length
            ? [{ label: 'כללי חובה שלא נשמרו', value: String(issues.brokenHardRules.length) }]
            : []),
        ],
        items: left.slice(0, 10).map((u) => `${u.name} (${u.seats})`),
        link: { href: seatingHref(input.invitationId), label: 'לסידור השולחנות' },
      },
      ...(res.saved
        ? {
            undo: restoreStep(input.invitationId, res.before, res.version, 'ביטול ההושבה האוטומטית'),
            changed: ['seating' as const],
          }
        : {}),
    };
  },
});

export const seatingTools: ToolDef[] = [
  getSeating,
  editSeating,
  restoreSeating,
  readSeatingWishes,
  autoSeatTool,
];
