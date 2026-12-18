import 'server-only';
import { z } from 'zod';
import { nudgeAfter } from '@/features/admin/server/nudge';
import { messagePriceIls } from '@/features/billing/plans';
import { LOCALES, type Locale } from '@/features/invitations/contracts/types';
import { formatIls, whatsappReach } from '@/features/invitations/lib/guest-list';
import { wasSent } from '@/features/invitations/lib/guest-status';
import { loadGuestsPage, type GuestRecord, type GuestsPageData } from '@/features/invitations/server/guests';
import { cancelSchedule, getSchedule, setSchedule } from '@/features/scheduler/server/api';
import { scheduleDeps, scheduleRunDeps } from '@/features/scheduler/server/deps';
import { recipients as scheduledRecipients, type NoticeRow } from '@/features/scheduler/server/run';
import { isTimeZone, localExists, localMoment } from '@/features/scheduler/time';
import { SEND_KINDS, sendPath, type ScheduledSend, type SendKind } from '@/features/scheduler/types';
import { continueSending, sendInvitations } from '@/features/whatsapp/api';
import {
  MESSAGE_KINDS,
  renderMessage,
  type EventValues,
  type MessageKind,
} from '@/features/whatsapp/catalog';
import {
  cancelScheduledSend as cancelScheduledSendApi,
  continueMessages,
  hubState,
  loadHub,
  saveSchedule,
  sendMessages,
  type HubData,
  type StoredStage,
} from '@/features/whatsapp/hub';
import {
  AUDIENCES,
  estimateStage,
  MESSAGE_AUDIENCE,
  pendingStage,
  PRESETS,
  STAGE_KINDS,
  validateSchedule,
  zonedParts,
  type Audience,
  type EstimateGuest,
  type Preset,
  type StageDraft,
  type StageStatus,
} from '@/features/whatsapp/schedule';
import { fillTemplate, GALLERY_TEMPLATE_TEXT } from '@/features/whatsapp/template-text';
import { serverEnv } from '@/lib/env';
import {
  defineTool,
  fromApi,
  InvitationIdSchema,
  toolError,
  type ToolContext,
  type ToolDef,
  type ToolOutcome,
} from '../server/registry';
import type { Card, CardLine } from '../types';

/**
 * The messages group (docs/chat-agent/PLAN.md, phase 5; ANALYSIS.md §5.3): the guests' WhatsApp as
 * thin wrappers over the functions the screens call — the hub's state, the template texts, the three
 * send pipelines (the invitation: whatsapp/api.ts; the other approved messages: hub.ts sendMessages;
 * the gallery link and the album's thank-you at a date: features/scheduler), and the smart sequence
 * (hub.ts saveSchedule, one tool per action so each has one risk level).
 *
 * The audience is resolved here exactly as the send dialogs do it (guests/WhatsAppDialog planFor,
 * messages/SendDialog): who the system's number can't reach is left out, and so is who already has
 * the invitation unless `resend`. `consent: true` is set only in run(), which the turn calls after
 * the host clicked the card (an R3 proposal); the model never sends it.
 */

// ─── words for the cards (Hebrew) ────────────────────────────────────────────────────────────────

const KIND_HE: Record<MessageKind, string> = {
  invitation: 'ההזמנה',
  reminder: 'תזכורת לאישור הגעה',
  event_reminder: 'תזכורת לאירוע',
  event_update: 'עדכון פרטי האירוע',
  thanks: 'תודה',
  album: 'תודה עם האלבום',
};
const AUDIENCE_HE: Record<Audience | 'unsent' | 'guests' | 'group', string> = {
  not_received: 'מי שעוד לא קיבל את ההזמנה',
  unanswered: 'מי שקיבל ועוד לא ענה',
  attending: 'מי שאישר הגעה',
  declined: 'מי שלא מגיע',
  all: 'כל המוזמנים',
  arrived: 'מי שהגיע לאירוע',
  unsent: 'מי שעוד לא קיבל',
  guests: 'מוזמנים שנבחרו',
  group: 'קבוצה',
};
const PRESET_HE: Record<Preset, string> = {
  basic: 'בסיסי',
  advanced: 'מתקדם',
  smart: 'חכם',
  premium: 'פרימיום',
};
const SEND_KIND_HE: Record<SendKind, string> = {
  gallery_link: 'הקישור לגלריה',
  album_thanks: 'התודה עם האלבום',
};
const STATUS_HE: Record<StageStatus, string> = {
  scheduled: 'מתוזמן',
  done: 'נשלח',
  failed: 'נכשל',
  missed: 'הוחמץ',
  canceled: 'בוטל',
};
const CONSENT_LINE: CardLine = {
  label: 'הסכמה',
  value: 'באישור את/ה מצהיר/ה שהאורחים מצפים לקבל ממך הודעות ב־WhatsApp',
};
const CHANNEL_LINE: CardLine = { label: 'ערוץ', value: 'WhatsApp, מהמספר של המערכת (קרדיט להודעה)' };

const SAMPLE_NAMES = 8;
const EXCERPT = 220;
const MAX_IDS = 5000;

const messagesLink = (id: string) => ({
  href: `/app/invitations/${id}/guests/whatsapp`,
  label: 'למסך ההודעות',
});
const guestsLink = (id: string) => ({ href: `/app/invitations/${id}/guests`, label: 'לרשימת המוזמנים' });

const excerpt = (text: string) => (text.length > EXCERPT ? `${text.slice(0, EXCERPT).trimEnd()}…` : text);
const dmy = (iso: string) => iso.split('-').reverse().join('.');
const when = (date: string, time: string) => `${dmy(date)} ${time}`;

function sampleItems(names: readonly string[]): string[] {
  const shown = names.slice(0, SAMPLE_NAMES);
  return names.length > shown.length ? [...shown, `ועוד ${names.length - shown.length}`] : shown;
}

/** n messages: their price, and the balance they come out of. */
function costLines(n: number, priceIls: number, credits: number, unlimited: boolean): CardLine[] {
  return [
    {
      label: 'עלות',
      value: `${n} × ${formatIls(priceIls, 'he')} = ${formatIls(Math.round(n * priceIls * 100) / 100, 'he')}`,
    },
    { label: 'יתרה', value: unlimited ? 'ללא הגבלה' : `${credits} הודעות` },
  ];
}

/** The language a preview is written in: the one asked for, the invitation's own, else the first there is. */
function previewLocale(
  values: HubData['values'],
  preferred: Locale | undefined,
  fallback: Locale,
): Locale | null {
  const have = Object.keys(values) as Locale[];
  if (preferred && have.includes(preferred)) return preferred;
  if (have.includes(fallback)) return fallback;
  return have[0] ?? null;
}

// ─── the event's data the cards need ─────────────────────────────────────────────────────────────

interface SendContext {
  page: GuestsPageData;
  hub: HubData;
}

/** The guests page and the hub, as the send screens load them (null: not the user's event). */
async function sendContext(ctx: ToolContext, id: string): Promise<SendContext | null> {
  const [page, hub] = await Promise.all([
    loadGuestsPage(id, { id: ctx.userId, email: ctx.email }, 'he', ctx.base),
    loadHub(id, ctx.userId),
  ]);
  return page && hub ? { page, hub } : null;
}

const notFound = { error: 'not_found', message: 'No such event in this account.' };

// ─── audiences ───────────────────────────────────────────────────────────────────────────────────

const GuestIdsSchema = z
  .array(z.uuid())
  .min(1)
  .max(MAX_IDS)
  .describe('The guests, by id (from the guests tools); required when audience is "guests"');
const GroupSchema = z
  .string()
  .min(1)
  .max(80)
  .describe('The guest group, exactly as on the guest list; required when audience is "group"');

