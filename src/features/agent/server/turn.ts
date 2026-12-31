import { chatOf, eventDigest, startDigest, type EventSnapshot } from '../model/digest';
import { eventPrompt, startPrompt, tailNote } from '../model/prompt';
import {
  AGENT,
  AgentRequestSchema,
  sanitizeDetails,
  type AgentAnswer,
  type AgentFailure,
} from '../model/protocol';
import { AGENT_EVENT_SCHEMA, AGENT_START_SCHEMA } from '../model/schema';
import { scrubPhones } from '../model/paste';
import { tidyEvent, tidyStart, type CatalogTemplate } from '../model/tidy';
import type { WhoGuest } from '../model/who';
import type { AskAgentInput, AskAgentResult } from './ai';

/**
 * POST /api/agent — one turn of the agent's chat, as a plain function over injected dependencies
 * (tests/unit/agent-turn.test.ts). It reads and asks; it never writes: what the model proposes comes
 * back as cards, and the host's own browser carries out the ones they approve, through the product's
 * ordinary endpoints.
 *
 * In this order: the request's shape → the event is the host's → a model is set up → the limits, each
 * host's own (a burst first, then the day: a refused call touches as few counters as it can; there is no
 * ceiling shared by the whole site, so one busy host never stops another)
 * → the event's state → the model, inside what is left of the request's time → the answer held to the
 * contract (model/tidy.ts).
 *
 * 402 `plan` (the host's plan doesn't include it), 400 `invalid`, 404 `not_found`, 409 `archived`, 503 `ai_unavailable`, 429 `busy` (slow down) /
 * `rate_limited` (the day's number), 504 `ai_slow`, 422 `refused` / `not_understood`, 502 `ai_failed`.
 */

export type ApiResult = { status: number; body: Record<string, unknown> };
const fail = (status: number, code: AgentFailure): ApiResult => ({ status, body: { ok: false, code } });

export interface AgentEvent {
  id: string;
  status: 'draft' | 'published' | 'archived';
  timezone: string;
}

export interface AgentDeps {
  /** null: no model is set up here, or the agent is switched off — the app doesn't offer it */
  ai: ((input: AskAgentInput) => Promise<AskAgentResult>) | null;
  brand: string;
  /** the host's event (null: not theirs) */
  event(id: string, ownerId: string): Promise<AgentEvent | null>;
  /** the event as the model reads it, and the guests an answer may name */
  snapshot(
    id: string,
    ownerId: string,
  ): Promise<{ snapshot: EventSnapshot; guests: WhoGuest[]; refs: Map<string, string> }>;
  /** what the start chat needs: the host's events, their plan's room, the designs */
  start(user: { id: string; email: string | null }): Promise<{
    events: { name: string; date: string; status: string }[];
    plan: { name: string; canCreate: boolean; publishesPremium: boolean };
    catalog: CatalogTemplate[];
  }>;
  /** the host's plan includes the AI tools (billing/plans aiTools), or this event's own package does */
  paid(user: { id: string; email: string | null }, eventId?: string): Promise<boolean>;
  /** a member of the team working in the host's account: their own id (their use isn't the host's) */
  actingStaff(): Promise<string | null>;
  rateHit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
  rateKey(scope: 'minute' | 'day', value: string): string;
  /** every limit is a host's own (or a team member's, in a host's account) */
  limits: { perMinute: number; perDay: number };
  now?: () => Date;
}

const DAY = 86_400;

