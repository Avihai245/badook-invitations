import { createHash, randomUUID } from 'node:crypto';
import type { AgentEvent, Card, Risk } from '../types';
import type { ModelCall, ModelMessage, ModelTool } from './model';
import { contextLine } from './prompt';
import type { ToolContext, ToolDef, ToolOutcome } from './registry';
import type { ActionDeps } from './actions';
import type { ActionRecord, AgentStore } from './store';
import { APP_NOTE, UNDO_LAST } from './registry';

/**
 * One turn of the agent: the host's message → model steps → tools → the answer, as a stream of
 * events (types.ts). The rules the plan sets (docs/chat-agent/PLAN.md, phase 1):
 *   • one turn per thread at a time (a lease);
 *   • a time budget: past it the turn stops between steps and the chat asks to continue — the
 *     conversation is saved after every step, so nothing is lost;
 *   • every tool call is checked here, not by the model: the input against its schema, the event
 *     against the session's account (central ownership), the risk level (R2/R3 → a proposal the host
 *     confirms; a staff member acting as the host gets reads and R1 only);
 *   • a tool_use_id runs once: a retried step finds the action recorded before;
 *   • taint: after a tool whose output carries other people's text, R1 writes in the same turn wait
 *     for the host's confirmation too.
 */

export interface TurnDeps {
  store: AgentStore;
  model: ModelCall;
  system: string;
  tools: readonly ToolDef[];
  modelTools: ModelTool[];
  /** the request's tool context without the per-thread parts */
  ctx: Omit<ToolContext, 'invitationId' | 'upload'>;
  /** who acts: the host, or the staff member acting as them */
  actorId: string;
  /** ms this request may spend on model steps before asking the chat to continue */
  budgetMs: number;
  /** how long a proposal stays valid (ms) */
  proposalTtlMs?: number;
  /** the time zone for "today" */
  timeZone?: string;
}

export interface TurnInput {
  threadId: string | null;
  invitationId: string | null;
  text?: string;
  page?: string | null;
  uploadId?: string | null;
  /** a photo the host attached (uploaded by the chat to the event's media) */
  media?: { ref: string; kind: 'image'; name: string; width?: number; height?: number } | null;
  /** go on after a `continue` event */
  continue?: boolean;
  /**
   * The studio opened by the bubble's open_studio: the agent goes on with the host's request from there.
   * Only an app note is added (never text the model wrote), so the host's own message still decides
   * the turn's taint; honoured only right after a turn that called open_studio.
   */
  handoff?: boolean;
  /**
   * Where the chat is: the bubble (questions; to change anything it opens the studio) or the studio
   * page (the work, with the invitation beside it). Absent: the studio's rules.
   */
  surface?: Surface;
}

export type Surface = 'bubble' | 'studio';

/** What the bubble may run itself: reads, its own buttons, the move to the studio and an undo. */
const BUBBLE_TOOLS = new Set(['open_studio', 'offer_choices', UNDO_LAST]);
const BUBBLE_ONLY_READS = {
  error: 'open_studio_first',
  message:
    'This is the small chat window. To make or change anything, call open_studio (with the event, if there is one) and stop; the studio page opens with the invitation in view and carries on with the host’s request there.',
};

const MAX_STEPS = 12;
const HISTORY = 400;
const PROPOSAL_TTL = 30 * 60_000;
/** a model step's own allowance: the next one doesn't start with less than this left */
const STEP_RESERVE_MS = 9_000;

export const riskRank = (r: Risk) => Number(r.slice(1));

/**
 * A tool's level for this call: its riskFor in the current state (a failure to read the state counts as
 * R2: the host confirms), then R1 after other people's text in this turn becomes R2.
 */
export async function effectiveRisk(
  tool: ToolDef,
  ctx: ToolContext,
  input: unknown,
  tainted = false,
): Promise<Risk> {
  let risk: Risk = tool.risk;
  if (tool.riskFor) {
    risk = await tool.riskFor(ctx, input).catch((): Risk => (riskRank(tool.risk) >= 2 ? tool.risk : 'R2'));
  }
  return risk === 'R1' && tainted ? 'R2' : risk;
}