/** Who the base audience is before reach: the dialog's choice ("unsent", "all", chosen ids, a group). */
function chosen(
  guests: readonly GuestRecord[],
  input: { guestIds?: string[]; group?: string },
  audience: 'guests' | 'group',
): GuestRecord[] | { error: string; message: string } {
  if (audience === 'guests') {
    if (!input.guestIds?.length) return { error: 'invalid', message: 'audience "guests" needs guestIds.' };
    const ids = new Set(input.guestIds);
    const found = guests.filter((g) => ids.has(g.id));
    if (found.length !== ids.size)
      return {
        error: 'unknown_guests',
        message: `${ids.size - found.length} of the guest ids are not on this event's list.`,
      };
    return found;
  }
  const group = input.group?.trim().toLowerCase();
  if (!group) return { error: 'invalid', message: 'audience "group" needs group.' };
  const found = guests.filter((g) => (g.group ?? '').trim().toLowerCase() === group);
  if (!found.length)
    return {
      error: 'empty_group',
      message: 'No guest is in that group (check the group names on the guest list).',
    };
  return found;
}

interface Plan {
  send: GuestRecord[];
  skipped: Partial<Record<'noPhone' | 'landline' | 'optedOut' | 'queued' | 'received' | 'answered', number>>;
}
const skip = (plan: Plan, why: keyof Plan['skipped']) => {
  plan.skipped[why] = (plan.skipped[why] ?? 0) + 1;
};
const SKIP_HE: Record<keyof Plan['skipped'], string> = {
  noPhone: 'בלי טלפון',
  landline: 'טלפון קווי',
  optedOut: 'ביקשו לא לקבל הודעות',
  queued: 'כבר בתור לשליחה',
  received: 'כבר קיבלו',
  answered: 'כבר ענו',
};
const skippedLine = (plan: Plan): CardLine | null => {
  const parts = Object.entries(plan.skipped)
    .filter(([, n]) => n)
    .map(([k, n]) => `${SKIP_HE[k as keyof Plan['skipped']]}: ${n}`);
  return parts.length ? { label: 'לא יקבלו', value: parts.join(' · ') } : null;
};

/** The invitation's recipients, as guests/WhatsAppDialog plans them. */
function invitationPlan(base: readonly GuestRecord[], resend: boolean): Plan {
  const plan: Plan = { send: [], skipped: {} };
  for (const g of base) {
    const reach = whatsappReach(g);
    if (reach !== 'ok') skip(plan, reach);
    else if (g.sendStatus === 'queued') skip(plan, 'queued');
    else if (!wasSent(g)) plan.send.push(g);
    else if (resend) plan.send.push(g);
    else skip(plan, 'received');
  }
  return plan;
}

/** Another message's recipients, as messages/SendDialog plans them (a reminder skips who answered). */
function messagePlan(base: readonly GuestRecord[], kind: MessageKind): Plan {
  const plan: Plan = { send: [], skipped: {} };
  for (const g of base) {
    const reach = whatsappReach(g);
    if (reach !== 'ok') skip(plan, reach);
    else if (kind === 'reminder' && g.response) skip(plan, 'answered');
    else plan.send.push(g);
  }
  return plan;
}

/** A sequence audience as the guest list stands now (schedule.ts estimateStage's "now"). */
function audienceNow(g: GuestRecord, audience: Exclude<Audience, 'arrived'>): boolean {
  switch (audience) {
    case 'all':
      return true;
    case 'not_received':
      return !wasSent(g) && !g.response;
    case 'unanswered':
      return wasSent(g) && !g.response;
    case 'attending':
      return g.response?.attending === true;
    case 'declined':
      return g.response?.attending === false;
  }
}

/** The usual stops before a send: WhatsApp set up, the invitation published, enough credits. */
function sendBlocked(page: GuestsPageData, n: number): { error: string; message: string } | null {
  if (!page.whatsapp.configured)
    return { error: 'not_configured', message: "The system's WhatsApp number isn't set up on this site." };
  if (!page.published)
    return { error: 'not_published', message: 'Publish the invitation before sending it.' };
  if (!n)
    return {
      error: 'nobody',
      message:
        'Nobody in that audience can get this message (see the skipped reasons with get_messaging_state).',
    };
  if (n > MAX_IDS) return { error: 'too_many', message: `At most ${MAX_IDS} guests per send.` };
  if (!page.unlimited && n > page.credits)
    return {
      error: 'credits',
      message: `This send needs ${n} message credits and the account has ${page.credits}. The host can buy messages on the billing page.`,
    };
  return null;
}

// ─── the send results ────────────────────────────────────────────────────────────────────────────

const num = (v: unknown) => (typeof v === 'number' ? v : 0);

/** A send's answer for the model: counts only, and what to do about the rest. */
function sendData(body: Record<string, unknown>, pipeline: 'invitations' | 'messages') {
  const pending = num(body.pending);
  return {
    queued: num(body.queued),
    sent: num(body.sent),
    failed: num(body.failed),
    pending,
    waiting: num(body.waiting),
    ...(body.retryAt ? { retryAt: body.retryAt } : {}),
    ...(body.balance !== undefined ? { balance: body.balance } : {}),
    ...(body.skipped ? { skipped: body.skipped } : {}),
    ...(pending > 0 ? { next: `call continue_sending with pipeline "${pipeline}" to send the rest` } : {}),
  };
}

function progressCard(title: string, d: ReturnType<typeof sendData>, id: string): Card {
  return {
    title,
    lines: [
      { label: 'נשלחו', value: String(d.sent) },
      ...(d.queued ? [{ label: 'בתור', value: String(d.queued) }] : []),
      { label: 'נותרו לשליחה', value: String(d.pending) },
      ...(d.failed ? [{ label: 'נכשלו', value: String(d.failed) }] : []),
      ...(d.waiting ? [{ label: 'ממתינות לניסיון נוסף', value: String(d.waiting) }] : []),
    ],
    link: messagesLink(id),
  };
}

// ─── get_messaging_state ─────────────────────────────────────────────────────────────────────────

const StateInput = z.strictObject({ invitationId: InvitationIdSchema });

