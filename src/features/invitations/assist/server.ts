import { z } from 'zod';
import type { AiConfig, Called } from '@/features/planning/server/ai';
import type { InvitationDocument, Locale } from '../contracts/types';
import { LOCALES } from '../contracts/types';
import type { TemplateEntry } from '../templates/registry';
import { editDigest, tidyEdits, type EditDigest } from './edits';
import { ASSIST_TEXT_MAX } from './limits';

/**
 * POST /api/invitations/:id/assist { text, locale, ui } — an instruction in words ("make the story warmer,
 * add questions and answers about parking, olive green instead of the gold") read into changes to the
 * invitation's draft (edits.ts): `{ answer }` for the editor to apply — as one undo step, each change
 * checked there against the document as it is then. Nothing is saved here. A plain function over
 * injected dependencies (tests/unit/invitation-assist.test.ts).
 *
 * 503 `ai_unavailable` without a model, 429 `rate_limited` past the host's daily number or the site's,
 * 413 `too_large` (an invitation too long to send whole), 422 `refused` / `not_understood` (the model
 * declined, or its answer isn't one), 504 `ai_slow` (no answer inside the time a request has), 502
 * `ai_failed`. An answer the editor turns down change by change is still an answer: the host sees why.
 */

export type ApiResult = { status: number; body: Record<string, unknown> };
const fail = (status: number, code: string): ApiResult => ({ status, body: { ok: false, code } });

export interface AssistAi {
  edit(input: {
    text: string;
    language: string;
    hostLanguage: string;
    today: string;
    eventWeekday: string;
    invitation: EditDigest;
  }): Promise<Called>;
}

/** The longest invitation (as it is sent) one instruction reads; past it the answer would be cut off mid-way. */
export const DIGEST_MAX = 60_000;
/** One answer inside the ~30 s a request has on the host (lib: Amplify cuts it there). */
export const ASSIST_BUDGET_MS = 25_000;

export interface AssistDeps {
  /** the host's saved draft (null: not their invitation) */
  draft(id: string, ownerId: string): Promise<InvitationDocument | null>;
  template(id: string): TemplateEntry | undefined;
  /** what the event's plan has: the live gallery (its section can be added), the cinematic looks */
  features(id: string): Promise<{ liveGallery: boolean; cinematic: boolean }>;
  /** the host's plan includes the AI tools (billing/plans aiTools), or the event's own package does */
  allowed(id: string): Promise<boolean>;
  /** null: no model is set up here — the editor doesn't offer it */
  ai: AssistAi | null;
  rateHit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
  rateKey(scope: 'account' | 'site', value: string): string;
  limits: { perAccount: number; site: number };
  /** the moment "today" is read from (tests pin it) */
  now?: () => Date;
}

const AssistSchema = z.strictObject({
  text: z.string().trim().min(3).max(ASSIST_TEXT_MAX),
  /** the language the host is editing (the texts are written in it) */
  locale: z.enum(LOCALES).optional(),
  /** the language of the editor's screen (the notes and the reply are written in it) */
  ui: z.enum(['he', 'en']).optional(),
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

/** The calendar day it is where the event is ("YYYY-MM-DD"). */
function dayIn(timezone: string, now: Date): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

const weekdayOf = (date: string): string => {
  const at = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(at.getTime())
    ? ''
    : new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(at);
};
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
  if (!(await deps.allowed(id))) return fail(402, 'plan');
  if (!deps.ai) return fail(503, 'ai_unavailable');
  const locale =
    parsed.data.locale && doc.locales.includes(parsed.data.locale) ? parsed.data.locale : doc.defaultLocale;
  const ctx = { template: entry.manifest, defaults: entry.defaults, ...(await deps.features(id)) };
  const invitation = editDigest(doc, ctx, locale);
  // before anything is counted: an invitation too long to answer whole isn't a try
  if (JSON.stringify(invitation).length > DIGEST_MAX) return fail(413, 'too_large');
  // the host's own number first: a host past it never touches the number every host shares
  if (!(await deps.rateHit(deps.rateKey('account', userId), deps.limits.perAccount, DAY)))
    return fail(429, 'rate_limited');
  if (!(await deps.rateHit(deps.rateKey('site', 'all'), deps.limits.site, DAY)))
    return fail(429, 'rate_limited');

  const res = await deps.ai.edit({
    text: parsed.data.text,
    language: LANGUAGE_NAMES[locale],
    hostLanguage: LANGUAGE_NAMES[parsed.data.ui ?? 'he'],
    today: dayIn(doc.timezone, (deps.now ?? (() => new Date()))()),
    eventWeekday: weekdayOf(doc.event.date),
    invitation,
  });
  if (res.status === 'refused') return fail(422, 'refused');
  if (res.status === 'error') return res.error === 'timeout' ? fail(504, 'ai_slow') : fail(502, 'ai_failed');
  const answer = tidyEdits(res.json);
  if (!answer) return fail(422, 'not_understood');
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
    opts?: { budgetMs?: number },
  ) => Promise<Called>,
  prompt: string,
  schema: object,
  fetchImpl: typeof fetch = fetch,
): AssistAi | null {
  if (!config) return null;
  return {
    edit({ text, ...rest }) {
      const user = JSON.stringify({ instruction: text, ...rest });
      // a few rewritten texts and their notes (the prompt keeps an answer that small), in one go inside the time there is
      return ask(config, prompt, user, schema, 5_000, fetchImpl, { budgetMs: ASSIST_BUDGET_MS });
    },
  };
}
