import 'server-only';
import { accountDb, isAdminEmail, loadAccount } from '@/features/billing/server/account';
import { safeMigrateDocument } from '@/features/invitations/contracts/migrate';
import { hostLanguageOf } from '@/features/invitations/lib/locales';
import { hostsLine } from '@/features/invitations/lib/text';
import { sendEmail } from '@/features/invitations/server/email';
import { serverEnv } from '@/lib/env';
import type { MessageKind } from './catalog';
import { sendMessages, stageBlock } from './hub';
import { scheduledDb, type ClaimedSend } from './scheduled-db';

/**
 * The manual sends set for later whose time has come (from the cron, before the queues send): each goes
 * through sendMessages as if the host pressed "send now" at that moment — the same rules, credits taken
 * then. One that can't go is marked with why, and the host is emailed. Never throws.
 */

const TEXT = {
  he: {
    kind: {
      invitation: 'ההזמנה',
      reminder: 'התזכורת לאישור הגעה',
      event_reminder: 'התזכורת לפני האירוע',
      event_update: 'עדכון פרטי האירוע',
      thanks: 'הודעת התודה',
      album: 'האלבום',
    } as Record<MessageKind, string>,
    why: {
      credits: 'חסרו קרדיטים',
      template: 'ההודעה לא מאושרת בוואטסאפ',
      not_published: 'ההזמנה לא מפורסמת',
      not_configured: 'וואטסאפ לא מחובר',
      feature_off: 'האלבום לא כלול או לא פעיל',
      nobody: 'אף אחד מהאורחים שנבחרו לא יכול לקבל אותה (אין מספר, הוסר, או כבר קיבל)',
      received: 'כל האורחים שנבחרו כבר קיבלו את ההזמנה (בלי שליחה חוזרת)',
      late: 'מועד השליחה עבר',
      event_started: 'האירוע כבר התחיל (השליחה חיכתה לסוף הלילה או השבת)',
      timeout: 'השליחה לא הסתיימה',
      other: 'תקלה בשליחה',
    } as Record<string, string>,
    subject: (title: string) => `שליחה מתוזמנת לא יצאה · ${title}`,
    body: (what: string, n: number, why: string) =>
      `${what} שתוזמנה ל־${n} אורחים לא נשלחה: ${why}.\nלא ירדו קרדיטים. אפשר לשלוח אותה שוב ממסך ההודעות:`,
  },
  en: {
    kind: {
      invitation: 'The invitation',
      reminder: 'The RSVP reminder',
      event_reminder: 'The reminder before the event',
      event_update: 'The event update',
      thanks: 'The thank-you',
      album: 'The album',
    } as Record<MessageKind, string>,
    why: {
      credits: 'not enough credits',
      template: 'WhatsApp hasn’t approved the message',
      not_published: 'the invitation isn’t published',
      not_configured: 'WhatsApp isn’t connected',
      feature_off: 'the album isn’t in the plan or isn’t on',
      nobody: 'none of the chosen guests can get it (no number, removed, or already has it)',
      received: 'all the chosen guests already have the invitation (not sent again)',
      late: 'its time passed',
      event_started: 'the event had already started (the send waited out the night or Shabbat)',
      timeout: 'the send didn’t finish',
      other: 'a sending problem',
    } as Record<string, string>,
    subject: (title: string) => `A scheduled send didn’t go out · ${title}`,
    body: (what: string, n: number, why: string) =>
      `${what}, scheduled for ${n} guests, wasn’t sent: ${why}.\nNo credits were used. You can send it again from the messages screen:`,
  },
};

export interface ScheduledDeps {
  claim(limit: number): Promise<ClaimedSend[]>;
  /** the sends that won't go anymore (late, stuck): marked failed, to tell the host */
  expire?: () => Promise<(NonNullable<Awaited<ReturnType<typeof scheduledDb.done>>> & { code: string })[]>;
  send(c: ClaimedSend): Promise<{ status: number; body: Record<string, unknown> }>;
  done: typeof scheduledDb.done;
  email(m: { to: string; subject: string; html: string; text: string }): Promise<unknown>;
  base: string;
}

