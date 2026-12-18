import 'server-only';
import { safeMigrateDocument } from '@/features/invitations/contracts/migrate';
import { hostLanguageOf } from '@/features/invitations/lib/locales';
import { hostsLine } from '@/features/invitations/lib/text';
import { sendEmail } from '@/features/invitations/server/email';
import { serverEnv } from '@/lib/env';
import { serviceDb } from '@/lib/supabase/server';
import { missingTemplate, postTemplate, type SendResult, type TemplateSend } from './cloud-api';

/**
 * The host's delivery report (docs/whatsapp-setup.md §20, supabase/migrations/*_delivery_reports.sql):
 * two hours after a round went out, how many guests got it, what happened to the rest, and where the
 * list is — with sending it from their own WhatsApp. Then, once WhatsApp's held-back messages had their
 * second try, how that went. By email, and on WhatsApp (badook_delivery_report) to the phone on their
 * account. A round of a few messages that all arrived (a test, one guest added) isn't reported.
 */

export interface RoundTotals {
  total: number;
  delivered: number;
  pending: number;
  retrying: number;
  notOnWhatsApp: number;
  held: number;
  optedOut: number;
  other: number;
  kinds: string[];
}
export interface RetryTotals {
  total: number;
  delivered: number;
  pending: number;
  failed: number;
  kinds: string[];
}
export interface ReportTarget {
  invitationId: string;
  round: RoundTotals | null;
  retry: RetryTotals | null;
  email: string | null;
  phone: string | null;
  reach: 'ok' | 'none' | 'landline' | 'opted_out';
  document: unknown;
}

/** Below this many messages a round is reported only when some didn't arrive. */
export const QUIET_ROUND = 5;

const TEXT = {
  he: {
    kind: {
      invitation: 'ההזמנה',
      reminder: 'התזכורת לאישור הגעה',
      event_reminder: 'התזכורת לפני האירוע',
      event_update: 'עדכון פרטי האירוע',
      thanks: 'הודעת התודה',
      mixed: 'ההודעות',
    } as Record<string, string>,
    retryWhat: (what: string) => `${what} בניסיון השני`,
    pending: (n: number) => `${n} נשלחו אבל עוד לא הגיעו לטלפון (ייתכן שהוא כבוי)`,
    retrying: (n: number) => `${n} עוכבו על ידי וואטסאפ, וננסה לשלוח להם שוב מחר בלי חיוב נוסף`,
    notOnWhatsApp: (n: number) => `${n} מספרים לא רשומים בוואטסאפ`,
    held: (n: number) => `${n} עוכבו על ידי וואטסאפ גם בניסיון השני`,
    optedOut: (n: number) => `${n} ביקשו לא לקבל הודעות`,
    other: (n: number) => `${n} לא נשלחו בגלל תקלה`,
    failed: (n: number) => `${n} לא קיבלו גם בניסיון השני`,
    all: 'כל ההודעות הגיעו ✅',
    refunded: 'על הודעות שלא נשלחו לא ירדו קרדיטים.',
    subject: (title: string) => `דוח מסירה · ${title}`,
    line: (got: number, total: number, what: string) => `${got} מתוך ${total} אורחים קיבלו את ${what}.`,
    manual: 'למי שלא קיבל אפשר לשלוח ידנית מהוואטסאפ שלך, בכפתור שליד כל אורח ברשימה:',
  },
  en: {
    kind: {
      invitation: 'the invitation',
      reminder: 'the RSVP reminder',
      event_reminder: 'the reminder before the event',
      event_update: 'the event update',
      thanks: 'the thank-you',
      mixed: 'the messages',
    } as Record<string, string>,
    retryWhat: (what: string) => `${what} on the second try`,
    pending: (n: number) => `${n} were sent but haven’t reached the phone yet (it may be off)`,
    retrying: (n: number) =>
      `${n} were held back by WhatsApp; we’ll try them again tomorrow at no extra cost`,
    notOnWhatsApp: (n: number) => `${n} numbers aren’t on WhatsApp`,
    held: (n: number) => `${n} were held back by WhatsApp on the second try too`,
    optedOut: (n: number) => `${n} asked not to get messages`,
    other: (n: number) => `${n} weren’t sent because of an error`,
    failed: (n: number) => `${n} didn’t get it on the second try either`,
    all: 'Every message arrived ✅',
    refunded: 'Messages that weren’t sent used no credits.',
    subject: (title: string) => `Delivery report · ${title}`,
    line: (got: number, total: number, what: string) => `${got} of ${total} guests got ${what}.`,
    manual:
      'You can send it yourself, from your own WhatsApp, to whoever didn’t: the button is beside each guest in the list:',
  },
};

/** Whether the host hears of this report at all. */
export function worthReporting(t: Pick<ReportTarget, 'round' | 'retry'>): boolean {
  if (t.retry && t.retry.total > 0) return true;
  if (!t.round) return false;
  return t.round.total >= QUIET_ROUND || t.round.delivered + t.round.pending < t.round.total;
}

