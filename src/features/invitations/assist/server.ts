import { z } from 'zod';
import type { AiConfig, Called } from '@/features/planning/server/ai';
import type { InvitationDocument, Locale } from '../contracts/types';
import { LOCALES } from '../contracts/types';
import type { TemplateEntry } from '../templates/registry';
import { applyEdits, editDigest, tidyEdits, type EditDigest } from './edits';
import { ASSIST_TEXT_MAX } from './limits';

/**
 * POST /api/invitations/:id/assist { text, locale } — an instruction in words ("make the story warmer,
 * add questions and answers about parking, olive green instead of the gold") read into changes to the
 * invitation's draft (edits.ts): `{ answer }` for the editor to apply — as one undo step, each change
 * checked there against the document as it is then. Nothing is saved here. A plain function over
 * injected dependencies (tests/unit/invitation-assist.test.ts).
 *
 * 503 `ai_unavailable` without a model, 429 `rate_limited` past the host's daily number or the site's,
 * 422 `refused` / `not_understood` (the model declined, or nothing in its answer can be done), 502
 * `ai_failed`.
 */

export type ApiResult = { status: number; body: Record<string, unknown> };
const fail = (status: number, code: string): ApiResult => ({ status, body: { ok: false, code } });

export interface AssistAi {
  edit(input: { text: string; language: string; invitation: EditDigest }): Promise<Called>;
}

export interface AssistDeps {
  /** the host's saved draft (null: not their invitation) */
  draft(id: string, ownerId: string): Promise<InvitationDocument | null>;
  template(id: string): TemplateEntry | undefined;
  /** the event has the live gallery (its section can be added) */
  liveGallery(id: string): Promise<boolean>;
  /** null: no model is set up here — the editor doesn't offer it */
  ai: AssistAi | null;
  rateHit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
  rateKey(scope: 'account' | 'site', value: string): string;
  limits: { perAccount: number; site: number };
}

const AssistSchema = z.strictObject({
  text: z.string().trim().min(3).max(ASSIST_TEXT_MAX),
  /** the language the host is editing (the texts are written in it) */
  locale: z.enum(LOCALES).optional(),
});

export const LANGUAGE_NAMES: Record<Locale, string> = {
  he: 'Hebrew',
  en: 'English',
  ru: 'Russian',
  ar: 'Arabic',
  fr: 'French',
  es: 'Spanish',
  am: 'Amharic',
};

const DAY = 86_400;
const isUuid = (v: string) => z.uuid().safeParse(v).success;

export async function editInWords(
  userId: string,
  id: string,
  raw: unknown,
  deps: AssistDeps,
): Promise<ApiResult> {
  if (!isUuid(id)) return fail(404, 'not_found');
  const parsed = AssistSchema.safeParse(raw);
  if (!parsed.success) return fail(400, 'invalid');
  const doc = await deps.draft(id, userId);
  if (!doc) return fail(404, 'not_found');
  const entry = deps.template(doc.templateId);
  if (!entry) return fail(404, 'not_found');
  if (!deps.ai) return fail(503, 'ai_unavailable');
  const locale =
    parsed.data.locale && doc.locales.includes(parsed.data.locale) ? parsed.data.locale : doc.defaultLocale;
  const account = await deps.rateHit(deps.rateKey('account', userId), deps.limits.perAccount, DAY);
  const site = await deps.rateHit(deps.rateKey('site', 'all'), deps.limits.site, DAY);
  if (!account || !site) return fail(429, 'rate_limited');

  const ctx = { template: entry.manifest, defaults: entry.defaults, liveGallery: await deps.liveGallery(id) };
  const res = await deps.ai.edit({
    text: parsed.data.text,
    language: LANGUAGE_NAMES[locale],
    invitation: editDigest(doc, ctx, locale),
  });
  if (res.status === 'refused') return fail(422, 'refused');
  if (res.status === 'error') return fail(502, 'ai_failed');
  const answer = tidyEdits(res.json);
  if (!answer) return fail(422, 'not_understood');
  // an answer none of whose changes can be made on the draft it was written for says nothing either
  if (!answer.unclear.length && applyEdits(doc, ctx, answer, locale).done === 0)
    return fail(422, 'not_understood');
  return { status: 200, body: { ok: true, answer, locale } };
}

/** The model behind the instruction: one structured answer (planning/server/ai `ask`). */
export function assistAi(
  config: AiConfig | null,
  ask: (
    config: AiConfig,
    system: string,
    user: string,
    schema: object,
    maxTokens: number,
    fetchImpl: typeof fetch,
  ) => Promise<Called>,
  prompt: string,
  schema: object,
  fetchImpl: typeof fetch = fetch,
): AssistAi | null {
  if (!config) return null;
  return {
    edit({ text, language, invitation }) {
      const user = JSON.stringify({ language, instruction: text, invitation });
      // rewriting a few long texts is a long answer
      return ask(config, prompt, user, schema, 12_000, fetchImpl);
    },
  };
}