const defaultDeps = (): ScheduledDeps => ({
  claim: (limit) => scheduledDb.claim(limit),
  expire: () => scheduledDb.expire(),
  send: async (c) => {
    // an admin's sends are never short of credits (as when they send now; the cron has no session)
    if (isAdminEmail(c.ownerEmail)) {
      const account = await loadAccount({ id: c.ownerId, email: c.ownerEmail ?? undefined });
      if (account.credits < c.guestIds.length)
        await accountDb.creditsAdd(
          c.ownerId,
          c.guestIds.length - account.credits,
          'admin',
          `whatsapp:${c.invitationId}`,
        );
    }
    return sendMessages(c.ownerId, c.invitationId, {
      kind: c.kind,
      guestIds: c.guestIds,
      consent: true,
      ...(c.kind === 'invitation' ? { resend: c.resend } : {}),
    }) as Promise<{ status: number; body: Record<string, unknown> }>;
  },
  done: scheduledDb.done,
  email: (m) => sendEmail({ ...m, kind: 'scheduled_send' }),
  base: serverEnv().INVITES_PUBLIC_BASE_URL,
});

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

async function tell(
  t: NonNullable<Awaited<ReturnType<typeof scheduledDb.done>>>,
  code: string,
  deps: ScheduledDeps,
) {
  if (!t.email) return;
  const parsed = safeMigrateDocument(t.document);
  if (!parsed.success) return;
  const doc = parsed.data;
  const locale = hostLanguageOf(doc);
  const x = TEXT[locale];
  const url = `${deps.base}/app/invitations/${t.invitationId}/guests/whatsapp`;
  const text = x.body(x.kind[t.kind], t.guests, x.why[code] ?? x.why.other!);
  await deps.email({
    to: t.email,
    subject: x.subject(hostsLine(doc.hosts, doc.defaultLocale)),
    text: `${text}\n${url}`,
    html: `<div dir="${locale === 'he' ? 'rtl' : 'ltr'}"><p>${escape(text).replace(/\n/g, '<br>')}</p><p><a href="${escape(url)}">${escape(url)}</a></p></div>`,
  });
}

export async function runScheduledSends(
  deps: ScheduledDeps = defaultDeps(),
): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 };
  // more than 12 hours late (the scheduler was down) or stuck: the host hears it didn't go
  try {
    for (const t of (await deps.expire?.()) ?? []) {
      out.failed++;
      await tell(t, t.code, deps).catch((err: unknown) =>
        console.error('[whatsapp] scheduled send: telling the host failed', err),
      );
    }
  } catch (err) {
    console.error('[whatsapp] scheduled sends: expiry failed', err);
  }
  let claimed: ClaimedSend[] = [];
  try {
    claimed = await deps.claim(10);
  } catch (err) {
    console.error('[whatsapp] scheduled sends: claim failed', err);
    return out;
  }
  for (const c of claimed) {
    let status: 'done' | 'failed' = 'failed';
    let outcome: Record<string, unknown> = { code: 'other' };
    try {
      // a message for before the event, held by the night or Shabbat until the event started: not sent
      if (
        c.document !== undefined &&
        ['invitation', 'reminder', 'event_reminder'].includes(c.kind) &&
        stageBlock({ message: c.kind, document: c.document }) === 'event_started'
      )
        throw Object.assign(new Error('event started'), { code: 'event_started' });
      const r = await deps.send(c);
      const b = r.body;
      status = r.status === 200 && b.ok !== false ? 'done' : 'failed';
      outcome =
        status === 'done'
          ? { queued: b.queued ?? null }
          : {
              code: typeof b.code === 'string' ? b.code : 'other',
              ...(typeof b.needed === 'number' ? { needed: b.needed, balance: b.balance } : {}),
              ...(b.skipped && typeof b.skipped === 'object' ? { skipped: b.skipped } : {}),
            };
    } catch (err) {
      if ((err as { code?: string }).code === 'event_started') outcome = { code: 'event_started' };
      else console.error('[whatsapp] scheduled send failed', c.id, err);
    }
    try {
      const t = await deps.done(c.id, status, outcome);
      if (status === 'done') out.sent++;
      else {
        out.failed++;
        const skipped = outcome.skipped as { received?: number } | undefined;
        const code =
          outcome.code === 'nobody' && skipped?.received ? 'received' : String(outcome.code ?? 'other');
        if (t) await tell(t, code, deps);
      }
    } catch (err) {
      console.error('[whatsapp] scheduled send: done failed', c.id, err);
    }
  }
  return out;
}
