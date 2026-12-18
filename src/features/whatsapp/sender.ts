import 'server-only';
import { migrateDocument } from '@/features/invitations/contracts/migrate';
import type { InvitationDocument, Locale } from '@/features/invitations/contracts/types';
import { EVENT_PHRASE } from '@/features/invitations/lib/event-phrases';
import { formatDate, formatTime } from '@/features/invitations/lib/dates';
import { firstVenue } from '@/features/invitations/renderer/calendar-event';
import { hostsLine } from '@/features/invitations/lib/text';
import { serverEnv } from '@/lib/env';
import { serviceDb } from '@/lib/supabase/server';
import {
  missingTemplate,
  sendTemplate,
  unusableTemplate,
  type SendResult,
  type TemplateMessage,
} from './cloud-api';
import { templateChain, templateLanguages, valuesLocale, type TemplateLanguage } from './languages';
import { replyPayloads, withAnswerButtons } from './rsvp-buttons';
import { eventRange } from '@/features/invitations/lib/dates';
import { ogVersion } from '@/features/invitations/server/og-image';

/**
 * Sends the queued WhatsApp invitations (supabase/migrations/*_guests_accounts_messaging.sql and
 * *_guests_whatsapp_fixes.sql): claims a batch of due messages, calls the Cloud API a few at a time,
 * and records each answer — a failure refunds its credit; a temporary one (Meta's rate limits) goes
 * back to the queue and waits before its next try (3 tries); one that may have reached Meta (a
 * timeout) is never sent twice.
 */

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await serviceDb().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

/** Template parameter {{3}}: the event, with its preposition, per language (lib/event-phrases). */
export { EVENT_PHRASE } from '@/features/invitations/lib/event-phrases';

interface Claimed {
  id: string;
  invitationId: string;
  toPhone: string;
  /** this try's number (1 = the first) */
  attempts?: number;
  /** Meta held it back once (its per-person cap) and this is the try a day later */
  retried?: boolean;
  /** a sequence's message (may have waited out the night or Shabbat) */
  staged?: boolean;
  guestName: string | null;
  guestToken: string | null;
  /** the language the host set for the guest (null: the invitation's default) */
  guestLanguage?: string | null;
  /** how many people the guest is invited with (null: not set, so no answer buttons) */
  guestPartySize?: number | null;
  slug: string;
  document: unknown;
}

/** The template's languages here (INVITES_WHATSAPP_TEMPLATE_LANGS). */
export function configuredTemplateLanguages(): TemplateLanguage[] {
  const env = serverEnv();
  return templateLanguages(env.INVITES_WHATSAPP_TEMPLATE_LANGS, env.INVITES_WHATSAPP_TEMPLATE_LANG);
}

/** The template's values in a language: the hosts, the event with its preposition, the date. */
export function templateValues(
  doc: InvitationDocument,
  locale: Locale,
): { hosts: string; event: string; date: string } {
  return {
    hosts: hostsLine(doc.hosts, valuesLocale(locale, doc)),
    event: EVENT_PHRASE[locale][doc.eventType],
    date: whenLine(doc, locale, true),
  };
}

/**
 * When and where in one line — "יום שני, 2 במרץ 2026 · 19:30 · חוות אלנבי" (the year on the
 * invitation; the reminder before the event leaves it out). Time and place only when the invitation
 * has them.
 */
export function whenLine(doc: InvitationDocument, locale: Locale, year: boolean): string {
  const values = valuesLocale(locale, doc);
  const venue = firstVenue({ doc } as Parameters<typeof firstVenue>[0]);
  const date = formatDate(venue?.date ?? doc.event.date, locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(year ? { year: 'numeric' as const } : {}),
  });
  const time = formatTime(venue?.startTime ?? doc.event.startTime, locale, doc.event.timeFormat);
  const place = venue ? (venue.name[values] ?? venue.name[doc.defaultLocale] ?? '').trim() : '';
  return [date, time, place].filter(Boolean).join(' · ');
}

/**
 * What the template says for this guest in one of its languages. The button's link opens the
 * invitation in that language when the invitation has it.
 */