/** A stable hash of a tool's input (sorted keys), bound to the tool's name. */
export function inputHash(tool: string, input: unknown): string {
  const stable = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(stable)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v as object)
              .sort()
              .map((k) => [k, stable((v as Record<string, unknown>)[k])]),
          )
        : v;
  return createHash('sha256')
    .update(`${tool}\n${JSON.stringify(stable(input) ?? null)}`)
    .digest('hex');
}

type Block = { type: string; [k: string]: unknown };
const blocksOf = (m: { content: unknown }): Block[] =>
  Array.isArray(m.content) ? (m.content as Block[]) : [{ type: 'text', text: String(m.content) }];

/**
 * Whether the current turn (since the host's last typed message) already read other people's text —
 * from the conversation itself, so it holds across a `continue`. A message that is a reply of an
 * offer_choices button is not a fresh word from the host: the model wrote that text (maybe after
 * reading a guest's note), so the turn that offered it decides (docs/chat-agent/COUNCIL-2.md).
 */
export function tainted(
  history: ReadonlyArray<{ role: string; content: unknown }>,
  tools: readonly ToolDef[],
): boolean {
  const untrusted = new Set(tools.filter((t) => t.untrusted).map((t) => t.name));
  return taintedAt(history, history.length - 1, untrusted, 0);
}

/** Whether the turn holding message `from` (scanning back to the host's typed message) read other people's text. */
function taintedAt(
  history: ReadonlyArray<{ role: string; content: unknown }>,
  from: number,
  untrusted: ReadonlySet<string>,
  depth: number,
): boolean {
  if (depth > 20) return true;
  for (let i = from; i >= 0; i--) {
    const m = history[i]!;
    const blocks = blocksOf(m);
    if (m.role === 'user' && blocks.some((b) => b.type === 'text')) {
      // the app's own note (a confirmed card, actions.ts) is not the host typing: the turn goes on
      if (isAppNote(blocks)) continue;
      const offers = offersOf(history, i, saidIn(blocks));
      if (offers.length === 0) return false;
      // a tapped button, from any card still on screen: the turns that offered it decide
      return offers.some((at) => taintedAt(history, at, untrusted, depth + 1));
    }
    if (m.role === 'assistant' && blocks.some((b) => b.type === 'tool_use' && untrusted.has(String(b.name))))
      return true;
  }
  // no word of the host's in the window: it starts in the middle of a long turn, whose start (and
  // any read of other people's text there) fell out of it
  return history.length > 0;
}

/**
 * Whether the conversation's last turn (since the host's last message) moved to the studio with
 * open_studio, and nothing has gone on since: a hand-off is honoured once, right after it.
 */
export function handedOff(history: ReadonlyArray<{ role: string; content: unknown }>): boolean {
  const failed = new Set<unknown>();
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i]!;
    const blocks = blocksOf(m);
    if (m.role === 'user' && blocks.some((b) => b.type === 'text')) return false;
    for (const b of blocks) if (b.type === 'tool_result' && b.is_error) failed.add(b.tool_use_id);
    // only a studio that did open (an archived or unknown event's call fails, and opens nothing)
    if (
      m.role === 'assistant' &&
      blocks.some((b) => b.type === 'tool_use' && b.name === 'open_studio' && !failed.has(b.id))
    )
      return true;
  }
  return false;
}

/** Whether a stored user message is the app's own note (actions.ts), never the host's words. */
const isAppNote = (blocks: Block[]) =>
  blocks.some((b) => b.type === 'text' && typeof b.text === 'string' && b.text.startsWith(APP_NOTE));

/** The host's words in a stored message: the text after the context line (contextLine, "[…]\n"). */
function saidIn(blocks: Block[]): string {
  const text = blocks.find((b) => b.type === 'text')?.text;
  const s = typeof text === 'string' ? text : '';
  return (s.startsWith('[') && s.includes('\n') ? s.slice(s.indexOf('\n') + 1) : s).trim();
}

