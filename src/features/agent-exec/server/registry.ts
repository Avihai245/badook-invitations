import { z } from 'zod';
import type { HostDeps } from '@/features/invitations/server/host-api';
import type { Card, Risk } from '../types';

/**
 * The agent's tools (docs/chat-agent/PLAN.md, tool catalogue). A tool is a thin wrapper over the host
 * API the screens already use — the same validation, gates and ownership checks — with:
 *   • a risk level: R0/R1 run at once, R2/R3 become a proposal the host confirms (server/turn.ts);
 *   • a Zod input schema (sent to the model as JSON Schema, and checked again here);
 *   • `event: true` when the input names an invitation: the turn checks it is the user's before the
 *     tool runs (one central ownership check; the inner helpers don't all check it);
 *   • `untrusted: true` when its output carries text other people wrote (guests' notes, an uploaded
 *     file): after it, a write in the same turn waits for a confirmation (server/taint.ts).
 * userId never comes from the model's input: it is the session's (ToolContext).
 */

export type ToolGroup =
  'core' | 'invitation' | 'guests' | 'messages' | 'seating' | 'planning' | 'gallery' | 'account';

export interface ToolContext {
  /** the session's user: the only account the agent works in */
  userId: string;
  email: string | null;
  /** a staff member acting as this user (remote support): reads and R1 only */
  actingAs: boolean;
  /** the host API's dependencies with every gate (plan, features, admin) */
  deps: HostDeps;
  /** the site's base URL for this request (links, the day-of pages) */
  base: string;
  /** the thread's current event, if the chat is on one */
  invitationId: string | null;
  now: () => number;
  /** a table the host attached to the chat (a guest list file, parsed in the browser), by its id */
  upload: (id: string) => Promise<UploadedTable | null>;
}

/** A spreadsheet the host attached: its first sheet as text cells (the chat parses it in the browser). */
export interface UploadedTable {
  id: string;
  name: string;
  headers: string[];
  rows: string[][];
}

/** What a tool returns: data for the model, and optionally a card for the host and an undo step. */
export type ToolOutcome =
  | {
      ok: true;
      /** what the model reads (kept short: summaries, not whole documents, unless asked) */
      data: unknown;
      card?: Card;
      /** how to undo it: another tool call (risk R1 at most) */
      undo?: { tool: string; input: unknown; label: string };
      /** what the chat should reload */
      changed?: Array<'draft' | 'guests' | 'seating' | 'messages' | 'planning' | 'events'>;
      /** moves the chat to a studio page: open_studio (carryOn: the host's request goes on there), or a new event's own studio */
      open?: { href: string; carryOn: boolean };
    }
  | { ok: false; error: string; message?: string; details?: unknown };

export interface ToolDef<I = unknown> {
  name: string;
  group: ToolGroup;
  /** for the model: what it does, when to use it, what it needs */
  description: string;
  /** a few words for the "working…" line, in Hebrew */
  label: string;
  input: z.ZodType<I>;
  risk: Risk;
  /** the input has `invitationId`: checked to be the user's before run() */
  event?: boolean;
  untrusted?: boolean;
  /** not offered to the model: only an undo step runs it */
  hidden?: boolean;
  /**
   * The level in the event's current state, when it depends on it (docs/chat-agent/ANALYSIS.md: "the
   * server sets the level by the state, not the model"): archiving a published invitation, changing a
   * sequence that is already running, a large import. `risk` is the usual level; a tool that can
   * return R2 or above has a preview.
   */
  riskFor?: (ctx: ToolContext, input: I) => Promise<Risk>;
  /** R2/R3: the card the host confirms — what exactly will happen (counts, names, the text) */
  preview?: (ctx: ToolContext, input: I) => Promise<Card | { error: string; message?: string }>;
  run: (ctx: ToolContext, input: I) => Promise<ToolOutcome>;
}

/** Typed helper: keeps each tool's input type tied to its schema. */
export const defineTool = <S extends z.ZodType>(def: ToolDef<z.infer<S>> & { input: S }): ToolDef =>
  def as unknown as ToolDef;

/** undo_last_change's name: the turn runs it itself (server/turn.ts), with the thread's actions. */
export const UNDO_LAST = 'undo_last_change';

/**
 * How the app's own notes in the thread start (a confirmed card, actions.ts). A host's message always
 * starts with its context line instead, so the taint check can tell the two apart (turn.ts).
 */
export const APP_NOTE = '[note from the app]';

/** The invitation id every event tool takes. */
export const InvitationIdSchema = z.uuid().describe('The event (invitation) id, from list_events');

/** A tool's JSON Schema for the Messages API (an object schema without the $schema key). */
export function inputSchemaOf(tool: ToolDef): { type: 'object'; [k: string]: unknown } {
  const schema = z.toJSONSchema(tool.input, { io: 'input', unrepresentable: 'any' }) as Record<
    string,
    unknown
  >;
  delete schema.$schema;
  if (schema.type !== 'object') throw new Error(`agent tool ${tool.name}: input must be an object`);
  return schema as { type: 'object' };
}

/** Errors the model reads: one short code and, when it helps, a sentence. */
export const toolError = (error: string, message?: string, details?: unknown): ToolOutcome => ({
  ok: false,
  error,
  ...(message ? { message } : {}),
  ...(details !== undefined ? { details } : {}),
});

/** The host API's result as a tool outcome: its body for the model, its code on failure. */
export function fromApi(
  res: { status: number; body: unknown },
  ok: (body: Record<string, unknown>) => Omit<Extract<ToolOutcome, { ok: true }>, 'ok'>,
): ToolOutcome {
  const body = (res.body ?? {}) as Record<string, unknown>;
  if (res.status >= 400 || body.ok === false) {
    const code = typeof body.code === 'string' ? body.code : `http_${res.status}`;
    const { ok: _ok, code: _code, ...rest } = body;
    return toolError(code, API_MESSAGES[code], Object.keys(rest).length ? rest : undefined);
  }
  return { ok: true, ...ok(body) };
}

/** What the host API's codes mean, for the model to explain (in its own words, in the host's language). */
const API_MESSAGES: Record<string, string> = {
  not_found: 'No such item in this account.',
  invalid: 'The input was not valid (see details.issues).',
  conflict: 'Someone saved this at the same time; read it again and retry.',
  feature_off: "This feature isn't on for the event or its plan (details.feature).",
  premium_template: 'This design needs a paid plan.',
  premium_scene: 'The animated invitation needs a paid plan.',
  branding: 'Removing the credit needs a paid plan.',
  limit: "The plan's limit was reached.",
  translations_unreviewed: 'Machine translations wait for the host to review them in the editor first.',
  slug_taken: 'That link is taken.',
  rate: 'Too many requests; try again later.',
};