/** The calendar day it is in a timezone ("YYYY-MM-DD"). */
function dayIn(timezone: string, now: Date): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export async function agentTurn(
  user: { id: string; email: string | null },
  raw: unknown,
  deps: AgentDeps,
  /** when the request came in (the model gets what is left of its time) */
  startedAt: number = Date.now(),
): Promise<ApiResult> {
  const parsed = AgentRequestSchema.safeParse(raw);
  if (!parsed.success) return fail(400, 'invalid');
  // the device swaps every phone the host types for a placeholder before it sends; the server's own net
  // under it: a phone that still arrives (an older tab, another client) never goes on to the model
  const req = {
    ...parsed.data,
    turns: parsed.data.turns.map((t) => ({ ...t, text: scrubPhones(t.text) })),
    ...(parsed.data.details
      ? {
          details: Object.fromEntries(
            Object.entries(parsed.data.details).map(([k, v]) => [
              k,
              // (a detail holds no phone: one that came in is taken out, not marked)
              typeof v === 'string'
                ? scrubPhones(v)
                    .replace(/\s*\[tel\]/g, '')
                    .trim()
                : v,
            ]),
          ) as typeof parsed.data.details,
        }
      : {}),
  };
  const now = (deps.now ?? (() => new Date()))();

  const event = req.eventId ? await deps.event(req.eventId, user.id) : null;
  if (req.eventId && !event) return fail(404, 'not_found');
  if (event?.status === 'archived') return fail(409, 'archived');
  if (!deps.ai) return fail(503, 'ai_unavailable');

  // the team's own use, in a host's account, is counted on the member — never on the host
  const staff = await deps.actingStaff();
  if (!staff && !(await deps.paid(user, event?.id))) return fail(402, 'plan');
  const who = staff ? `staff:${staff}` : user.id;
  if (!(await deps.rateHit(deps.rateKey('minute', who), deps.limits.perMinute, 60))) return fail(429, 'busy');
  if (!(await deps.rateHit(deps.rateKey('day', who), deps.limits.perDay, DAY)))
    return fail(429, 'rate_limited');

  const hostTexts = req.turns.filter((t) => t.role === 'user').map((t) => t.text);
  const ask = async (input: Omit<AskAgentInput, 'budgetMs'>): Promise<AskAgentResult | ApiResult> => {
    const budgetMs = AGENT.budgetMs - (Date.now() - startedAt);
    if (budgetMs < AGENT.minAttemptMs) return fail(504, 'ai_slow');
    const t0 = Date.now();
    const res = await deps.ai!({ ...input, budgetMs });
    // sizes and time only: never a word of the conversation
    console.info(
      `[agent] ${input.profile} turn: ${res.status}${res.status === 'error' ? ` (${res.error})` : ''} in ${Date.now() - t0}ms` +
        (res.status === 'ok' && res.usage
          ? `, tokens in ${res.usage.input} out ${res.usage.output} cache read ${res.usage.cacheRead} write ${res.usage.cacheWrite}`
          : ''),
    );
    return res;
  };
  const failed = (res: AskAgentResult): ApiResult | null => {
    if (res.status === 'refused') return fail(422, 'refused');
    if (res.status === 'error') {
      if (res.error === 'timeout') return fail(504, 'ai_slow');
      if (res.error === 'not_json' || res.error === 'cut_short') return fail(422, 'not_understood');
      return fail(502, 'ai_failed');
    }
    return null;
  };

  let answer: AgentAnswer;
  if (!event) {
    const start = await deps.start(user);
    const known = sanitizeDetails(req.details ?? {});
    const today = dayIn(req.tz, now);
    const res = await ask({
      profile: 'start',
      system: startPrompt(deps.brand, req.ui, start.catalog),
      state: startDigest(known, start.events, start.plan),
      messages: chatOf(req.turns, tailNote(today, req.ui)),
      schema: AGENT_START_SCHEMA,
    });
    if ('body' in res) return res;
    const bad = failed(res);
    if (bad) return bad;
    answer = tidyStart((res as { json: unknown }).json, {
      known,
      catalog: start.catalog,
      paid: start.plan.publishesPremium,
      canCreate: start.plan.canCreate,
      today,
      hostText: hostTexts.join('\n'),
    });
  } else {
    const { snapshot, guests, refs } = await deps.snapshot(event.id, user.id);
    const res = await ask({
      profile: 'event',
      system: eventPrompt(deps.brand, req.ui),
      state: eventDigest(snapshot, hostTexts.slice(-4)),
      messages: chatOf(req.turns, tailNote(dayIn(event.timezone, now), req.ui)),
      schema: AGENT_EVENT_SCHEMA,
    });
    if ('body' in res) return res;
    const bad = failed(res);
    if (bad) return bad;
    answer = tidyEvent((res as { json: unknown }).json, {
      guests: snapshot.guests ? guests : [],
      refs,
      seating: snapshot.plan.seating,
      seatingSwitchedOff: snapshot.plan.seatingSwitchedOff,
      seatingAuto: snapshot.plan.seatingAuto,
      hostText: hostTexts.join('\n'),
    });
  }
  return { status: 200, body: { ok: true, answer } };
}