/** The messages before `at` whose offer_choices offered `said` as a button's reply (any card, not only the latest). */
function offersOf(
  history: ReadonlyArray<{ role: string; content: unknown }>,
  at: number,
  said: string,
): number[] {
  const found: number[] = [];
  for (let i = at - 1; i >= 0; i--) {
    const m = history[i]!;
    if (m.role !== 'assistant') continue;
    const offered = blocksOf(m)
      .filter((b) => b.type === 'tool_use' && b.name === 'offer_choices')
      .some((offer) =>
        ((offer.input as { choices?: { reply?: unknown }[] } | undefined)?.choices ?? []).some(
          (c) => typeof c.reply === 'string' && c.reply.trim() === said,
        ),
      );
    if (offered) found.push(i);
  }
  return found;
}

const toolResult = (id: string, value: unknown, isError = false) => ({
  type: 'tool_result' as const,
  tool_use_id: id,
  content: JSON.stringify(value).slice(0, 60_000),
  ...(isError ? { is_error: true } : {}),
});

/** Runs a tool's input check + the central ownership check; the parsed input, or an error outcome. */
export async function checkCall(
  tool: ToolDef,
  raw: unknown,
  ctx: ToolContext,
): Promise<{ input: unknown; invitationId: string | null } | { error: Extract<ToolOutcome, { ok: false }> }> {
  const parsed = tool.input.safeParse(raw ?? {});
  if (!parsed.success)
    return {
      error: {
        ok: false,
        error: 'invalid_input',
        details: parsed.error.issues
          .slice(0, 12)
          .map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  const input = parsed.data as Record<string, unknown>;
  const invitationId = typeof input?.invitationId === 'string' ? input.invitationId : null;
  if (tool.event) {
    if (!invitationId)
      return { error: { ok: false, error: 'invalid_input', message: 'invitationId is required' } };
    // the one ownership check: another account's event is "not found", like one that doesn't exist
    const own = await ctx.deps.db.get(invitationId, ctx.userId).catch(() => null);
    if (!own) return { error: { ok: false, error: 'not_found', message: 'No such event in this account.' } };
  }
  return { input: parsed.data, invitationId };
}

/** Runs a tool and never throws: a failure is an error outcome the model reads. */
export async function safeRun(tool: ToolDef, ctx: ToolContext, input: unknown): Promise<ToolOutcome> {
  try {
    return await tool.run(ctx, input);
  } catch (err) {
    console.error('[agent tool]', tool.name, err);
    return {
      ok: false,
      error: 'server_error',
      message: 'The action failed on the server. Nothing more is known.',
    };
  }
}

export async function runTurn(
  input: TurnInput,
  deps: TurnDeps,
  emit: (e: AgentEvent) => void,
): Promise<void> {
  const started = Date.now();
  const { store } = deps;
  const owner = deps.ctx.userId;
  const thread = await store.openThread(owner, input.threadId, input.invitationId);
  if (!thread) {
    emit({ type: 'error', code: 'not_found', message: 'השיחה לא נמצאה.' });
    emit({ type: 'done' });
    return;
  }
  emit({ type: 'thread', threadId: thread.id, invitationId: thread.invitationId });
  const token = randomUUID();
  if (!(await store.lease(owner, thread.id, token, 90))) {
    emit({ type: 'error', code: 'busy', message: 'אני עדיין עובד על הבקשה הקודמת. רגע אחד.' });
    emit({ type: 'done' });
    return;
  }
  const ctx: ToolContext = {
    ...deps.ctx,
    invitationId: thread.invitationId,
    upload: (id) => store.getUpload(owner, id),
  };
  try {
    if (input.text) {
      const upload = input.uploadId ? await store.getUpload(owner, input.uploadId) : null;
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: deps.timeZone ?? 'Asia/Jerusalem' }).format(
        new Date(deps.ctx.now()),
      );
      const line = contextLine({
        today,
        invitationId: thread.invitationId,
        page: input.page ?? null,
        surface: input.surface ?? 'studio',
        upload: upload
          ? { id: upload.id, name: upload.name, rows: upload.rows.length, headers: upload.headers }
          : null,
        media: input.media ?? null,
      });
      await store.addMessage(owner, thread.id, 'user', [{ type: 'text', text: `${line}\n${input.text}` }]);
    } else if (input.handoff) {
      const history = await store.messages(owner, thread.id, HISTORY);
      if (!handedOff(history)) {
        emit({ type: 'done' });
        return;
      }
      await store.addMessage(owner, thread.id, 'user', [
        {
          type: 'text',
          text: `${APP_NOTE} The studio is open now [chat: studio${thread.invitationId ? ` | event in view: ${thread.invitationId}` : ''}]: the host sees the invitation beside the chat. Carry on with their request from the bubble, as they asked it; don't ask them to repeat it.`,
        },
      ]);
    }

    for (let step = 0; step < MAX_STEPS; step++) {
      const history = await store.messages(owner, thread.id, HISTORY);
      const last = history.at(-1);
      // nothing to answer: the conversation ends with the assistant's reply
      if (!last || last.role !== 'user') break;
      const left = deps.budgetMs - (Date.now() - started);
      if (step > 0 && left < STEP_RESERVE_MS) {
        emit({ type: 'continue' });
        return;
      }
      const response = await deps.model({
        system: deps.system,
        tools: deps.modelTools,
        messages: history.map((m) => ({ role: m.role, content: m.content }) as ModelMessage),
        timeoutMs: Math.max(left, STEP_RESERVE_MS) + 6_000,
      });
      // an empty answer is never stored (a thread with one is refused by the API from then on)
      if (!response.content.length) {
        emit({ type: 'error', code: 'server_error', message: 'משהו השתבש. נסו שוב בעוד רגע.' });
        break;
      }
      await store.addMessage(owner, thread.id, 'assistant', response.content);
      // a refusal is said once, in the app's words below
      if (response.stop_reason !== 'refusal')
        for (const b of response.content)
          if (b.type === 'text' && b.text.trim()) emit({ type: 'text', text: b.text });

      if (response.stop_reason === 'refusal') {
        emit({ type: 'text', text: 'אני לא יכול לעזור בזה. אפשר לעזור במשהו אחר באירוע?' });
        break;
      }
      if (response.stop_reason === 'max_tokens') {
        emit({ type: 'error', code: 'too_long', message: 'התשובה נקטעה. נסו לבקש חלק קטן יותר.' });
        break;
      }
      const calls = response.content.filter((b) => b.type === 'tool_use');
      if (response.stop_reason !== 'tool_use' || !calls.length) break;

      const results = [];
      for (const call of calls) {
        if (call.type !== 'tool_use') continue;
        const history2 = [...history, { role: 'assistant', content: response.content }];
        results.push(
          await handleCall(
            call.id,
            call.name,
            call.input,
            ctx,
            deps,
            thread.id,
            tainted(history2, deps.tools),
            emit,
            input.surface ?? 'studio',
          ),
        );
      }
      await store.addMessage(owner, thread.id, 'user', results);
      if (step === MAX_STEPS - 1) emit({ type: 'continue' });
    }
  } catch (err) {
    console.error('[agent turn]', err);
    emit({ type: 'error', code: 'server_error', message: 'משהו השתבש. נסו שוב בעוד רגע.' });
  } finally {
    await store.release(owner, thread.id, token).catch(() => undefined);
  }
  emit({ type: 'done' });
}

