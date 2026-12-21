import type { Card, Proposal } from '../types';
import { APP_NOTE, type ToolContext, type ToolDef, type ToolOutcome } from './registry';
import type { ActionRecord, AgentStore } from './store';
import { checkCall, draftMovedOn, effectiveRisk, inputHash, riskRank, safeRun } from './turn';

/**
 * The host's clicks on the chat's cards: confirm or cancel a proposal (R2/R3), undo a change.
 *   • A proposal runs once (claimed with the hash of its stored input), before it expires, after the
 *     same checks as at the start: its input against the schema, the event against the account, and
 *     its preview again (so a card isn't confirmed on stale numbers: a send to "40 guests" that would
 *     now reach 400 fails instead).
 *   • A staff member acting as the host can't confirm (R2/R3 are the host's own decisions).
 *   • Undo runs the step the tool recorded; an undo that is itself significant (R2+) becomes a new
 *     proposal instead.
 * Each outcome is noted in the conversation, so the model knows what happened.
 */

export interface ActionDeps {
  store: AgentStore;
  tools: readonly ToolDef[];
  ctx: Omit<ToolContext, 'invitationId' | 'upload'>;
  actorId: string;
  proposalTtlMs?: number;
}

export type ActionResult =
  | {
      ok: true;
      status: 'done' | 'canceled' | 'undone' | 'proposed';
      card?: Card;
      undo?: { actionId: string; label: string };
      proposal?: Proposal;
      changed?: string[];
      /** the chat moves on to this studio (a new event's, create_invitation) */
      open?: { href: string; carryOn: boolean };
    }
  | { ok: false; code: string; message?: string };

const fail = (code: string, message?: string): ActionResult => ({ ok: false, code, message });

const toolCtx = (deps: ActionDeps, rec: ActionRecord): ToolContext => ({
  ...deps.ctx,
  invitationId: rec.invitationId,
  upload: (id) => deps.store.getUpload(deps.ctx.userId, id),
});

async function note(deps: ActionDeps, rec: ActionRecord, text: string) {
  await deps.store
    .addMessage(deps.ctx.userId, rec.threadId, 'user', [{ type: 'text', text: `${APP_NOTE} ${text}` }])
    .catch(() => undefined);
}

const brief = (v: unknown) => JSON.stringify(v ?? null).slice(0, 1500);

export async function confirmAction(actionId: string, deps: ActionDeps): Promise<ActionResult> {
  const owner = deps.ctx.userId;
  if (deps.ctx.actingAs) return fail('staff_restricted', 'רק בעל החשבון יכול לאשר פעולה כזו.');
  const rec = await deps.store.getAction(owner, actionId);
  if (!rec) return fail('not_found');
  if (rec.status !== 'pending') return fail(rec.status === 'expired' ? 'expired' : 'not_pending');
  const tool = deps.tools.find((t) => t.name === rec.tool);
  if (!tool || riskRank(rec.risk) < 2) return fail('not_found');
  // the stored input still hashes to what was proposed, and the claim is single use
  const claimed = await deps.store.claimAction(owner, actionId, inputHash(rec.tool, rec.input));
  if (!claimed) return fail('expired', 'פג תוקף ההצעה או שכבר טופלה. בקשו שוב.');
  const ctx = toolCtx(deps, claimed);
  const checked = await checkCall(tool, claimed.input, ctx);
  if ('error' in checked) return failed(deps, claimed, checked.error);
  // the same preview, now: the facts behind the card still hold
  if (tool.preview) {
    const card = await tool.preview(ctx, checked.input).catch(() => ({ error: 'server_error' }) as const);
    if ('error' in card)
      return failed(deps, claimed, {
        ok: false,
        error: card.error,
        message: 'message' in card ? card.message : undefined,
      });
  }
  const out = await safeRun(tool, ctx, checked.input);
  if (!out.ok) return failed(deps, claimed, out);
  await deps.store.finishAction(owner, claimed.id, ['running'], 'done', {
    result: out.data,
    undo: out.undo ?? null,
  });
  await note(
    deps,
    claimed,
    `The host confirmed ${claimed.tool} (action ${claimed.id}). Result: ${brief(out.data)}`,
  );
  return {
    ok: true,
    status: 'done',
    card: out.card,
    ...(out.undo ? { undo: { actionId: claimed.id, label: out.undo.label } } : {}),
    changed: out.changed,
    ...(out.open ? { open: out.open } : {}),
  };
}

