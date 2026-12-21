import 'server-only';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { MAX_USER_TEXT, type AgentEvent } from '../types';
import { cancelAction, confirmAction, undoAction } from './actions';
import { agentModel } from './model';
import { agentModelTools, agentRateOk, agentRequest, agentSystem, type AgentRequest } from './request';
import { runTurn } from './turn';

/**
 * The agent's HTTP endpoints (src/app/api/agent-exec/*): JSON bodies only (with the SameSite=Lax session
 * cookie, a cross-site form can't post here), a size cap, the session's user, no caching, and no
 * internal errors leaking to the client.
 */

const NO_STORE = { 'cache-control': 'no-store' };
const json = (status: number, body: unknown) => NextResponse.json(body, { status, headers: NO_STORE });

/** The time a request may spend on model steps before the chat continues it (the host's ~30 s cap). */
const TURN_BUDGET_MS = 18_000;

async function readJson(request: Request, maxBytes: number): Promise<{ body: unknown } | Response> {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json'))
    return json(415, { ok: false, code: 'unsupported_media_type' });
  const text = await request.text();
  if (text.length > maxBytes) return json(413, { ok: false, code: 'too_large' });
  try {
    return { body: text ? JSON.parse(text) : {} };
  } catch {
    return json(400, { ok: false, code: 'invalid_json' });
  }
}

async function session(): Promise<AgentRequest | Response> {
  const req = await agentRequest();
  return 'status' in req ? json(req.status, { ok: false, code: req.code }) : req;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UPLOAD_REF = new RegExp(`^upload:${UUID}/${UUID}/${UUID}\\.(jpg|png|webp|avif)$`);

export const TurnSchema = z.strictObject({
  threadId: z.uuid().nullable().optional(),
  invitationId: z.uuid().nullable().optional(),
  text: z.string().trim().min(1).max(MAX_USER_TEXT).optional(),
  page: z.string().max(200).nullable().optional(),
  uploadId: z.uuid().nullable().optional(),
  /** a photo the host attached, already uploaded to the event's media (as the editor uploads one) */
  media: z
    .strictObject({
      // exactly what createUpload makes: upload:<user>/<event>/<uuid>.<ext> (no "..", no other folder)
      ref: z.string().regex(UPLOAD_REF),
      // photos: a video needs its poster frame, which the editor's uploader makes
      kind: z.literal('image'),
      name: z.string().max(120),
      width: z.number().int().positive().max(20000).optional(),
      height: z.number().int().positive().max(20000).optional(),
    })
    .nullable()
    .optional(),
  continue: z.boolean().optional(),
  /** the studio the bubble opened goes on with the host's request (turn.ts, TurnInput.handoff) */
  handoff: z.boolean().optional(),
  /** the bubble (questions; changes move to the studio) or the studio page */
  surface: z.enum(['bubble', 'studio']).optional(),
});

/** POST /api/agent-exec/turn — one turn, as NDJSON events (features/agent-exec/types.ts). */
export async function turnRoute(request: Request): Promise<Response> {
  const read = await readJson(request, 16 * 1024);
  if (read instanceof Response) return read;
  const parsed = TurnSchema.safeParse(read.body);
  if (!parsed.success || (!parsed.data.text && !parsed.data.continue && !parsed.data.handoff))
    return json(400, { ok: false, code: 'invalid' });
  const req = await session();
  if (req instanceof Response) return req;
  const model = agentModel();
  if (!model) return json(503, { ok: false, code: 'unavailable' });
  const input = parsed.data;
  // a photo the chat uploaded is in this account's own folder (createUpload: <user>/<event>/<uuid>)
  if (
    input.media &&
    (!input.media.ref.startsWith(`upload:${req.userId}/`) ||
      (input.invitationId && !input.media.ref.startsWith(`upload:${req.userId}/${input.invitationId}/`)))
  )
    return json(400, { ok: false, code: 'invalid' });
  try {
    if (input.text && !(await agentRateOk(req.userId))) return json(429, { ok: false, code: 'rate' });
  } catch (err) {
    console.error('[agent rate]', err);
    return json(500, { ok: false, code: 'server_error' });
  }
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (e: AgentEvent) => controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
      try {
        await runTurn(
          {
            threadId: input.threadId ?? null,
            invitationId: input.invitationId ?? null,
            text: input.text,
            page: input.page ?? null,
            uploadId: input.uploadId ?? null,
            media: input.media ?? null,
            continue: input.continue,
            handoff: input.handoff,
            surface: input.surface,
          },
          {
            ...req.deps,
            model,
            system: agentSystem(),
            modelTools: agentModelTools(),
            budgetMs: TURN_BUDGET_MS,
          },
          emit,
        );
      } catch (err) {
        console.error('[agent turn route]', err);
        emit({ type: 'error', code: 'server_error', message: 'משהו השתבש. נסו שוב בעוד רגע.' });
        emit({ type: 'done' });
      }
      controller.close();
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'x-content-type-options': 'nosniff',
      ...NO_STORE,
    },
  });
}

const ActionSchema = z.strictObject({ op: z.enum(['confirm', 'cancel', 'undo']) });

/** POST /api/agent-exec/actions/:id — the host's click on a card: confirm, cancel or undo. */
export async function actionRoute(request: Request, id: string): Promise<Response> {
  const read = await readJson(request, 1024);
  if (read instanceof Response) return read;
  const parsed = ActionSchema.safeParse(read.body);
  if (!parsed.success || !z.uuid().safeParse(id).success) return json(400, { ok: false, code: 'invalid' });
  const req = await session();
  if (req instanceof Response) return req;
  try {
    const op = parsed.data.op;
    const result =
      op === 'confirm'
        ? await confirmAction(id, req.deps)
        : op === 'cancel'
          ? await cancelAction(id, req.deps)
          : await undoAction(id, req.deps);
    return json(result.ok ? 200 : result.code === 'not_found' ? 404 : 409, result);
  } catch (err) {
    console.error('[agent action]', err);
    return json(500, { ok: false, code: 'server_error' });
  }
}

export const MAX_UPLOAD_ROWS = 5000;
const Cell = z.string().max(500);
const UploadSchema = z.strictObject({
  threadId: z.uuid().nullable().optional(),
  name: z.string().trim().min(1).max(200),
  headers: z.array(Cell).min(1).max(60),
  rows: z.array(z.array(Cell).max(60)).min(1).max(MAX_UPLOAD_ROWS),
});

/** POST /api/agent-exec/uploads — a table the host attached (parsed in the browser) → its id. */
export async function uploadRoute(request: Request): Promise<Response> {
  const read = await readJson(request, 3 * 1024 * 1024);
  if (read instanceof Response) return read;
  const parsed = UploadSchema.safeParse(read.body);
  if (!parsed.success) return json(400, { ok: false, code: 'invalid' });
  const req = await session();
  if (req instanceof Response) return req;
  try {
    const { threadId, ...table } = parsed.data;
    const id = await req.deps.store.addUpload(req.userId, threadId ?? null, table);
    return id
      ? json(201, { ok: true, uploadId: id, rows: table.rows.length })
      : json(404, { ok: false, code: 'not_found' });
  } catch (err) {
    console.error('[agent upload]', err);
    return json(500, { ok: false, code: 'server_error' });
  }
}