/**
 * An undo that puts back a whole earlier draft (restore_draft) would also wipe every change made after
 * it — another edit in the chat, or the host's own in the editor. It runs only while the draft is still
 * the one that change saved (its updatedAt).
 */
export async function draftMovedOn(deps: Pick<ActionDeps, 'ctx'>, rec: ActionRecord): Promise<boolean> {
  if (rec.undo?.tool !== 'restore_draft' || !rec.invitationId) return false;
  const saved = (rec.result as { updatedAt?: unknown } | null)?.updatedAt;
  if (typeof saved !== 'string') return false;
  const inv = await deps.ctx.deps.db.get(rec.invitationId, deps.ctx.userId).catch(() => null);
  return !!inv && inv.updatedAt !== saved;
}

/**
 * "תחזיר כמו שהיה": the thread's latest change that has an undo, undone by the agent itself — the same
 * step as the card's undo button (its undo tool, run as R1; one that needs a confirmation stays on the
 * card), and never past a newer change to the same draft.
 */
async function undoLast(
  toolUseId: string,
  ctx: ToolContext,
  deps: TurnDeps,
  threadId: string,
  isTainted: boolean,
  emit: (e: AgentEvent) => void,
) {
  const owner = ctx.userId;
  const done = (await deps.store.actions(owner, threadId))
    .filter((a) => a.status === 'done' && a.undo)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const rec = done[0];
  if (!rec)
    return toolResult(
      toolUseId,
      { error: 'nothing_to_undo', message: 'No change in this conversation to undo.' },
      true,
    );
  emit({ type: 'tool', name: UNDO_LAST, label: 'מבטל את השינוי' });
  if (await draftMovedOn(deps, rec))
    return toolResult(
      toolUseId,
      {
        error: 'newer_change',
        message:
          'The draft changed after that change (in the chat or the editor). Undoing it would wipe the newer changes: put back the specific values instead with edit_invitation.',
      },
      true,
    );
  const tool = deps.tools.find((t) => t.name === rec.undo!.tool);
  if (!tool) return toolResult(toolUseId, { error: 'not_undoable' }, true);
  const uctx = { ...ctx, invitationId: rec.invitationId };
  const checked = await checkCall(tool, rec.undo!.input, uctx);
  if ('error' in checked) return toolResult(toolUseId, checked.error, true);
  if (riskRank(await effectiveRisk(tool, uctx, checked.input, isTainted)) >= 2)
    return toolResult(
      toolUseId,
      {
        error: 'needs_card',
        message:
          'This undo needs the host’s confirmation: ask them to press the undo button on that change’s card.',
      },
      true,
    );
  if (!(await deps.store.finishAction(owner, rec.id, ['done'], 'undone', {})))
    return toolResult(toolUseId, { error: 'not_undoable' }, true);
  const out = await safeRun(tool, uctx, checked.input);
  if (!out.ok) {
    await deps.store.finishAction(owner, rec.id, ['undone'], 'done', { error: out.error });
    return toolResult(toolUseId, out, true);
  }
  emit({ type: 'card', card: out.card ?? { title: rec.undo!.label } });
  for (const what of out.changed ?? []) emit({ type: 'changed', what });
  return toolResult(toolUseId, { undone: rec.tool, label: rec.undo!.label });
}