const getMessagingState = defineTool({
  name: 'get_messaging_state',
  group: 'messages',
  label: 'בודק את מצב ההודעות',
  description:
    "The event's WhatsApp messaging state: whether the system's WhatsApp is set up, the price per message and the credit balance; which message kinds are approved here (invitation, reminder, event_reminder, thanks, album); the invitation's delivery counts on the guest list (sent, not sent, queued, failed, unreachable); the smart sequence (preset, status, each stage with its time, message, audience, status and its messages by status); counts of recent messages by kind and status; and the dated sends (gallery link / album thank-you). Read this before proposing any send.",
  input: StateInput,
  risk: 'R0',
  event: true,
  async run(ctx, { invitationId }) {
    const res = await hubState(ctx.userId, invitationId);
    if (res.status >= 400) return fromApi(res, () => ({ data: null }));
    const hub = (res.body as { hub: HubData }).hub;
    const [page, dated] = await Promise.all([
      loadGuestsPage(invitationId, { id: ctx.userId, email: ctx.email }, 'he', ctx.base),
      getSchedule(ctx.userId, invitationId, scheduleDeps()).catch(() => null),
    ]);
    if (!page) return toolError('not_found', notFound.message);

    const reach = { ok: 0, noPhone: 0, landline: 0, optedOut: 0 };
    const invitation = {
      guests: page.guests.length,
      sent: 0,
      notSent: 0,
      queued: 0,
      failed: 0,
      waitingRetry: 0,
    };
    for (const g of page.guests) {
      reach[whatsappReach(g)]++;
      if (wasSent(g)) invitation.sent++;
      else invitation.notSent++;
      if (g.sendStatus === 'queued') invitation.queued++;
      if (g.sendStatus === 'failed') invitation.failed++;
      if (g.retryAt) invitation.waitingRetry++;
    }
    const history: Partial<Record<MessageKind, Record<string, number>>> = {};
    for (const h of hub.history) {
      const byStatus = (history[h.kind] ??= {});
      byStatus[h.status] = (byStatus[h.status] ?? 0) + 1;
    }
    const sends = dated && dated.status < 400 ? ((dated.body.sends ?? []) as ScheduledSend[]) : null;
    return {
      ok: true,
      data: {
        whatsapp: {
          configured: page.whatsapp.configured,
          published: page.published,
          priceIls: page.whatsapp.priceIls,
          credits: page.credits,
          unlimited: page.unlimited,
          templateLanguages: page.whatsapp.langs.map((l) => l.locale),
        },
        approvedKinds: hub.approved,
        albumAvailable: hub.album,
        plan: hub.plan,
        event: {
          timeZone: hub.timeZone,
          date: hub.eventDate,
          startTime: hub.startTime,
          rsvpDeadline: hub.rsvpDeadline,
        },
        invitation: { ...invitation, reach },
        sequence: hub.schedule
          ? {
              preset: hub.schedule.preset,
              status: hub.schedule.status,
              consentGiven: !!hub.schedule.consentAt,
              activatedAt: hub.schedule.activatedAt,
            }
          : null,
        stages: hub.stages.map((s) => {
          const at = zonedParts(Date.parse(s.sendAt), hub.timeZone);
          return {
            key: s.key,
            kind: s.kind,
            message: s.message,
            audience: s.audience,
            ...(s.label ? { label: s.label } : {}),
            date: at.date,
            time: at.time,
            enabled: s.enabled,
            status: s.status,
            ...(s.outcome
              ? {
                  outcome: {
                    ok: s.outcome.ok,
                    ...(s.outcome.code ? { code: s.outcome.code } : {}),
                    ...(s.outcome.queued !== undefined ? { queued: s.outcome.queued } : {}),
                  },
                }
              : {}),
            messages: s.stats,
          };
        }),
        recentMessages: { byKind: history, rows: hub.history.length },
        // messages set for a time with schedule_message (the "send" tab's "later"); cancel_scheduled_message
        scheduledMessages: hub.scheduledSends.map((s) => {
          const at = zonedParts(Date.parse(s.sendAt), hub.timeZone);
          return {
            sendId: s.id,
            kind: s.kind,
            guests: s.guests,
            date: at.date,
            time: at.time,
            status: s.status,
            ...(s.outcome ? { outcome: s.outcome } : {}),
          };
        }),
        datedSends: sends
          ? sends.map((s) => ({
              kind: s.kind,
              date: s.date,
              time: s.time,
              timeZone: s.timeZone,
              audience: s.audience,
              status: s.status,
              ...(s.result ? { result: s.result } : {}),
              ...(s.error ? { error: s.error } : {}),
            }))
          : null,
        ...(dated && dated.status < 400 ? { datedSendsReady: dated.body.ready } : {}),
      },
    };
  },
});

// ─── preview_message_text ────────────────────────────────────────────────────────────────────────

const PREVIEW_KINDS = [...MESSAGE_KINDS, 'gallery_link'] as const;

const PreviewInput = z.strictObject({
  invitationId: InvitationIdSchema,
  kind: z
    .enum(PREVIEW_KINDS)
    .describe(
      'The message: one of the approved WhatsApp templates (invitation, reminder, event_reminder, thanks, album) or the gallery link',
    ),
  locale: z.enum(LOCALES).optional().describe("The language to show it in (default: the invitation's own)"),
  guestName: z
    .string()
    .min(1)
    .max(60)
    .optional()
    .describe('A guest name to greet in the sample (default: a sample name)'),
});

const SAMPLE_GUEST: Partial<Record<Locale, string>> = { he: 'דנה', ar: 'دانة', ru: 'Дана' };

/**
 * The message as the guests get it: in the template in use for its kind here — the invitation and
 * the RSVP reminder with the answer buttons only once their _v2 templates are the ones set
 * (hub.rsvpButtons), else the first templates' words and link button. With the buttons the link is
 * in the text and the three answers are the only buttons.
 */
function asSent(
  hub: Pick<HubData, 'rsvpButtons'>,
  kind: MessageKind,
  locale: Locale,
  guest: string,
  v: EventValues,
) {
  const on = hub.rsvpButtons.includes(kind);
  const { replies, ...m } = renderMessage(kind, locale, guest, v, on);
  return on && replies ? { ...m, button: null, link: null, replies } : m;
}

const previewMessageText = defineTool({
  name: 'preview_message_text',
  group: 'messages',
  label: 'מכין תצוגה של ההודעה',
  description:
    "The exact text a WhatsApp message will have for a sample guest, filled with this event's details: its body, footer and button. Every kind is a fixed Meta-approved template per language (the host can't change the wording; what changes is the kind, the audience, the time and the guest's language). Also tells whether the kind is approved here and which languages there are.",
  input: PreviewInput,
  risk: 'R0',
  event: true,
  async run(ctx, input) {
    const hub = await loadHub(input.invitationId, ctx.userId);
    if (!hub) return toolError('not_found', notFound.message);
    const locale = previewLocale(hub.values, input.locale, 'he');
    const values = locale ? hub.values[locale] : undefined;
    if (!locale || !values) return toolError('no_values', 'The event has no message values yet.');
    const guest = input.guestName ?? SAMPLE_GUEST[locale] ?? 'Dana';
    const languages = Object.keys(hub.values);
    if (input.kind === 'gallery_link') {
      const t = GALLERY_TEMPLATE_TEXT[locale];
      const body = fillTemplate(t.body, [guest, values.hosts]);
      return {
        ok: true,
        data: {
          kind: input.kind,
          locale,
          languages,
          body,
          footer: t.footer,
          button: t.button,
          link: 'gallery',
        },
        card: { title: 'הקישור לגלריה: כך תיראה ההודעה', lines: [{ label: 'נוסח', value: body }] },
      };
    }
    const m = asSent(hub, input.kind, locale, guest, values);
    // the answer buttons go only to a guest invited alone (rsvp-buttons.ts withAnswerButtons): a guest
    // invited with more than one person gets the same message without them, the count theirs to give
    // at the link
    const withoutButtons =
      'replies' in m && m.replies && (input.kind === 'invitation' || input.kind === 'reminder')
        ? renderMessage(input.kind, locale, guest, values, true, true).body
        : null;
    const approved =
      input.kind === 'album'
        ? hub.approved.includes('album') && hub.album
        : hub.approved.includes(input.kind);
    return {
      ok: true,
      data: {
        kind: input.kind,
        locale,
        languages,
        approved,
        ...m,
        ...(withoutButtons
          ? {
              answerButtonsOnlyFor:
                'guests whose invited count is set to exactly 1, when the hosts do not allow more guests (no count set: no buttons)',
              bodyForGuestsOfMoreThanOne: withoutButtons,
            }
          : {}),
      },
      card: {
        title: `${KIND_HE[input.kind]}: כך תיראה ההודעה`,
        lines: [
          { label: 'נוסח', value: m.body },
          ...('replies' in m && m.replies
            ? [{ label: 'כפתורי תשובה', value: m.replies.join(' · ') }]
            : m.button
              ? [{ label: 'כפתור', value: m.button }]
              : []),
        ],
      },
    };
  },
});

// ─── send_invitations ────────────────────────────────────────────────────────────────────────────

const SendInvitationsInput = z.strictObject({
  invitationId: InvitationIdSchema,
  audience: z
    .enum(['unsent', 'all', 'guests', 'group'])
    .describe(
      'Who: "unsent" every guest the invitation has not reached yet; "all" the whole list; "guests" the guestIds; "group" one guest group',
    ),
  guestIds: GuestIdsSchema.optional(),
  group: GroupSchema.optional(),
  resend: z
    .boolean()
    .optional()
    .describe('Also send again (and pay again) to guests who already have the invitation. Default false'),
});
type SendInvitationsInput = z.infer<typeof SendInvitationsInput>;

async function planInvitations(ctx: ToolContext, input: SendInvitationsInput) {
  const sc = await sendContext(ctx, input.invitationId);
  if (!sc) return notFound;
  const { guests } = sc.page;
  const base =
    input.audience === 'unsent'
      ? guests.filter((g) => !wasSent(g))
      : input.audience === 'all'
        ? [...guests]
        : chosen(guests, input, input.audience);
  if ('error' in base) return base;
  return { ...sc, plan: invitationPlan(base, input.resend ?? false) };
}

