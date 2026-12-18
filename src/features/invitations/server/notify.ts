import 'server-only';
import { serverEnv } from '@/lib/env';
import { serviceDb } from '@/lib/supabase/server';
import { migrateDocument } from '../contracts/migrate';
import type { InvitationDocument } from '../contracts/types';
import { digestEmail, replyEmail, type ReplySummary } from '../lib/notify-email';
import type { NotifyMode } from '../lib/responses';
import { hostLanguageOf } from '../lib/locales';
import { hostsLine } from '../lib/text';
import { sendEmail } from './email';

const dashboardUrl = (id: string) => `${serverEnv().INVITES_PUBLIC_BASE_URL}/app/invitations/${id}/responses`;

/**
 * After a guest's reply is saved: an email to the host when the invitation notifies on every reply
 * (§4). The emails are in the invitation's default language.
 */
export async function notifyReply(saved: {
  invitationId: string;
  doc: InvitationDocument;
  reply: ReplySummary;
}): Promise<void> {
  const { data, error } = await serviceDb().rpc('rsvp_notification_target', {
    p_invitation_id: saved.invitationId,
  });
  if (error) throw new Error(`rsvp_notification_target: ${error.message}`);
  const target = data as { id: string; email: string | null; mode: NotifyMode } | null;
  if (!target?.email || target.mode !== 'each') return;
  // the email in the host's language; the names as the invitation writes them
  const locale = hostLanguageOf(saved.doc);
  await sendEmail({
    to: target.email,
    kind: 'rsvp_reply',
    ...replyEmail({
      locale,
      title: hostsLine(saved.doc.hosts, saved.doc.defaultLocale),
      reply: saved.reply,
      dashboardUrl: dashboardUrl(target.id),
      brand: serverEnv().INVITES_BRAND_NAME,
    }),
  });
}

interface DigestItem {
  id: string;
  email: string | null;
  document: unknown;
  responses: { name: string; attending: boolean; adults: number; children: number }[];
}

/** The daily summary's hour, on the clock of the invitation's own time zone. */
export const DIGEST_LOCAL_HOUR = 8;

/** How long one run holds an invitation's summary while it sends it (an email gives up after 8 s). */
const DIGEST_LEASE_SECONDS = 120;

/**
 * This run takes the invitation's summary — no other run is sending it now, and none sent it since
 * this run began (app_job_claim on "digest:<id>": the daily call and the clock's every few minutes may
 * run at the same moment, and each read the same list of summaries due).
 */
async function claimDigest(db: ReturnType<typeof serviceDb>, id: string, now: Date): Promise<boolean> {
  const { data, error } = await db.rpc('app_job_claim', {
    p_name: `digest:${id}`,
    p_due: now.toISOString(),
    p_lease_seconds: DIGEST_LEASE_SECONDS,
  });
  if (error) throw new Error(`app_job_claim: ${error.message}`);
  return data === true;
}

/**
 * The daily summary: one email per invitation with new replies, at 08:00 in the invitation's own time
 * zone (rsvp_digest_due_local) — a host in New York gets it at 08:00 there, not at Israel's. The clock
 * looks every few minutes (features/jobs); each invitation's goes out once a day, by one run only
 * (claimDigest).
 */
export async function sendDigests(now: Date): Promise<{ sent: number; failed: number }> {
  const db = serviceDb();
  const { data, error } = await db.rpc('rsvp_digest_due_local', {
    p_now: now.toISOString(),
    p_hour: DIGEST_LOCAL_HOUR,
  });
  if (error) throw new Error(`rsvp_digest_due_local: ${error.message}`);
  let sent = 0;
  let failed = 0;
  for (const item of (data ?? []) as DigestItem[]) {
    if (!item.email || !item.responses?.length) continue;
    let doc: InvitationDocument;
    try {
      doc = migrateDocument(item.document);
    } catch {
      failed++;
      continue;
    }
    if (!(await claimDigest(db, item.id, now))) continue;
    const locale = hostLanguageOf(doc);
    const ok = await sendEmail({
      to: item.email,
      kind: 'rsvp_digest',
      ...digestEmail({
        locale,
        title: hostsLine(doc.hosts, doc.defaultLocale),
        replies: item.responses.map((r) => ({ ...r, message: null })),
        dashboardUrl: dashboardUrl(item.id),
        brand: serverEnv().INVITES_BRAND_NAME,
      }),
    });
    if (!ok) {
      failed++;
      continue;
    }
    const marked = await db.rpc('mark_rsvp_digest_sent', { p_id: item.id, p_at: now.toISOString() });
    if (marked.error) throw new Error(`mark_rsvp_digest_sent: ${marked.error.message}`);
    // sent: the claim's record says when, so a run that began before it leaves this one alone
    const done = await db.rpc('app_job_done', { p_name: `digest:${item.id}` });
    if (done.error) console.error('[digest] app_job_done', item.id, done.error.message);
    sent++;
  }
  return { sent, failed };
}