/**
 * A call id already used in this thread by another call (another tool or other input): a provider
 * that repeats ids would otherwise get the earlier action's result, or its card, for this call.
 */
const reusedId = (rec: { existing?: boolean; tool: string; inputHash: string }, tool: string, hash: string) =>
  !!rec.existing && (rec.tool !== tool || rec.inputHash !== hash);
const DUPLICATE_ID = {
  error: 'duplicate_call_id',
  message: 'This call reused the id of an earlier, different call, so nothing was done. Call the tool again.',
};

/** One tool call: checks, then a read, a reversible write, or a proposal. Returns its tool_result. */
async function handleCall(
  toolUseId: string,
  name: string,
  raw: unknown,
  ctx: ToolContext,
  deps: TurnDeps,
  threadId: string,
  isTainted: boolean,
  emit: (e: AgentEvent) => void,
  surface: Surface = 'studio',
) {
  const tool = deps.tools.find((t) => t.name === name && !t.hidden);
  if (!tool) return toolResult(toolUseId, { error: 'unknown_tool' }, true);
  // the bubble only asks and reads: a change happens in the studio, where the host sees it
  if (surface === 'bubble' && tool.risk !== 'R0' && !BUBBLE_TOOLS.has(tool.name))
    return toolResult(toolUseId, BUBBLE_ONLY_READS, true);
  if (tool.name === UNDO_LAST) return undoLast(toolUseId, ctx, deps, threadId, isTainted, emit);
  const checked = await checkCall(tool, raw, ctx);
  if ('error' in checked) return toolResult(toolUseId, checked.error, true);
  const { input, invitationId } = checked;
  emit({ type: 'tool', name: tool.name, label: tool.label });

  // the level in this state; a write after reading other people's text waits for the host
  const risk = await effectiveRisk(tool, ctx, input, isTainted);
  if (ctx.actingAs && riskRank(risk) >= 2)
    return toolResult(
      toolUseId,
      {
        error: 'staff_restricted',
        message: 'Acting as the host, only reads and reversible changes are allowed.',
      },
      true,
    );

  if (risk === 'R0') {
    const out = await safeRun(tool, ctx, input);
    if (out.ok && out.card) emit({ type: 'card', card: out.card });
    if (out.ok && out.open) emit({ type: 'open', ...out.open });
    return toolResult(toolUseId, out.ok ? out.data : out, !out.ok);
  }

  const owner = ctx.userId;
  const hash = inputHash(tool.name, input);
  if (risk === 'R1') {
    const rec = await deps.store.createAction(owner, {
      threadId,
      actorId: deps.actorId,
      invitationId,
      tool: tool.name,
      input,
      inputHash: hash,
      risk,
      toolUseId,
      status: 'running',
      card: null,
      expiresAt: null,
    });
    if (!rec) return toolResult(toolUseId, { error: 'server_error' }, true);
    if (reusedId(rec, tool.name, hash)) return toolResult(toolUseId, DUPLICATE_ID, true);
    // the same model step again: the action ran already
    if (rec.existing) return toolResult(toolUseId, rec.result ?? { status: rec.status });
    const out = await safeRun(tool, ctx, input);
    await finish(deps.store, owner, rec, out);
    if (out.ok) {
      if (out.card)
        emit({
          type: 'card',
          card: out.card,
          ...(out.undo ? { undo: { actionId: rec.id, label: out.undo.label } } : {}),
        });
      for (const what of out.changed ?? []) emit({ type: 'changed', what });
      if (out.open) emit({ type: 'open', ...out.open });
    }
    return toolResult(toolUseId, out.ok ? out.data : out, !out.ok);
  }

  // R2/R3: a proposal with the exact card the host confirms
  const card = tool.preview
    ? await tool.preview(ctx, input).catch(() => ({ error: 'server_error' }))
    : defaultCard(tool);
  if ('error' in card) return toolResult(toolUseId, card, true);
  const expiresAt = new Date(ctx.now() + (deps.proposalTtlMs ?? PROPOSAL_TTL)).toISOString();
  const rec = await deps.store.createAction(owner, {
    threadId,
    actorId: deps.actorId,
    invitationId,
    tool: tool.name,
    input,
    inputHash: hash,
    risk,
    toolUseId,
    status: 'pending',
    card,
    expiresAt,
  });
  if (!rec) return toolResult(toolUseId, { error: 'server_error' }, true);
  if (reusedId(rec, tool.name, hash)) return toolResult(toolUseId, DUPLICATE_ID, true);
  if (!rec.existing)
    emit({ type: 'proposal', proposal: { actionId: rec.id, risk, tool: tool.name, card, expiresAt } });
  return toolResult(toolUseId, {
    status: 'awaiting_confirmation',
    actionId: rec.id,
    note: 'Nothing was done yet. The host sees a confirmation card with these details; tell them briefly what will happen and that they can confirm it on the card.',
    card,
  });
}

const defaultCard = (tool: ToolDef): Card => ({ title: tool.label });

async function finish(store: AgentStore, owner: string, rec: ActionRecord, out: ToolOutcome) {
  await store.finishAction(owner, rec.id, ['running'], out.ok ? 'done' : 'failed', {
    result: out.ok ? out.data : out,
    undo: out.ok ? (out.undo ?? null) : null,
    error: out.ok ? null : out.error,
  });
}
