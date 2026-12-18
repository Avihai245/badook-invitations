import 'server-only';
import { hostsLine } from '@/features/invitations/lib/text';
import { serverEnv } from '@/lib/env';
import { usdToIls } from '../finance/model';
import { adminRpc } from '../server/db';
import type { Staff } from '../server/gate';
import { failedNotices, failureDetails, noticeRows } from '../server/notices';
import { FAILURES_MAX, noticesSince, withNotices, type FailureRaw, type MessagesRaw } from './model';

/**
 * The messages area's database function (supabase/migrations/*_admin_money_messages.sql) — it checks
 * the staff member's role itself — with the notices it doesn't count read from their tables (the
 * staff member's role was checked by the page and by that function), and the daily job's
 * housekeeping of the console's logs.
 */

export interface FailureRow extends Omit<FailureRaw, 'hosts' | 'locale'> {
  /** the invitation's hosts as it writes them (else its address) */
  title: string;
}

export interface MessagesPageData extends Omit<MessagesRaw, 'failures'> {
  failures: FailureRow[];
  monthIls: number;
  usdRate: number;
}

/** "Noa & Itay", from an invitation's draft (anything unreadable: null). */
function titleOf(hosts: unknown, locale: string | null): string | null {
  try {
    const h = hosts as Parameters<typeof hostsLine>[0];
    if (!h || typeof h !== 'object' || !h.primary) return null;
    const l = locale ?? 'he';
    return (
      hostsLine({ primary: h.primary, secondary: h.secondary ?? null, joiner: h.joiner ?? null }, l) || null
    );
  } catch {
    return null;
  }
}

/**
 * The page's numbers: admin_messages_overview with the notices it doesn't count added (the RSVP and
 * event-day reminders, the thank-yous, the album's thank-yous). When those can't be read (the database
 * answered with an error) the page shows the database's own, and the server's log says why.
 */
async function overview(staff: Staff, now: number): Promise<MessagesRaw> {
  const unread = (err: unknown) => (
    console.error('[admin] messages: the notices could not be read', err),
    null
  );
  const [raw, notices] = await Promise.all([
    adminRpc<MessagesRaw>('admin_messages_overview', { p_actor: staff.userId }),
    Promise.all([noticeRows(noticesSince(now), { waiting: true }), failedNotices()]).catch(unread),
  ]);
  if (!notices) return raw;
  const [rows, failed] = notices;
  // only the failures that make the latest 50 need their invitation and owner
  const last = raw.failures.length >= FAILURES_MAX ? Date.parse(raw.failures.at(-1)!.at) : -Infinity;
  const shown = failed
    .filter((f) => Date.parse(f.updated_at) >= last)
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
    .slice(0, FAILURES_MAX);
  const failures = await failureDetails(shown, staff.permissions.includes('users.pii')).catch(
    (err) => (unread(err), []),
  );
  return withNotices(raw, { rows, failures }, now);
}

export async function loadMessages(staff: Staff, now = Date.now()): Promise<MessagesPageData> {
  const raw = await overview(staff, now);
  const usdRate = serverEnv().INVITES_USD_TO_ILS;
  return {
    ...raw,
    failures: raw.failures.map(({ hosts, locale, ...f }) => ({
      ...f,
      title: titleOf(hosts, locale) ?? f.slug ?? f.invitationId.slice(0, 8),
    })),
    monthIls: usdToIls(raw.monthUsd, usdRate),
    usdRate,
  };
}

/**
 * The daily job: the partner API's calls and the emails' log after 90 days (the privacy policy says
 * so). null when it couldn't run (logged).
 */
export async function consoleLogsHousekeeping(): Promise<{ partnerCalls: number; emails: number } | null> {
  return adminRpc<{ partnerCalls: number; emails: number }>('admin_logs_maintenance', {}).catch(
    (err) => (console.error('[admin] logs housekeeping failed', err), null),
  );
}