const sendInvitationsTool = defineTool({
  name: 'send_invitations',
  group: 'messages',
  label: 'מכין שליחת הזמנות ב־WhatsApp',
  description:
    "Send the invitation on WhatsApp from the system's number (one credit per message) to an audience. This only PROPOSES the send: the host sees a card with the exact recipients, who is skipped and why, the cost and the balance, and confirms it themselves (that click is also their statement that the guests expect the message). Guests without a mobile, who opted out, or who already have the invitation (unless resend) are left out and never charged. The first 25 go out at once; if some remain, use continue_sending. The invitation must be published. For reminders, thanks or the album use send_message.",
  input: SendInvitationsInput,
  risk: 'R3',
  event: true,
  async preview(ctx, input) {
    const r = await planInvitations(ctx, input);
    if ('error' in r) return r;
    const { page, hub, plan } = r;
    const n = plan.send.length;
    const blocked = sendBlocked(page, n);
    if (blocked) return blocked;
    const locale = previewLocale(hub.values, undefined, page.locale);
    const values = locale ? hub.values[locale] : undefined;
    const text =
      locale && values ? asSent(hub, 'invitation', locale, plan.send[0]?.name ?? '', values).body : null;
    const skipped = skippedLine(plan);
    return {
      title: `שליחת ההזמנה ב־WhatsApp ל־${n} מוזמנים`,
      lines: [
        {
          label: 'נמענים',
          value: `${n} (${AUDIENCE_HE[input.audience]}${input.group ? `: ${input.group}` : ''})`,
        },
        ...(skipped ? [skipped] : []),
        ...(input.resend ? [{ label: 'שליחה חוזרת', value: 'גם למי שכבר קיבל, בתשלום נוסף' }] : []),
        CHANNEL_LINE,
        ...costLines(n, page.whatsapp.priceIls, page.credits, page.unlimited),
        { label: 'מתי', value: 'עכשיו: 25 הראשונות מיד, השאר ברצף' },
        ...(text ? [{ label: 'נוסח', value: excerpt(text) }] : []),
        CONSENT_LINE,
      ],
      items: sampleItems(plan.send.map((g) => g.name)),
      link: guestsLink(input.invitationId),
    };
  },
  async run(ctx, input) {
    const r = await planInvitations(ctx, input);
    if ('error' in r) return toolError(r.error, r.message);
    const guestIds = r.plan.send.map((g) => g.id);
    if (!guestIds.length) return toolError('nobody', 'Nobody in that audience can get the invitation now.');
    const res = await sendInvitations(ctx.userId, input.invitationId, {
      guestIds,
      consent: true,
      resend: input.resend ?? false,
    });
    if (res.status < 400) nudgeAfter('message');
    return fromApi(res, (body) => {
      const data = sendData(body, 'invitations');
      return {
        data,
        card: progressCard('ההזמנה נשלחת ב־WhatsApp', data, input.invitationId),
        changed: ['messages', 'guests'],
      };
    });
  },
});

// ─── send_message ────────────────────────────────────────────────────────────────────────────────

const SEND_KINDS_NOW = MESSAGE_KINDS.filter((k) => k !== 'invitation') as [
  Exclude<MessageKind, 'invitation'>,
  ...Exclude<MessageKind, 'invitation'>[],
];
const MESSAGE_AUDIENCES = [
  'all',
  'not_received',
  'unanswered',
  'attending',
  'declined',
  'guests',
  'group',
] as const;

const SendMessageInput = z.strictObject({
  invitationId: InvitationIdSchema,
  kind: z
    .enum(SEND_KINDS_NOW)
    .describe(
      'reminder: RSVP reminder · event_reminder: the event is coming (with the way there) · thanks: thank-you · album: thank-you with the album link',
    ),
  audience: z
    .enum(MESSAGE_AUDIENCES)
    .optional()
    .describe(
      'Who, by the RSVP answers as they are now: all · not_received (the invitation has not reached them) · unanswered (got it, no answer) · attending · declined · guests (the guestIds) · group. Default: the audience the message suits (reminder: unanswered; the others: attending)',
    ),
  guestIds: GuestIdsSchema.optional(),
  group: GroupSchema.optional(),
});
type SendMessageInput = z.infer<typeof SendMessageInput>;

async function planMessage(ctx: ToolContext, input: SendMessageInput) {
  const sc = await sendContext(ctx, input.invitationId);
  if (!sc) return notFound;
  const audience = input.audience ?? (MESSAGE_AUDIENCE[input.kind] as Exclude<Audience, 'arrived'>);
  const { guests } = sc.page;
  const base =
    audience === 'guests' || audience === 'group'
      ? chosen(guests, input, audience)
      : guests.filter((g) => audienceNow(g, audience));
  if ('error' in base) return base;
  return { ...sc, audience, plan: messagePlan(base, input.kind) };
}

const sendMessageTool = defineTool({
  name: 'send_message',
  group: 'messages',
  label: 'מכין שליחת הודעה ב־WhatsApp',
  description:
    'Send one of the approved WhatsApp messages now (reminder, event_reminder, thanks, album) from the system\'s number to an audience, one credit each. This only PROPOSES the send: the host sees a card with the exact recipients, who is skipped, the message text, the cost and the balance, and confirms it themselves (also stating the guests expect it). The wording is a fixed template (see preview_message_text). The album needs the plan\'s album and the album on. The first 25 go out at once; then continue_sending with pipeline "messages". For the invitation itself use send_invitations.',
  input: SendMessageInput,
  risk: 'R3',
  event: true,
  async preview(ctx, input) {
    const r = await planMessage(ctx, input);
    if ('error' in r) return r;
    const { page, hub, plan, audience } = r;
    if (input.kind === 'album' && !hub.album)
      return {
        error: 'feature_off',
        message: "The album isn't available for this event (plan) or isn't on.",
      };
    if (!hub.approved.includes(input.kind))
      return { error: 'template', message: "This message's template isn't approved on this site yet." };
    const n = plan.send.length;
    const blocked = sendBlocked(page, n);
    if (blocked) return blocked;
    const locale = previewLocale(hub.values, undefined, page.locale);
    const values = locale ? hub.values[locale] : undefined;
    const text =
      locale && values ? asSent(hub, input.kind, locale, plan.send[0]?.name ?? '', values).body : null;
    const skipped = skippedLine(plan);
    return {
      title: `שליחת ${KIND_HE[input.kind]} ב־WhatsApp ל־${n} מוזמנים`,
      lines: [
        { label: 'נמענים', value: `${n} (${AUDIENCE_HE[audience]}${input.group ? `: ${input.group}` : ''})` },
        ...(skipped ? [skipped] : []),
        CHANNEL_LINE,
        ...costLines(n, page.whatsapp.priceIls, page.credits, page.unlimited),
        { label: 'מתי', value: 'עכשיו: 25 הראשונות מיד, השאר ברצף' },
        ...(text ? [{ label: 'נוסח', value: excerpt(text) }] : []),
        CONSENT_LINE,
      ],
      items: sampleItems(plan.send.map((g) => g.name)),
      link: messagesLink(input.invitationId),
    };
  },
  async run(ctx, input) {
    const r = await planMessage(ctx, input);
    if ('error' in r) return toolError(r.error, r.message);
    const guestIds = r.plan.send.map((g) => g.id);
    if (!guestIds.length) return toolError('nobody', 'Nobody in that audience can get this message now.');
    const res = await sendMessages(ctx.userId, input.invitationId, {
      kind: input.kind,
      guestIds,
      consent: true,
    });
    if (res.status < 400) nudgeAfter('message');
    return fromApi(res, (body) => {
      const data = sendData(body, 'messages');
      return {
        data,
        card: progressCard(`${KIND_HE[input.kind]} נשלחת ב־WhatsApp`, data, input.invitationId),
        changed: ['messages', 'guests'],
      };
    });
  },
});

// ─── continue_sending ────────────────────────────────────────────────────────────────────────────

