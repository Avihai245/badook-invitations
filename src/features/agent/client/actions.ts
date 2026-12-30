'use client';

import { marketing } from '@/features/marketing/events';
import { frozenChanges, type ToldMap } from '@/features/event-day/freeze';
import type { NoticeRow } from '@/features/event-day/model';
import { hostApi } from '@/features/invitations/app/api';
import { applyEdits, type EditAnswer, type EditContext } from '@/features/invitations/assist/edits';
import type { InvitationDocument, Locale } from '@/features/invitations/contracts/types';
import type { GuestRecord } from '@/features/invitations/server/guests';
import { applyArrange, type ArrangeAnswer } from '@/features/seating/arrange';
import { applySolution, solverInput } from '@/features/seating/auto';
import { LIMITS, newId, type Plan, type SeatingState, type UnitInfo } from '@/features/seating/model';
import { addTable, dropStale, unitsById } from '@/features/seating/plan';
import type { SolverResult } from '@/features/seating/solver';
import type { GuestAnswer, GuestChange, NewGuestRow } from '../model/protocol';

/**
 * What an approved card does: every write goes through the product's ordinary endpoints, from the
 * host's own browser, on the event as it is at that moment (read again first — the card was drawn a
 * while ago). Nothing here decides anything: the card says what was approved, these make exactly that.
 */

export type Done<R> = { ok: true; result: R };
export type Failed = { ok: false; code: string; extra?: Record<string, unknown> };
export type Outcome<R> = Done<R> | Failed;

const failed = (code: string, extra?: Record<string, unknown>): Failed => ({ ok: false, code, extra });

type Body = Record<string, unknown> & { code?: string };

/** A response that isn't a success, as a code the cards word. */
function refusal(res: { status: number; body: Body | null }): Failed {
  if (res.status === 0) return failed('network');
  if (res.status === 401) return failed('unauthorized');
  return failed(typeof res.body?.code === 'string' ? res.body.code : 'failed', res.body ?? undefined);
}

// ─── the invitation ───────────────────────────────────────────────────────────────────────────────

export interface DraftState {
  draft: InvitationDocument;
  updatedAt: string;
}

export async function fetchDraft(id: string): Promise<Outcome<DraftState>> {
  const res = await hostApi<Body & Partial<DraftState>>(`/api/invitations/${id}`);
  if (res.ok && res.body?.draft && res.body.updatedAt)
    return { ok: true, result: { draft: res.body.draft, updatedAt: res.body.updatedAt } };
  return refusal(res);
}

export interface EditSaved {
  done: number;
  draft: InvitationDocument;
  updatedAt: string;
  /** the draft it replaced: what "undo" puts back, while nothing else has changed since */
  before: InvitationDocument;
}

/**
 * The approved changes on the draft as it is stored now. `expect`: the number of changes the card
 * showed — fewer now means the invitation changed under the offer (`changed`: ask again).
 */
export async function saveEdit(
  id: string,
  ctx: EditContext,
  answer: EditAnswer,
  locale: Locale,
  expect: number,
): Promise<Outcome<EditSaved>> {
  let state = await fetchDraft(id);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!state.ok) return state;
    const before = state.result.draft;
    const made = applyEdits(before, ctx, answer, locale);
    if (!made.done || made.done < expect) return failed('changed');
    const res = await hostApi<Body & { updatedAt?: string; draft?: InvitationDocument }>(
      `/api/invitations/${id}`,
      { method: 'PATCH', body: { draft: made.doc, updatedAt: state.result.updatedAt } },
    );
    if (res.ok && res.body?.updatedAt)
      return {
        ok: true,
        result: { done: made.done, draft: made.doc, updatedAt: res.body.updatedAt, before },
      };
    // saved somewhere else in between (an editor open in another tab): once more, on what is stored
    if (res.status === 409 && res.body?.draft && res.body.updatedAt) {
      state = { ok: true, result: { draft: res.body.draft, updatedAt: res.body.updatedAt } };
      continue;
    }
    return refusal(res);
  }
  return failed('conflict');
}