async function failed(
  deps: ActionDeps,
  rec: ActionRecord,
  out: Extract<ToolOutcome, { ok: false }>,
): Promise<ActionResult> {
  await deps.store.finishAction(deps.ctx.userId, rec.id, ['running'], 'failed', {
    result: out,
    error: out.error,
  });
  await note(deps, rec, `The host confirmed ${rec.tool} (action ${rec.id}) but it failed: ${brief(out)}`);
  return fail(out.error, out.message);
}

export async function cancelAction(actionId: string, deps: ActionDeps): Promise<ActionResult> {
  const owner = deps.ctx.userId;
  const rec = await deps.store.getAction(owner, actionId);
  if (!rec) return fail('not_found');
  if (!(await deps.store.finishAction(owner, actionId, ['pending'], 'canceled', {})))
    return fail('not_pending');
  await note(deps, rec, `The host canceled ${rec.tool} (action ${rec.id}). Nothing was done.`);
  return { ok: true, status: 'canceled' };
}

export async function undoAction(actionId: string, deps: ActionDeps): Promise<ActionResult> {
  const owner = deps.ctx.userId;
  const rec = await deps.store.getAction(owner, actionId);
  if (!rec) return fail('not_found');
  if (rec.status !== 'done' || !rec.undo) return fail('not_undoable');
  if (await draftMovedOn(deps, rec))
    return fail(
      'newer_change',
      'ההזמנה השתנתה מאז השינוי הזה, וביטול שלו היה מוחק גם את מה שבא אחריו. בקשו ממני בצ׳אט להחזיר את מה שצריך.',
    );
  const tool = deps.tools.find((t) => t.name === rec.undo!.tool);
  if (!tool) return fail('not_undoable');
  const ctx = toolCtx(deps, rec);
  const checked = await checkCall(tool, rec.undo.input, ctx);
  if ('error' in checked) return fail(checked.error.error, checked.error.message);

  // a significant undo (deleting what was added, archiving a published page) is a proposal of its own
  const risk = await effectiveRisk(tool, ctx, checked.input);
  if (riskRank(risk) >= 2) {
    if (ctx.actingAs) return fail('staff_restricted');
    const card = tool.preview
      ? await tool.preview(ctx, checked.input).catch(() => ({ error: 'server_error' }))
      : { title: tool.label };
    if ('error' in card) return fail(card.error);
    const expiresAt = new Date(ctx.now() + (deps.proposalTtlMs ?? 30 * 60_000)).toISOString();
    const proposal = await deps.store.createAction(owner, {
      threadId: rec.threadId,
      actorId: deps.actorId,
      invitationId: checked.invitationId,
      tool: tool.name,
      input: checked.input,
      inputHash: inputHash(tool.name, checked.input),
      risk,
      toolUseId: null,
      status: 'pending',
      card,
      expiresAt,
    });
    if (!proposal) return fail('server_error');
    return {
      ok: true,
      status: 'proposed',
      proposal: { actionId: proposal.id, risk, tool: tool.name, card, expiresAt },
    };
  }

  // claim the original first: a double click undoes once
  if (!(await deps.store.finishAction(owner, rec.id, ['done'], 'undone', {}))) return fail('not_undoable');
  const out = await safeRun(tool, ctx, checked.input);
  if (!out.ok) {
    await deps.store.finishAction(owner, rec.id, ['undone'], 'done', { error: out.error });
    return fail(out.error, out.message);
  }
  await note(deps, rec, `The host undid ${rec.tool} (action ${rec.id}) with ${tool.name}.`);
  return { ok: true, status: 'undone', card: out.card ?? { title: rec.undo.label }, changed: out.changed };
}