const ContinueInput = z.strictObject({
  invitationId: InvitationIdSchema,
  pipeline: z
    .enum(['invitations', 'messages'])
    .describe(
      '"invitations": the invitation queue (after send_invitations); "messages": every queue of the event (after send_message)',
    ),
});

const continueSendingTool = defineTool({
  name: 'continue_sending',
  group: 'messages',
  label: 'ממשיך לשלוח',
  description:
    'Send the next batch (25) of messages that are already queued for this event, after send_invitations or send_message reported pending > 0. It starts nothing new and charges nothing new (the credits were taken when they were queued). Call it again while pending > 0; when only waiting remain, WhatsApp asked to slow down and they are retried later on their own.',
  input: ContinueInput,
  risk: 'R1',
  event: true,
  async run(ctx, { invitationId, pipeline }) {
    const res =
      pipeline === 'invitations'
        ? await continueSending(ctx.userId, invitationId)
        : await continueMessages(ctx.userId, invitationId);
    if (res.status < 400) nudgeAfter('message');
    return fromApi(res, (body) => {
      const data = { ...sendData(body, pipeline), retried: num(body.retried) };
      return { data, card: progressCard('ממשיך לשלוח', data, invitationId), changed: ['messages', 'guests'] };
    });
  },
});

// ─── the smart sequence (saveSchedule) ───────────────────────────────────────────────────────────

const STAGE_KEYS = [
  'invitation',
  'followup1',
  'followup2',
  'followup3',
  'event_reminder',
  'thanks',
  'custom1',
  'custom2',
] as const;

const StageInput = z.strictObject({
  key: z
    .enum(STAGE_KEYS)
    .describe(
      "The stage's key; each preset has its own keys (basic: invitation, event_reminder; advanced: + followup1-2; smart: + followup3, thanks; premium: + custom1-2)",
    ),
  kind: z
    .enum(STAGE_KINDS)
    .describe("The key's kind: followupN → followup, customN → custom, else the key itself"),
  message: z
    .enum(MESSAGE_KINDS)
    .describe(
      'The template it sends (invitation→invitation, followup→reminder, event_reminder→event_reminder, thanks→thanks|album, custom→any)',
    ),
  audience: z
    .enum(AUDIENCES)
    .describe(
      'Who gets it, decided when it runs (invitation: not_received; followup: unanswered; event_reminder: attending|all; thanks: attending|all|arrived; custom: any)',
    ),
  label: z.string().max(60).nullable().optional().describe('A custom stage’s own name'),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .describe("YYYY-MM-DD, in the event's time zone"),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .describe("HH:mm, in the event's time zone"),
  enabled: z.boolean(),
  retry: z.boolean().optional().describe('Send a stage that failed or was missed again, at its new time'),
});
type StageInputT = z.infer<typeof StageInput>;

const PresetSchema = z
  .enum(PRESETS)
  .describe('basic (2 stages) · advanced (4) · smart (6) · premium (8). Default: the saved sequence’s');
const StagesSchema = z
  .array(StageInput)
  .max(8)
  .describe(
    'All the stages of the sequence (default: as saved). Read get_messaging_state first and send every stage, changed or not',
  );

/** The stages as they'd be stored, each with where it stands — as saveSchedule works them out. */
function draftsFor(hub: HubData, input: StageInputT[] | undefined): StageDraft[] {
  const stored = new Map(hub.stages.map((s) => [s.key, s]));
  const source =
    input ?? hub.stages.map((s) => ({ ...s, ...zonedParts(Date.parse(s.sendAt), hub.timeZone) }));
  return source.map((s) => {
    const before: StoredStage | undefined = stored.get(s.key);
    const retry = 'retry' in s && !!s.retry && (before?.status === 'failed' || before?.status === 'missed');
    const status: StageStatus =
      !before || retry || before.status === 'canceled' ? 'scheduled' : before.status;
    return {
      key: s.key,
      kind: s.kind,
      message: s.message,
      audience: s.audience,
      label: s.label ?? null,
      date: s.date,
      time: s.time,
      enabled: s.enabled,
      status,
    };
  });
}

const estimateGuest = (g: GuestRecord): EstimateGuest => ({
  reachable: whatsappReach(g) === 'ok',
  received: wasSent(g),
  answer: g.response ? (g.response.attending ? 'yes' : 'no') : null,
});

/** One line per stage: when, what, to whom, and how many it may reach. */
function stageItems(drafts: StageDraft[], guests: readonly GuestRecord[]) {
  const est = guests.map(estimateGuest);
  const invitationFirst = drafts.some((s) => s.kind === 'invitation' && pendingStage(s));
  let total = 0;
  const items = drafts.map((s) => {
    const e = estimateStage(s, est, invitationFirst);
    total += e.upTo;
    const state = !s.enabled ? 'כבוי' : s.status && s.status !== 'scheduled' ? STATUS_HE[s.status] : null;
    const reach = pendingStage(s) ? ` · ${e.now === e.upTo ? e.now : `${e.now} עד ${e.upTo}`} נמענים` : '';
    return `${when(s.date, s.time)} · ${s.label ?? KIND_HE[s.message]} · ${AUDIENCE_HE[s.audience]}${reach}${state ? ` (${state})` : ''}`;
  });
  return { items, total };
}

type ScheduleCtx = SendContext & { preset: Preset };

async function scheduleContext(
  ctx: ToolContext,
  id: string,
  preset: Preset | undefined,
): Promise<ScheduleCtx | { error: string; message: string }> {
  const sc = await sendContext(ctx, id);
  if (!sc) return notFound;
  const p = preset ?? sc.hub.schedule?.preset;
  if (!p) return { error: 'invalid', message: 'There is no saved sequence yet: give a preset.' };
  return { ...sc, preset: p };
}

/** The first pending stage's message, as its guests will read it. */
function firstText(sc: SendContext, drafts: StageDraft[]): CardLine | null {
  const first = drafts.find(pendingStage);
  const locale = previewLocale(sc.hub.values, undefined, sc.page.locale);
  const values = locale ? sc.hub.values[locale] : undefined;
  if (!first || !locale || !values) return null;
  const sample = sc.page.guests[0]?.name ?? SAMPLE_GUEST[locale] ?? 'Dana';
  return {
    label: `נוסח (${KIND_HE[first.message]})`,
    value: excerpt(asSent(sc.hub, first.message, locale, sample, values).body),
  };
}

function hubSummary(body: Record<string, unknown>) {
  const hub = body.hub as HubData | undefined;
  if (!hub) return {};
  return {
    sequence: hub.schedule ? { preset: hub.schedule.preset, status: hub.schedule.status } : null,
    stages: hub.stages.map((s) => ({
      key: s.key,
      message: s.message,
      sendAt: s.sendAt,
      enabled: s.enabled,
      status: s.status,
    })),
  };
}

const SaveInput = z.strictObject({
  invitationId: InvitationIdSchema,
  preset: PresetSchema.optional(),
  stages: StagesSchema.optional(),
});