export function templateMessage(
  m: Claimed,
  doc: InvitationDocument,
  lang: TemplateLanguage,
  /** the template without the answer buttons (a guest invited with more than one person) */
  linkOnly = false,
): TemplateMessage {
  const page = valuesLocale(lang.locale, doc);
  const query = [
    m.guestToken ? `g=${m.guestToken}` : null,
    page !== doc.defaultLocale ? `lang=${page}` : null,
  ]
    .filter(Boolean)
    .join('&');
  return {
    to: m.toPhone,
    language: lang.code,
    guestName: m.guestName ?? '',
    ...templateValues(doc, lang.locale),
    linkSuffix: query ? `${m.slug}?${query}` : m.slug,
    ...(linkOnly
      ? { template: serverEnv().INVITES_WHATSAPP_LINK_TEMPLATE, linkInText: true }
      : rsvpButtons('invitation', m.slug, m.guestToken, invitationPicture(), ogVersion(doc))),
    ref: m.id,
  };
}

/**
 * The template without the buttons for this guest: their "yes" can't say how many (withAnswerButtons), the
 * message goes with the buttons at all (buttonKinds) and the template is named here.
 */
export function linkOnlyFor(
  kind: 'invitation' | 'reminder',
  partySize: number | null | undefined,
  token: string | null,
  doc: InvitationDocument,
): boolean {
  const env = serverEnv();
  const name =
    kind === 'invitation' ? env.INVITES_WHATSAPP_LINK_TEMPLATE : env.INVITES_WHATSAPP_REMINDER_LINK_TEMPLATE;
  return !!token && !!name && !withAnswerButtons(partySize, doc) && buttonKinds().includes(kind);
}

/**
 * With the templates that have them (buttonKinds): the guest's three answer buttons, and the
 * invitation's picture at the top — the same picture a shared link shows (`v`: the published
 * document's version, so a new design is a new address Meta fetches again).
 */
export function rsvpButtons(
  kind: 'invitation' | 'reminder',
  slug: string,
  token: string | null,
  picture = true,
  version?: string,
): { quickReplies?: string[]; headerImage?: string } {
  const env = serverEnv();
  if (!token || !buttonKinds().includes(kind)) return {};
  const v = version ? `?v=${version}` : '';
  return {
    quickReplies: replyPayloads(token),
    ...(picture ? { headerImage: `${env.INVITES_PUBLIC_BASE_URL}/i/${slug}/opengraph-image${v}` } : {}),
  };
}

/**
 * The messages that go with the answer buttons: those whose template is the one that has them (its
 * name ends in _v2, docs/whatsapp-setup.md §19). The template's name alone decides the shape of what
 * is sent — a v2 template always gets its buttons, a v1 template never — so a setting can't send one
 * the other's parameters (Meta refuses those). Going back: the old names.
 */
/**
 * The invitation's template has the picture at the top — all but the one made without it
 * (badook_invitation_text_v2: the words, the link and the answers only). A template without a header
 * refuses a message that sends one, and one with a header refuses a message without it.
 */
export function invitationPicture(): boolean {
  return !serverEnv().INVITES_WHATSAPP_TEMPLATE.includes('_text_');
}

export function buttonKinds(): ('invitation' | 'reminder')[] {
  const env = serverEnv();
  return [
    ...(env.INVITES_WHATSAPP_TEMPLATE.endsWith('_v2') ? (['invitation'] as const) : []),
    ...(env.INVITES_WHATSAPP_REMINDER_TEMPLATE.endsWith('_v2') ? (['reminder'] as const) : []),
  ];
}

/** A message for before the event (a try a day later, a sequence's held one) is pointless once it started. */
export function tooLate(retried: boolean | undefined, doc: InvitationDocument, now = Date.now()): boolean {
  if (!retried) return false;
  try {
    return eventRange(doc).start.getTime() <= now;
  } catch {
    return false;
  }
}

/**
 * Sends one claimed message in the guest's language — or, when Meta has no approved template in it,
 * in the next language of the chain (languages.ts).
 */