/** Puts back the draft an edit replaced — only while the draft is still the one that edit saved. */
export async function undoEdit(
  id: string,
  saved: Pick<EditSaved, 'before' | 'updatedAt'>,
): Promise<Outcome<DraftState>> {
  const res = await hostApi<Body & { updatedAt?: string }>(`/api/invitations/${id}`, {
    method: 'PATCH',
    body: { draft: saved.before, updatedAt: saved.updatedAt },
  });
  if (res.ok && res.body?.updatedAt)
    return { ok: true, result: { draft: saved.before, updatedAt: res.body.updatedAt } };
  if (res.status === 409) return failed('changed_since');
  return refusal(res);
}

export async function publishNow(id: string): Promise<Outcome<{ slug: string }>> {
  const res = await hostApi<Body & { slug?: string; version?: number }>(`/api/invitations/${id}/publish`, {
    method: 'POST',
    body: {},
  });
  if (res.ok && res.body?.slug) {
    if (res.body.version === 1) marketing('inv_publish_invitation');
    return { ok: true, result: { slug: res.body.slug } };
  }
  return refusal(res);
}

export async function createEvent(body: Record<string, unknown>): Promise<Outcome<{ id: string }>> {
  const res = await hostApi<Body & { id?: string }>('/api/invitations', { method: 'POST', body });
  if (res.ok && res.body?.id) {
    marketing('inv_create_invitation');
    return { ok: true, result: { id: res.body.id } };
  }
  return refusal(res);
}

// ─── the guests ───────────────────────────────────────────────────────────────────────────────────

export async function fetchGuests(id: string): Promise<Outcome<GuestRecord[]>> {
  const res = await hostApi<Body & { guests?: GuestRecord[] }>(`/api/invitations/${id}/guests`);
  if (res.ok && Array.isArray(res.body?.guests)) return { ok: true, result: res.body.guests };
  return refusal(res);
}

export async function addGuests(
  id: string,
  rows: readonly NewGuestRow[],
): Promise<Outcome<{ added: number; updated: number; total: number }>> {
  const res = await hostApi<Body & { added?: number; updated?: number; total?: number }>(
    `/api/invitations/${id}/guests`,
    {
      method: 'POST',
      body: {
        guests: rows.map((r) => ({
          name: r.name,
          phone: r.phone || null,
          partySize: r.partySize,
          group: r.group,
        })),
      },
    },
  );
  if (res.ok && res.body)
    return {
      ok: true,
      result: { added: res.body.added ?? 0, updated: res.body.updated ?? 0, total: res.body.total ?? 0 },
    };
  return refusal(res);
}

/** One guest's outcome in a card of many: `code` says why it was not made. */
export interface Each {
  id: string;
  name: string;
  code: string | null;
}

/** The first failure that stops everything (signed out, offline): the rest is not tried. */
const stops = (code: string) => code === 'network' || code === 'unauthorized';

/**
 * A card of many stopped in the middle: when some were already made, the card must say so (each of
 * the rest carries the reason); when none was, it simply failed.
 */
function stopped<T extends { id: string; name: string }>(
  out: Each[],
  rest: readonly T[],
  code: string,
): Outcome<Each[]> {
  if (!out.some((x) => !x.code)) return failed(code);
  return { ok: true, result: [...out, ...rest.map((x) => ({ id: x.id, name: x.name, code }))] };
}

/**
 * Each change on the guest as they are now: the form replaces the whole record, so what the card does
 * not change is sent back as it is stored (the phone, the email).
 */