const saveMessageSchedule = defineTool({
  name: 'save_message_schedule',
  group: 'messages',
  label: 'שומר את רצף ההודעות',
  description:
    "Save the smart WhatsApp sequence (preset and its stages: date, time, message, audience, on/off) WITHOUT turning it on: nothing is sent until activate_message_schedule. A draft is saved at once; a paused sequence needs the host's confirmation on a card. When the sequence is already active, changes go through activate_message_schedule instead (they change what will be sent). Times are in the event's time zone.",
  input: SaveInput,
  risk: 'R2',
  event: true,
  // a draft (or nothing yet, or a canceled one) sends nothing: saved at once. A paused sequence goes out
  // as saved once it resumes, and an active one changes what is sent: the host confirms those.
  riskFor: async (ctx, input) => {
    const hub = await loadHub(input.invitationId, ctx.userId);
    const status = hub?.schedule?.status;
    return status === 'active' || status === 'paused' ? 'R3' : 'R1';
  },
  async preview(ctx, input) {
    const sc = await scheduleContext(ctx, input.invitationId, input.preset);
    if ('error' in sc) return sc;
    if (sc.hub.schedule?.status === 'active')
      return {
        error: 'active',
        message:
          'The sequence is on: save changes with activate_message_schedule (the host confirms what will be sent).',
      };
    const drafts = draftsFor(sc.hub, input.stages);
    const { items, total } = stageItems(drafts, sc.page.guests);
    const text = firstText(sc, drafts);
    return {
      title: `שמירת רצף ההודעות (${PRESET_HE[sc.preset]}), בלי הפעלה`,
      lines: [
        { label: 'שלבים', value: String(drafts.length) },
        { label: 'נמענים (הערכה, כל השלבים)', value: `עד ${total}` },
        { label: 'מתי', value: 'לא יישלח דבר עד שהרצף יופעל' },
        ...(text ? [text] : []),
      ],
      items,
      link: messagesLink(input.invitationId),
    };
  },
  async run(ctx, input) {
    const sc = await scheduleContext(ctx, input.invitationId, input.preset);
    if ('error' in sc) return toolError(sc.error, sc.message);
    if (sc.hub.schedule?.status === 'active')
      return toolError('active', 'The sequence is on: use activate_message_schedule to change it.');
    const res = await saveSchedule(ctx.userId, input.invitationId, {
      preset: sc.preset,
      action: 'save',
      ...(input.stages ? { stages: input.stages } : {}),
    });
    return fromApi(res, (body) => ({ data: hubSummary(body), changed: ['messages'] }));
  },
});

const activateMessageSchedule = defineTool({
  name: 'activate_message_schedule',
  group: 'messages',
  label: 'מכין הפעלה של רצף ההודעות',
  description:
    'Turn the smart WhatsApp sequence on (optionally with new stages), so each stage sends at its time to its audience, a credit per message. Also resumes a paused sequence, re-sends failed stages (retry) and saves changes to an active one. This only PROPOSES: the host sees every stage with its time, audience and estimated recipients, the total estimated cost against the balance and any warnings, and confirms it themselves (also stating the guests expect these messages). A sequence with errors (a time in the past, a template not approved, the plan…) is refused with the issues.',
  input: SaveInput,
  risk: 'R3',
  event: true,
  async preview(ctx, input) {
    const sc = await scheduleContext(ctx, input.invitationId, input.preset);
    if ('error' in sc) return sc;
    const { hub, page } = sc;
    const drafts = draftsFor(hub, input.stages);
    const issues = validateSchedule(sc.preset, drafts, {
      now: ctx.now(),
      timeZone: hub.timeZone,
      eventStart: hub.eventStart,
      eventEnd: hub.eventEnd,
      approved: hub.approved,
      album: hub.album,
      plan: hub.plan,
      admin: hub.admin,
      published: page.published,
      configured: page.whatsapp.configured,
      checkins: hub.checkins,
    });
    const errors = issues.filter((i) => i.level === 'error');
    if (errors.length)
      return {
        error: 'issues',
        message: `The sequence can't be turned on: ${errors.map((i) => (i.key ? `${i.key}: ${i.code}` : i.code)).join(', ')}.`,
      };
    const warnings = issues.filter((i) => i.level === 'warning');
    const { items, total } = stageItems(drafts, page.guests);
    const text = firstText(sc, drafts);
    const short = !page.unlimited && total > page.credits;
    return {
      title: `הפעלת רצף ההודעות (${PRESET_HE[sc.preset]})`,
      lines: [
        { label: 'שלבים פעילים', value: String(drafts.filter(pendingStage).length) },
        { label: 'נמענים (הערכה, כל השלבים)', value: `עד ${total}` },
        CHANNEL_LINE,
        ...costLines(total, page.whatsapp.priceIls, page.credits, page.unlimited),
        ...(short ? [{ label: 'שימו לב', value: 'היתרה לא תספיק לכל השלבים; שלב בלי יתרה לא יישלח' }] : []),
        ...(warnings.length
          ? [
              {
                label: 'אזהרות',
                value: warnings.map((i) => (i.key ? `${i.key}: ${i.code}` : i.code)).join(', '),
              },
            ]
          : []),
        { label: 'מתי', value: 'כל שלב בזמן שלו (שעון האירוע); הקהל נקבע ברגע השליחה' },
        ...(text ? [text] : []),
        CONSENT_LINE,
      ],
      items,
      link: messagesLink(input.invitationId),
    };
  },
  async run(ctx, input) {
    const sc = await scheduleContext(ctx, input.invitationId, input.preset);
    if ('error' in sc) return toolError(sc.error, sc.message);
    const res = await saveSchedule(ctx.userId, input.invitationId, {
      preset: sc.preset,
      action: 'activate',
      ...(input.stages ? { stages: input.stages } : {}),
      consent: true,
    });
    return fromApi(res, (body) => ({
      data: hubSummary(body),
      card: { title: 'רצף ההודעות פעיל', link: messagesLink(input.invitationId) },
      changed: ['messages'],
    }));
  },
});

const SequenceInput = z.strictObject({ invitationId: InvitationIdSchema });

const pauseMessageSchedule = defineTool({
  name: 'pause_message_schedule',
  group: 'messages',
  label: 'משהה את רצף ההודעות',
  description:
    'Pause the active WhatsApp sequence: no stage sends until it is turned on again (with activate_message_schedule, which the host confirms). Done at once.',
  input: SequenceInput,
  risk: 'R1',
  event: true,
  async run(ctx, { invitationId }) {
    const hub = await loadHub(invitationId, ctx.userId);
    if (!hub) return toolError('not_found', notFound.message);
    if (!hub.schedule) return toolError('not_active', 'There is no sequence to pause.');
    const res = await saveSchedule(ctx.userId, invitationId, {
      preset: hub.schedule.preset,
      action: 'pause',
    });
    return fromApi(res, (body) => ({
      data: hubSummary(body),
      card: { title: 'רצף ההודעות הושהה', link: messagesLink(invitationId) },
      changed: ['messages'],
    }));
  },
});

const cancelMessageSchedule = defineTool({
  name: 'cancel_message_schedule',
  group: 'messages',
  label: 'מכין ביטול של רצף ההודעות',
  description:
    'Cancel what is left of the WhatsApp sequence: the stages that have not run yet will not send (stages that ran stay as they are). Proposes a card the host confirms. A pause (pause_message_schedule) is the lighter option.',
  input: SequenceInput,
  risk: 'R2',
  event: true,
  async preview(ctx, { invitationId }) {
    const hub = await loadHub(invitationId, ctx.userId);
    if (!hub) return notFound;
    if (!hub.schedule || hub.schedule.status === 'canceled')
      return { error: 'nothing', message: 'There is no sequence to cancel.' };
    const left = hub.stages.filter((s) => pendingStage(s));
    return {
      title: 'ביטול רצף ההודעות',
      lines: [
        { label: 'שלבים שלא יישלחו', value: String(left.length) },
        { label: 'מה שכבר נשלח', value: 'נשאר כמו שהוא' },
      ],
      items: left.map((s) => {
        const at = zonedParts(Date.parse(s.sendAt), hub.timeZone);
        return `${when(at.date, at.time)} · ${s.label ?? KIND_HE[s.message]} · ${AUDIENCE_HE[s.audience]}`;
      }),
      link: messagesLink(invitationId),
    };
  },
  async run(ctx, { invitationId }) {
    const hub = await loadHub(invitationId, ctx.userId);
    if (!hub) return toolError('not_found', notFound.message);
    if (!hub.schedule) return toolError('nothing', 'There is no sequence to cancel.');
    const res = await saveSchedule(ctx.userId, invitationId, {
      preset: hub.schedule.preset,
      action: 'cancel',
    });
    return fromApi(res, (body) => ({ data: hubSummary(body), changed: ['messages'] }));
  },
});

// ─── one message set for a time (whatsapp/hub.ts sendMessages with `at`; scheduled-sends.ts) ──────────

const DateField = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/)
  .describe("YYYY-MM-DD on the event's clock");
const TimeField = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .describe("HH:mm on the event's clock");