async function sendInLanguage(
  m: Claimed,
  doc: InvitationDocument,
  send: (m: TemplateMessage) => Promise<SendResult>,
): Promise<SendResult> {
  // a try a day later (Meta held it back), or a sequence's invitation that waited out the night or
  // Shabbat, that would arrive after the event has started: not sent
  if (tooLate(m.retried || m.staged, doc)) return { ok: false, error: 'event_started', retryable: false };
  const chain = templateChain(m.guestLanguage, doc, configuredTemplateLanguages());
  const linkOnly = linkOnlyFor('invitation', m.guestPartySize, m.guestToken, doc);
  let outcome: SendResult = { ok: false, error: 'no template language', retryable: false };
  for (const lang of chain) {
    // without the buttons; while Meta hasn't approved that template in this language, the one with them
    // (a tap on "yes" from a guest invited with more than one person then asks for the count:
    // replies.ts)
    if (linkOnly) {
      outcome = await send(templateMessage(m, doc, lang, true));
      if (!unusableTemplate(outcome)) break;
    }
    outcome = await send(templateMessage(m, doc, lang));
    if (!missingTemplate(outcome)) break;
  }
  return outcome;
}

export interface ProcessResult {
  sent: number;
  failed: number;
  retried: number;
}

const CONCURRENCY = 5;
/** How long a message waits after its first and second failed try (Meta asked us to slow down). */
export const RETRY_WAIT_SECONDS = [60, 300];

export const retryWait = (attempts: number) =>
  RETRY_WAIT_SECONDS[Math.min(Math.max(attempts, 1), RETRY_WAIT_SECONDS.length) - 1]!;

/** Sends up to `limit` queued messages (one invitation's, or any when null). */
export async function processQueue(
  invitationId: string | null,
  limit = 25,
  send: (m: TemplateMessage) => Promise<SendResult> = (m) => sendTemplate(m),
): Promise<ProcessResult> {
  const claimed = await rpc<Claimed[]>('whatsapp_claim', { p_id: invitationId, p_limit: limit });
  const result: ProcessResult = { sent: 0, failed: 0, retried: 0 };
  for (let i = 0; i < claimed.length; i += CONCURRENCY) {
    await Promise.all(
      claimed.slice(i, i + CONCURRENCY).map(async (m) => {
        // one message that can't be handled leaves the rest of the batch be
        try {
          const doc = migrateDocument(m.document);
          const outcome = await sendInLanguage(m, doc, send);
          if (outcome.ok) {
            await rpc('whatsapp_result', { p_message_id: m.id, p_wa_id: outcome.id, p_error: null });
            result.sent++;
          } else if (outcome.retryable) {
            const again = await rpc<boolean>('whatsapp_requeue', {
              p_message_id: m.id,
              p_error: outcome.error,
              p_wait_seconds: retryWait(m.attempts ?? 1),
            });
            if (again) result.retried++;
            else result.failed++;
          } else {
            await rpc('whatsapp_result', { p_message_id: m.id, p_wa_id: null, p_error: outcome.error });
            result.failed++;
          }
        } catch (err) {
          console.error('[whatsapp] message failed to process', m.id, err);
          result.failed++;
        }
      }),
    );
  }
  return result;
}

/** Guests a send left out, never charged: no WhatsApp (a landline), asked us to stop, already have it. */
export interface Skipped {
  landline: number;
  optedOut: number;
  received: number;
}

export const whatsappDb = {
  queue: (id: string, ownerId: string, guestIds: string[], priceUsd: number, resend: boolean) =>
    rpc<
      | ({ skipped?: Skipped } & (
          | { ok: true; queued: number; balance: number }
          | { ok: false; code: 'credits'; needed: number; balance: number }
          | { ok: false; code: 'nobody' }
        ))
      | null
    >('whatsapp_queue', {
      p_id: id,
      p_owner_id: ownerId,
      p_guest_ids: guestIds,
      p_price_usd: priceUsd,
      p_resend: resend,
    }),
  /** messages the page can still send now (due, or being sent) */
  pending: (id: string) => rpc<number>('whatsapp_pending', { p_id: id }),
  /** messages waiting for their next try — the scheduled job sends them */
  waiting: (id: string) => rpc<{ count: number; nextAt: string | null }>('whatsapp_waiting', { p_id: id }),
  status: (waId: string, status: string, error: string | null) =>
    rpc<boolean>('whatsapp_status', { p_wa_id: waId, p_status: status, p_error: error }),
  optOut: (phone: string, source: 'reply' | 'meta') =>
    rpc<boolean>('whatsapp_opt_out', { p_phone: phone, p_source: source }),
};