export async function updateGuests(id: string, changes: readonly GuestChange[]): Promise<Outcome<Each[]>> {
  const list = await fetchGuests(id);
  if (!list.ok) return list;
  const byId = new Map(list.result.map((g) => [g.id, g]));
  const out: Each[] = [];
  for (const [i, change] of changes.entries()) {
    const g = byId.get(change.id);
    if (!g) {
      out.push({ id: change.id, name: change.name, code: 'missing' });
      continue;
    }
    // a guest who answered "coming" is never left with fewer invited than came: one without a number
    // (a name pasted alone) keeps none only while the card sets none and the server takes it
    const confirmed = g.response?.attending ? g.response.adults + g.response.children : 0;
    const res = await hostApi<Body>(`/api/invitations/${id}/guests/${g.id}`, {
      method: 'PATCH',
      body: {
        name: change.set.name ?? g.name,
        // (a placeholder that could not be put back is no phone: the stored one stays)
        phone: change.set.phone || g.phone,
        email: g.email,
        partySize: change.set.partySize ?? g.partySize ?? (confirmed > 0 ? confirmed : null),
        group: change.set.group !== undefined ? change.set.group || null : g.group,
      },
    });
    const code = res.ok ? null : refusal(res).code;
    if (code && stops(code)) return stopped(out, changes.slice(i), code);
    out.push({ id: g.id, name: g.name, code });
  }
  return { ok: true, result: out };
}

export async function removeGuests(
  id: string,
  ids: readonly string[],
): Promise<Outcome<{ deleted: number }>> {
  const res = await hostApi<Body & { deleted?: number }>(`/api/invitations/${id}/guests`, {
    method: 'DELETE',
    body: { ids },
  });
  if (res.ok) return { ok: true, result: { deleted: res.body?.deleted ?? 0 } };
  return refusal(res);
}

/**
 * How many are written down for a guest who is coming, where the host gave no number: as many as the
 * guest said themselves, or as they were invited with. The card shows this number and the saving sends it.
 */
export function comingCount(count: number | null | undefined, g: GuestRecord | undefined): number {
  const own = g?.response?.attending ? g.response.adults + g.response.children : 0;
  return Math.min(99, Math.max(1, count ?? (own || g?.partySize || 1)));
}

export async function setAnswers(id: string, answers: readonly GuestAnswer[]): Promise<Outcome<Each[]>> {
  const list = await fetchGuests(id);
  if (!list.ok) return list;
  const byId = new Map(list.result.map((g) => [g.id, g]));
  const out: Each[] = [];
  for (const [i, a] of answers.entries()) {
    const g = byId.get(a.id);
    if (!g) {
      out.push({ id: a.id, name: a.name, code: 'missing' });
      continue;
    }
    const res = await hostApi<Body>(`/api/invitations/${id}/guests/${g.id}/answer`, {
      method: 'PUT',
      body: {
        kind: 'answer',
        attending: a.attending,
        // coming without a number: as many as they said themselves, or as they were invited with
        count: a.attending ? comingCount(a.count, g) : null,
      },
    });
    const code = res.ok ? null : refusal(res).code;
    if (code && stops(code)) return stopped(out, answers.slice(i), code);
    out.push({ id: g.id, name: g.name, code });
  }
  return { ok: true, result: out };
}

// ─── the seating ──────────────────────────────────────────────────────────────────────────────────

export async function fetchSeating(id: string): Promise<Outcome<SeatingState>> {
  const res = await hostApi<Body & { state?: SeatingState }>(`/api/invitations/${id}/seating`);
  if (res.ok && res.body?.state) {
    const state = res.body.state;
    // seats of guests who are gone from the list are not carried into a save
    return { ok: true, result: { ...state, plan: dropStale(state.plan, unitsById(state.units)) } };
  }
  return refusal(res);
}

/** What each family was told (its table's number): empty where the event day's guide is not on. */
async function fetchTold(id: string): Promise<ToldMap | null> {
  const res = await hostApi<Body & { rows?: NoticeRow[] }>(`/api/invitations/${id}/seating/notices`);
  if (res.status === 403 || res.status === 404) return {};
  if (!res.ok || !Array.isArray(res.body?.rows)) return null;
  return Object.fromEntries(res.body.rows.filter((r) => r.told).map((r) => [r.unitId, r.told!]));
}