const ScheduleMessageInput = z.strictObject({
  invitationId: InvitationIdSchema,
  kind: z
    .enum(MESSAGE_KINDS)
    .describe(
      'The message: invitation · reminder (RSVP) · event_reminder (the event is coming) · event_update (the details changed) · thanks · album',
    ),
  audience: z
    .enum([...MESSAGE_AUDIENCES, 'unsent'])
    .optional()
    .describe(
      'Who, picked now: for the invitation unsent (default) / all / guests / group; for the others as in send_message (default: the audience the message suits)',
    ),
  guestIds: GuestIdsSchema.optional(),
  group: GroupSchema.optional(),
  resend: z
    .boolean()
    .optional()
    .describe('The invitation only: also guests who already have it (paid again)'),
  date: DateField,
  time: TimeField,
});
type ScheduleMessageInput = z.infer<typeof ScheduleMessageInput>;

const INVITATION_AUDIENCES = ['unsent', 'all', 'guests', 'group'] as const;

/** The recipients as a send now would pick them, and the moment on the event's clock. */
async function planScheduled(ctx: ToolContext, input: ScheduleMessageInput) {
  const { invitationId, guestIds, group } = input;
  let r;
  if (input.kind === 'invitation') {
    const audience = input.audience ?? 'unsent';
    if (!(INVITATION_AUDIENCES as readonly string[]).includes(audience))
      return {
        error: 'audience',
        message: 'For the invitation the audience is unsent, all, guests or group.',
      };
    r = await planInvitations(ctx, {
      invitationId,
      audience: audience as (typeof INVITATION_AUDIENCES)[number],
      guestIds,
      group,
      resend: input.resend,
    });
    if (!('error' in r)) r = { ...r, audience };
  } else {
    if (input.audience === 'unsent')
      return { error: 'audience', message: '"unsent" is for the invitation; use not_received.' };
    r = await planMessage(ctx, {
      invitationId,
      kind: input.kind,
      audience: input.audience as SendMessageInput['audience'],
      guestIds,
      group,
    });
  }
  if ('error' in r) return r;
  const timeZone = r.hub.timeZone;
  if (!localExists(input.date, input.time, timeZone))
    return { error: 'no_such_time', message: 'That time does not exist on that day (the clocks jump).' };
  const at = localMoment(input.date, input.time, timeZone);
  if (at.getTime() <= ctx.now()) return { error: 'past', message: 'That moment has passed.' };
  return { ...r, timeZone, at: at.toISOString() };
}

const scheduleMessageTool = defineTool({
  name: 'schedule_message',
  group: 'messages',
  label: 'מכין תזמון של הודעה',
  description:
    "Set one chosen WhatsApp message (the invitation, a reminder, the event reminder, an update, thanks or the album) to go to an audience at a date and time on the event's clock, from the system's number. The recipients are picked now; when it goes, who no longer suits it (answered meanwhile, opted out) is left out and not charged, and the credits are taken then. This only PROPOSES: the host sees when, the recipients, the text and the cost, and confirms it themselves. The invitation must be published and the message approved. Undo with cancel_scheduled_message. For a whole timed sequence use save_message_schedule; for the gallery link or the album thanks at a time, schedule_gallery_link / schedule_album_thanks.",
  input: ScheduleMessageInput,
  risk: 'R3',
  event: true,
  async preview(ctx, input) {
    const r = await planScheduled(ctx, input);
    if ('error' in r) return r;
    const { page, hub, plan, audience } = r;
    if (!page.whatsapp.configured)
      return { error: 'not_configured', message: "The system's WhatsApp number isn't set up on this site." };
    if (!page.published) return { error: 'not_published', message: 'Publish the invitation first.' };
    if (!hub.approved.includes(input.kind))
      return { error: 'template', message: "This message's template isn't approved on this site yet." };
    if (input.kind === 'album' && !hub.album)
      return {
        error: 'feature_off',
        message: "The album isn't available for this event (plan) or isn't on.",
      };
    const n = plan.send.length;
    if (!n) return { error: 'nobody', message: 'Nobody in that audience can get this message.' };
    if (n > MAX_IDS) return { error: 'too_many', message: `At most ${MAX_IDS} guests per send.` };
    const locale = previewLocale(hub.values, undefined, page.locale);
    const values = locale ? hub.values[locale] : undefined;
    const text =
      locale && values ? asSent(hub, input.kind, locale, plan.send[0]?.name ?? '', values).body : null;
    const skipped = skippedLine(plan);
    return {
      title: `תזמון ${KIND_HE[input.kind]} ב־WhatsApp ל־${n} מוזמנים`,
      lines: [
        { label: 'מתי', value: `${when(input.date, input.time)} (${r.timeZone})` },
        {
          label: 'נמענים',
          value: `${n} (${AUDIENCE_HE[audience as keyof typeof AUDIENCE_HE]}${input.group ? `: ${input.group}` : ''})`,
        },
        ...(skipped ? [skipped] : []),
        ...(input.resend ? [{ label: 'שליחה חוזרת', value: 'גם למי שכבר קיבל, בתשלום נוסף' }] : []),
        CHANNEL_LINE,
        ...costLines(n, page.whatsapp.priceIls, page.credits, page.unlimited),
        { label: 'חיוב', value: 'הקרדיטים יורדים ברגע השליחה, רק על מי שההודעה עדיין מתאימה לו' },
        ...(text ? [{ label: 'נוסח', value: excerpt(text) }] : []),
        CONSENT_LINE,
      ],
      items: sampleItems(plan.send.map((g) => g.name)),
      link: messagesLink(input.invitationId),
    };
  },
  async run(ctx, input) {
    const r = await planScheduled(ctx, input);
    if ('error' in r) return toolError(r.error, r.message);
    const guestIds = r.plan.send.map((g) => g.id);
    if (!guestIds.length) return toolError('nobody', 'Nobody in that audience can get this message.');
    const res = await sendMessages(ctx.userId, input.invitationId, {
      kind: input.kind,
      guestIds,
      consent: true,
      ...(input.kind === 'invitation' && input.resend ? { resend: true } : {}),
      at: r.at,
    });
    return fromApi(res, (body) => {
      const sendId = String(body.id ?? '');
      return {
        data: { scheduled: true, sendId, guests: num(body.guests), at: r.at },
        card: {
          title: `${KIND_HE[input.kind]} תתוזמן ל־${when(input.date, input.time)}`,
          lines: [{ label: 'נמענים', value: String(num(body.guests)) }],
          link: messagesLink(input.invitationId),
        },
        ...(sendId
          ? {
              undo: {
                tool: 'cancel_scheduled_message',
                input: { invitationId: input.invitationId, sendId },
                label: 'ביטול ההודעה המתוזמנת',
              },
            }
          : {}),
        changed: ['messages'],
      };
    });
  },
});

const CancelScheduledMessageInput = z.strictObject({
  invitationId: InvitationIdSchema,
  sendId: z.uuid().describe("The message's sendId (get_messaging_state scheduledMessages)"),
});

const cancelScheduledMessageTool = defineTool({
  name: 'cancel_scheduled_message',
  group: 'messages',
  label: 'מבטל הודעה מתוזמנת',
  description:
    'Take back a message set for later with schedule_message that has not gone yet. Done at once, nothing is charged; setting it again needs the host’s confirmation.',
  input: CancelScheduledMessageInput,
  risk: 'R1',
  event: true,
  async run(ctx, { invitationId, sendId }): Promise<ToolOutcome> {
    const res = await cancelScheduledSendApi(ctx.userId, invitationId, { sendId });
    return fromApi(res, () => ({
      data: { canceled: sendId },
      card: { title: 'ההודעה המתוזמנת בוטלה' },
      changed: ['messages'],
    }));
  },
});

// ─── dated sends: the gallery link, the album's thank-you (features/scheduler) ──────────────────────

const DatedInput = z.strictObject({
  invitationId: InvitationIdSchema,
  date: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/)
    .describe('YYYY-MM-DD on the clock of timeZone'),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .describe('HH:mm on the clock of timeZone'),
  timeZone: z.string().min(1).max(64).optional().describe("An IANA time zone (default: the event's)"),
  audience: z
    .enum(['unsent', 'all'])
    .optional()
    .describe(
      '"unsent" (default): guests who have not got it yet (or whose message failed); "all": everyone it reaches',
    ),
});
type DatedInputT = z.infer<typeof DatedInput>;

