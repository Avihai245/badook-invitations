import 'server-only';
import { safeMigrateDocument } from '@/features/invitations/contracts/migrate';
import type { InvitationDocument } from '@/features/invitations/contracts/types';
import { hostLanguageOf } from '@/features/invitations/lib/locales';
import { hostsLine } from '@/features/invitations/lib/text';
import { sendEmail } from '@/features/invitations/server/email';
import { serverEnv } from '@/lib/env';
import { serviceDb } from '@/lib/supabase/server';
import { missingTemplate, postTemplate, type SendResult, type TemplateSend } from './cloud-api';
import type { StageKind } from './schedule';

/**
 * A scheduled stage that didn't go out (no credits, the plan, a template not approved, the invitation
 * not published, more than 12 hours late): the host hears of it right away — an email, and the host
 * alert template on the phone of their account (docs/whatsapp-setup.md §14) — with why and a link to
 * the schedule, where they set it to go again. Once: a stage runs once. Never throws.
 */

interface Target {
  email: string | null;
  phone: string | null;
  reach: 'ok' | 'none' | 'landline' | 'opted_out';
  invitationId: string;
  key: string;
  kind: StageKind;
  label: string | null;
  sendAt: string;
  status: string;
  outcome: {
    code?: string;
    needed?: number;
    balance?: number;
    /** a follow-up's extra invitations (to who hadn't got it) */
    invitations?: { ok?: boolean; code?: string; needed?: number; balance?: number };
  } | null;
  document: unknown;
}

const TEXT = {
  he: {
    what: {
      invitation: 'ההזמנה',
      followup: 'התזכורת לאישור הגעה',
      event_reminder: 'התזכורת לפני האירוע',
      thanks: 'התודה אחרי האירוע',
      custom: 'ההודעה הנוספת',
    } as Record<StageKind, string>,
    why: {
      credits: 'חסרו קרדיטים: נדרשו {needed}, היו {balance}',
      template: 'ההודעה עוד לא אושרה על ידי וואטסאפ',
      not_published: 'ההזמנה לא מפורסמת',
      plan: 'הרצף לא כלול בחבילה הנוכחית',
      no_album: 'האלבום לא היה זמין',
      late: 'המועד עבר בזמן שהתזמון היה מושהה',
      audience: 'ההודעה לא מתאימה לנמענים שנבחרו',
      event_started: 'האירוע כבר התחיל',
      event_moved: 'מועד האירוע הוקדם וההודעה כבר לא מגיעה לפניו',
      before_event_end: 'האירוע עוד לא הסתיים',
      other: 'תקלה בשליחה',
    } as Record<string, string>,
    subject: 'הודעה מתוזמנת לא יצאה · {title}',
    body: '{what} שתוזמנה ל־{when} לא נשלחה למוזמנים: {why}.\nאף מוזמן לא קיבל אותה ולא ירדו קרדיטים. אפשר לתזמן אותה מחדש כאן:',
  },
  en: {
    what: {
      invitation: 'the invitation',
      followup: 'the RSVP reminder',
      event_reminder: 'the reminder before the event',
      thanks: 'the thank-you',
      custom: 'the extra message',
    } as Record<StageKind, string>,
    why: {
      credits: 'not enough credits: {needed} needed, {balance} left',
      template: 'WhatsApp hasn’t approved the message yet',
      not_published: 'the invitation isn’t published',
      plan: 'the sequence isn’t in your current plan',
      no_album: 'the album wasn’t available',
      late: 'its time passed while the schedule was paused',
      audience: 'the message doesn’t suit the guests it was set for',
      event_started: 'the event had already started',
      event_moved: 'the event moved earlier and the message no longer comes before it',
      before_event_end: 'the event hadn’t ended yet',
      other: 'a sending problem',
    } as Record<string, string>,
    subject: 'A scheduled message didn’t go out · {title}',
    body: '{what}, scheduled for {when}, wasn’t sent to your guests: {why}.\nNo guest got it and no credits were used. You can schedule it again here:',
  },
};