export interface SeatingSaved {
  version: number;
  plan: Plan;
  /** the plan it replaced: what "undo" puts back, while the version is still the one this save made */
  before: Plan;
  units: UnitInfo[];
}

/**
 * A change to the plan as it is stored now. `change` answers the new plan, or a code when there is
 * nothing to make. A change that moves families who were already told their table is not saved from
 * here (`frozen`, with their names): the seating screen asks about each of them.
 */
export async function changeSeating(
  id: string,
  change: (plan: Plan, units: UnitInfo[]) => Promise<Plan | Failed> | Plan | Failed,
): Promise<Outcome<SeatingSaved>> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const state = await fetchSeating(id);
    if (!state.ok) return state;
    const { plan: before, units, version } = state.result;
    const after = await change(before, units);
    if ('ok' in after) return after;
    const told = await fetchTold(id);
    if (!told) return failed('failed');
    const frozen = frozenChanges(before, after, told);
    if (frozen.length) {
      const names = unitsById(units);
      return failed('frozen', { names: frozen.map((f) => names.get(f.unitId)?.name ?? '').filter(Boolean) });
    }
    const res = await hostApi<Body & { version?: number }>(`/api/invitations/${id}/seating`, {
      method: 'POST',
      body: { version, plan: after },
    });
    if (res.ok && typeof res.body?.version === 'number')
      return { ok: true, result: { version: res.body.version, plan: after, before, units } };
    // saved somewhere else in between: once more, on what is stored
    if (res.status === 409) continue;
    return refusal(res);
  }
  return failed('conflict');
}

export async function undoSeating(
  id: string,
  saved: Pick<SeatingSaved, 'before' | 'version'>,
): Promise<Outcome<{ version: number }>> {
  const state = await fetchSeating(id);
  if (!state.ok) return state;
  if (state.result.version !== saved.version) return failed('changed_since');
  const res = await hostApi<Body & { version?: number }>(`/api/invitations/${id}/seating`, {
    method: 'POST',
    body: { version: saved.version, plan: saved.before },
  });
  if (res.ok && typeof res.body?.version === 'number')
    return { ok: true, result: { version: res.body.version } };
  if (res.status === 409) return failed('changed_since');
  return refusal(res);
}

/** `count` round tables of `seats`, each in a free spot of the hall. */
export function withTables(plan: Plan, count: number, seats: number): Plan | Failed {
  if (plan.tables.length + count > LIMITS.tables) return failed('table_limit', { max: LIMITS.tables });
  let next = plan;
  for (let i = 0; i < count; i++) next = addTable(next, 'round', null, seats).plan;
  return next;
}

/** An instruction's answer on the plan (`nothing`: no line of it changes anything now). */
export function withArrange(
  plan: Plan,
  units: UnitInfo[],
  answer: ArrangeAnswer,
  expect: number,
): Plan | Failed {
  const made = applyArrange(plan, units, answer, newId);
  if (!made.done || made.done < expect) return failed('changed');
  return made.plan;
}

/** The automatic seating on the plan (the solver runs in a worker; up to ten seconds). */
export async function withAutoSeat(
  plan: Plan,
  units: UnitInfo[],
  includePending: boolean,
  report: (result: SolverResult) => void,
): Promise<Plan | Failed> {
  if (!plan.tables.length) return failed('no_tables');
  const asked: Plan = {
    ...plan,
    layout: { ...plan.layout, settings: { ...plan.layout.settings, includePending } },
  };
  const input = solverInput(asked, units, Math.floor(Math.random() * 2 ** 31));
  if (!input.units.length) return failed('no_units');
  input.options.maxMs = 10_000;
  const { runSolver } = await import('@/features/seating/ui/auto');
  const result = await new Promise<SolverResult | null>((resolve) => {
    runSolver(input, { progress: () => {}, done: resolve, error: () => resolve(null) });
  });
  if (!result) return failed('failed');
  report(result);
  return applySolution(asked, units, result);
}