interface DatedPlan {
  timeZone: string;
  audience: 'unsent' | 'all';
  /** the recipients' names, as the clock would pick them now */
  names: string[];
  /** the send of this kind already waiting (this one moves it) */
  existing: ScheduledSend | undefined;
  hub: HubData | null;
  credits: number;
  unlimited: boolean;
  priceUsd: number;
}

/** The send's moment, its recipients now (as the clock will pick them), and its text. */
async function datedPlan(
  ctx: ToolContext,
  kind: SendKind,
  input: DatedInputT,
): Promise<DatedPlan | { error: string; message: string }> {
  const view = await getSchedule(ctx.userId, input.invitationId, scheduleDeps());
  if (view.status >= 400)
    return {
      error: String(view.body.code ?? `http_${view.status}`),
      message: 'No such event in this account.',
    };
  const timeZone = input.timeZone ?? String(view.body.timeZone ?? 'Asia/Jerusalem');
  if (!isTimeZone(timeZone)) return { error: 'time_zone', message: 'Unknown time zone.' };
  if (!localExists(input.date, input.time, timeZone))
    return { error: 'no_such_time', message: 'That time does not exist on that day (the clocks jump).' };
  if (localMoment(input.date, input.time, timeZone).getTime() <= ctx.now())
    return { error: 'past', message: 'That moment has passed.' };
  const ready = (view.body.ready ?? {}) as Partial<Record<SendKind, boolean>>;
  if (!ready[kind])
    return {
      error: 'not_configured',
      message: "The system can't send this message yet (WhatsApp or its template).",
    };
  const [state, hub] = await Promise.all([
    scheduleRunDeps().runners[kind].state(ctx.userId, input.invitationId),
    loadHub(input.invitationId, ctx.userId),
  ]);
  if (state.status >= 400)
    return {
      error: String(state.body.code ?? `http_${state.status}`),
      message: 'The gallery or album is not available for this event.',
    };
  const rows = (state.body.rows ?? []) as (NoticeRow & { name?: string })[];
  const audience = input.audience ?? 'unsent';
  const ids = new Set(scheduledRecipients(rows, audience));
  const names = rows.filter((r) => ids.has(r.guestId)).map((r) => r.name ?? '');
  const existing = ((view.body.sends ?? []) as ScheduledSend[]).find(
    (s) => s.kind === kind && s.status === 'scheduled',
  );
  return {
    timeZone,
    audience,
    names,
    existing,
    hub,
    credits: num(state.body.credits),
    unlimited: !!state.body.unlimited,
    priceUsd: num(state.body.priceUsd),
  };
}

function datedText(kind: SendKind, hub: HubData | null, name: string): string | null {
  if (!hub) return null;
  const locale = previewLocale(hub.values, undefined, 'he');
  const v: EventValues | undefined = locale ? hub.values[locale] : undefined;
  if (!locale || !v) return null;
  return kind === 'gallery_link'
    ? fillTemplate(GALLERY_TEMPLATE_TEXT[locale].body, [name, v.hosts])
    : asSent(hub, 'album', locale, name, v).body;
}

function datedTool(kind: SendKind, name: string) {
  const what = SEND_KIND_HE[kind];
  return defineTool({
    name,
    group: 'messages',
    label: `מכין תזמון של ${what}`,
    description: `Schedule ${kind === 'gallery_link' ? "the live gallery's link (guests upload their photos)" : "the album's thank-you (with the album link)"} to go to the guests on WhatsApp at a date and time (or move the one already waiting), a credit per message when it runs. This only PROPOSES: the host sees when, how many guests it reaches now, the text, the cost and the balance, and confirms it themselves. Needs the ${kind === 'gallery_link' ? 'live gallery' : 'album'} feature and it turned on. Undo with cancel_scheduled_send.`,
    input: DatedInput,
    risk: 'R3',
    event: true,
    async preview(ctx, input) {
      const p = await datedPlan(ctx, kind, input);
      if ('error' in p) return p;
      const n = p.names.length;
      const priceIls = messagePriceIls(p.priceUsd, serverEnv().INVITES_USD_TO_ILS);
      const text = datedText(kind, p.hub, p.names[0] ?? '');
      return {
        title: `תזמון ${what} ב־WhatsApp`,
        lines: [
          { label: 'מתי', value: `${when(input.date, input.time)} (${p.timeZone})` },
          ...(p.existing
            ? [{ label: 'במקום', value: `השליחה שתוזמנה ל־${when(p.existing.date, p.existing.time)}` }]
            : []),
          {
            label: 'נמענים כעת',
            value: `${n} (${p.audience === 'all' ? 'כל מי שאפשר' : 'מי שעוד לא קיבל'}); נקבע מחדש ברגע השליחה`,
          },
          CHANNEL_LINE,
          ...costLines(n, priceIls, p.credits, p.unlimited),
          ...(text ? [{ label: 'נוסח', value: excerpt(text) }] : []),
          CONSENT_LINE,
        ],
        items: sampleItems(p.names),
        link: { href: `/app/invitations/${sendPath(input.invitationId, kind)}`, label: 'למסך השליחה' },
      };
    },
    async run(ctx, input) {
      let timeZone = input.timeZone;
      if (!timeZone) {
        const view = await getSchedule(ctx.userId, input.invitationId, scheduleDeps());
        if (view.status >= 400) return fromApi(view, () => ({ data: null }));
        timeZone = String(view.body.timeZone ?? 'Asia/Jerusalem');
      }
      const res = await setSchedule(
        ctx.userId,
        input.invitationId,
        { kind, date: input.date, time: input.time, timeZone, audience: input.audience ?? 'unsent' },
        scheduleDeps(),
      );
      return fromApi(res, (body) => {
        const send = body.send as ScheduledSend | undefined;
        return {
          data: send
            ? {
                kind: send.kind,
                date: send.date,
                time: send.time,
                timeZone: send.timeZone,
                runAt: send.runAt,
                audience: send.audience,
                status: send.status,
              }
            : {},
          card: { title: `${what} תוזמן ל־${when(input.date, input.time)}` },
          undo: {
            tool: 'cancel_scheduled_send',
            input: { invitationId: input.invitationId, kind },
            label: 'ביטול השליחה המתוזמנת',
          },
          changed: ['messages'],
        };
      });
    },
  });
}

const CancelDatedInput = z.strictObject({
  invitationId: InvitationIdSchema,
  kind: z.enum(SEND_KINDS).describe('gallery_link or album_thanks'),
});

const cancelScheduledSend = defineTool({
  name: 'cancel_scheduled_send',
  group: 'messages',
  label: 'מבטל שליחה מתוזמנת',
  description:
    'Take back a scheduled send of the gallery link or the album thank-you that has not run yet. Done at once; scheduling it again needs the host’s confirmation.',
  input: CancelDatedInput,
  risk: 'R1',
  event: true,
  async run(ctx, { invitationId, kind }): Promise<ToolOutcome> {
    const res = await cancelSchedule(ctx.userId, invitationId, { kind }, scheduleDeps());
    return fromApi(res, () => ({
      data: { canceled: kind },
      card: { title: `${SEND_KIND_HE[kind]}: השליחה המתוזמנת בוטלה` },
      changed: ['messages'],
    }));
  },
});

export const messageTools: ToolDef[] = [
  getMessagingState,
  previewMessageText,
  sendInvitationsTool,
  sendMessageTool,
  scheduleMessageTool,
  cancelScheduledMessageTool,
  continueSendingTool,
  saveMessageSchedule,
  activateMessageSchedule,
  pauseMessageSchedule,
  cancelMessageSchedule,
  datedTool('gallery_link', 'schedule_gallery_link'),
  datedTool('album_thanks', 'schedule_album_thanks'),
  cancelScheduledSend,
];