const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? '');
const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** What happened, in the host's language: what the stage was, when it was for, why it didn't go. */
export function stageAlertParts(
  t: Pick<Target, 'kind' | 'label' | 'sendAt' | 'outcome'>,
  doc: InvitationDocument,
) {
  const locale = hostLanguageOf(doc);
  const x = TEXT[locale];
  const code = t.outcome?.code ?? 'other';
  const when = new Intl.DateTimeFormat(locale === 'he' ? 'he-IL' : 'en-GB', {
    timeZone: doc.timezone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(t.sendAt));
  return {
    locale,
    what: t.label ? `"${t.label}"` : x.what[t.kind],
    when,
    why: fill(x.why[code] ?? x.why.other!, {
      needed: String(t.outcome?.needed ?? '?'),
      balance: String(t.outcome?.balance ?? 0),
    }),
  };
}

export interface StageAlertDeps {
  target(stageId: string): Promise<Target | null>;
  email(m: { to: string; subject: string; html: string; text: string }): Promise<unknown>;
  send(m: TemplateSend): Promise<SendResult>;
  /** the host alert template ('' — not approved: no WhatsApp) */
  template: string;
  base: string;
}

const defaultDeps = (): StageAlertDeps => ({
  target: async (stageId) => {
    const { data, error } = await serviceDb().rpc('whatsapp_stage_alert_target', { p_stage_id: stageId });
    if (error) throw new Error(`whatsapp_stage_alert_target: ${error.message}`);
    return data as Target | null;
  },
  email: (m) => sendEmail({ ...m, kind: 'scheduled_send' }),
  send: (m) => postTemplate(m),
  template: serverEnv().INVITES_WHATSAPP_HOST_ALERT_TEMPLATE,
  base: serverEnv().INVITES_PUBLIC_BASE_URL,
});

export async function alertStage(stageId: string, deps: StageAlertDeps = defaultDeps()): Promise<void> {
  try {
    const t = await deps.target(stageId);
    // a stage that didn't go, or a follow-up whose extra invitations couldn't
    if (!t) return;
    const extraFailed = t.status === 'done' && t.outcome?.invitations?.ok === false;
    if (t.status !== 'failed' && t.status !== 'missed' && !extraFailed) return;
    if (extraFailed) t.outcome = { ...t.outcome!.invitations, code: t.outcome!.invitations!.code ?? 'other' };
    const parsed = safeMigrateDocument(t.document);
    if (!parsed.success) return;
    const doc = parsed.data;
    const p = stageAlertParts(t, doc);
    const x = TEXT[p.locale];
    const path = `${t.invitationId}/guests/whatsapp?tab=smart`;
    const url = `${deps.base}/app/invitations/${path}`;
    const what = p.what.charAt(0).toUpperCase() + p.what.slice(1);
    const text = fill(x.body, { what, when: p.when, why: p.why });
    if (t.email)
      await deps.email({
        to: t.email,
        subject: fill(x.subject, { title: hostsLine(doc.hosts, doc.defaultLocale) }),
        text: `${text}\n${url}`,
        html: `<div dir="${p.locale === 'he' ? 'rtl' : 'ltr'}"><p>${escape(text).replace(/\n/g, '<br>')}</p><p><a href="${escape(url)}">${escape(url)}</a></p></div>`,
      });
    if (deps.template && t.phone && t.reach === 'ok')
      for (const lang of p.locale === 'he' ? ['he', 'en'] : ['en', 'he']) {
        const r = await deps.send({
          to: t.phone,
          template: deps.template,
          lang,
          body: [p.what, p.when, p.why],
          button: path,
          ref: `stage-alert:${stageId}`,
        });
        if (!missingTemplate(r)) break;
      }
  } catch (err) {
    console.error('[whatsapp schedule] stage alert failed', stageId, err);
  }
}