/** The report in the host's language: one part per round (the round's, the retries'). */
export function reportParts(t: Pick<ReportTarget, 'round' | 'retry'>, locale: 'he' | 'en') {
  const x = TEXT[locale];
  const what = (kinds: string[]) =>
    kinds.length === 1 ? (x.kind[kinds[0]!] ?? x.kind.mixed!) : x.kind.mixed!;
  const parts: { got: number; total: number; what: string; details: string[]; missing: number }[] = [];
  if (t.round && t.round.total > 0) {
    const r = t.round;
    const details = [
      r.pending && x.pending(r.pending),
      r.retrying && x.retrying(r.retrying),
      r.notOnWhatsApp && x.notOnWhatsApp(r.notOnWhatsApp),
      r.held && x.held(r.held),
      r.optedOut && x.optedOut(r.optedOut),
      r.other && x.other(r.other),
    ].filter((s): s is string => !!s);
    parts.push({
      got: r.delivered,
      total: r.total,
      what: what(r.kinds),
      details,
      missing: r.total - r.delivered - r.pending,
    });
  }
  if (t.retry && t.retry.total > 0) {
    const r = t.retry;
    const details = [r.pending && x.pending(r.pending), r.failed && x.failed(r.failed)].filter(
      (s): s is string => !!s,
    );
    parts.push({
      got: r.delivered,
      total: r.total,
      what: x.retryWhat(what(r.kinds)),
      details,
      missing: r.failed,
    });
  }
  return parts;
}

export interface ReportDeps {
  due(limit: number): Promise<string[]>;
  take(invitationId: string): Promise<ReportTarget | null>;
  email(m: { to: string; subject: string; html: string; text: string }): Promise<unknown>;
  send(m: TemplateSend): Promise<SendResult>;
  /** badook_delivery_report ('' — not approved yet: email only) */
  template: string;
  base: string;
}

const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await serviceDb().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
};

const defaultDeps = (): ReportDeps => ({
  due: (limit) => rpc<string[]>('whatsapp_delivery_report_due', { p_limit: limit }).then((d) => d ?? []),
  take: (id) => rpc<ReportTarget | null>('whatsapp_delivery_report_take', { p_id: id }),
  email: (m) => sendEmail({ ...m, kind: 'scheduled_send' }),
  send: (m) => postTemplate(m),
  template: serverEnv().INVITES_WHATSAPP_DELIVERY_TEMPLATE,
  base: serverEnv().INVITES_PUBLIC_BASE_URL,
});

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Tells one host (a report already taken). Never throws. */
export async function deliverReport(
  t: ReportTarget,
  deps: Pick<ReportDeps, 'email' | 'send' | 'template' | 'base'>,
) {
  try {
    if (!worthReporting(t)) return false;
    const parsed = safeMigrateDocument(t.document);
    if (!parsed.success) return false;
    const doc = parsed.data;
    const locale = hostLanguageOf(doc);
    const x = TEXT[locale];
    const parts = reportParts(t, locale);
    if (!parts.length) return false;
    const path = `${t.invitationId}/guests/whatsapp#delivery-report`;
    const url = `${deps.base}/app/invitations/${path}`;
    const missing = parts.some((p) => p.missing > 0);
    const lines = parts.flatMap((p) => [
      x.line(p.got, p.total, p.what),
      ...(p.details.length ? p.details.map((d) => `• ${d}`) : [x.all]),
    ]);
    const text = [...lines, ...(missing ? ['', x.refunded, x.manual] : []), url].join('\n');
    if (t.email)
      await deps.email({
        to: t.email,
        subject: x.subject(hostsLine(doc.hosts, doc.defaultLocale)),
        text,
        html: `<div dir="${locale === 'he' ? 'rtl' : 'ltr'}">${[
          ...lines,
          ...(missing ? ['', x.refunded, x.manual] : []),
        ]
          .map((l) => (l ? `<p style="margin:0 0 6px">${escape(l)}</p>` : '<br>'))
          .join('')}<p><a href="${escape(url)}">${escape(url)}</a></p></div>`,
      });
    if (deps.template && t.phone && t.reach === 'ok') {
      // one message: the first part's numbers; the details joined (a value has no line breaks)
      const p = parts[0]!;
      const details = parts
        .flatMap((q, i) => (i === 0 ? q.details : [x.line(q.got, q.total, q.what), ...q.details]))
        .join(' · ');
      for (const lang of locale === 'he' ? ['he', 'en'] : ['en', 'he']) {
        const r = await deps.send({
          to: t.phone,
          template: deps.template,
          lang,
          body: [String(p.got), String(p.total), p.what, details || x.all],
          button: path,
          ref: `delivery-report:${t.invitationId}`,
        });
        if (!missingTemplate(r)) break;
      }
    }
    return true;
  } catch (err) {
    console.error('[whatsapp] delivery report failed', t.invitationId, err);
    return false;
  }
}

/** The reports that are due (from the cron, after the queues). Never throws. */
export async function runDeliveryReports(deps: ReportDeps = defaultDeps()): Promise<{ reported: number }> {
  let reported = 0;
  try {
    for (const id of await deps.due(20)) {
      const t = await deps.take(id).catch((err: unknown) => {
        console.error('[whatsapp] delivery report take failed', id, err);
        return null;
      });
      if (t && (await deliverReport(t, deps))) reported++;
    }
  } catch (err) {
    console.error('[whatsapp] delivery reports failed', err);
  }
  return { reported };
}
