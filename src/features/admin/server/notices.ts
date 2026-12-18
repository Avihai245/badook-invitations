import 'server-only';
import { serviceDb } from '@/lib/supabase/server';
import {
  FAILURES_MAX,
  viewEmail,
  type FailureRaw,
  type NoticeKind,
  type NoticeRow,
  type WaStatus,
} from '../messages/model';

/**
 * The WhatsApp messages the console's database functions (admin_messages_overview, admin_finance_overview
 * — supabase/migrations/*_admin_money_messages.sql) don't count, read from their tables: the RSVP and
 * event-day reminders and the thank-yous (whatsapp_notices, added after those functions) and the
 * thank-yous with the album's link (album_notices). From the system's number only. The service role
 * reads them: the callers have checked the staff member's permission (the page, and the database
 * function they call with it).
 */

/** The two tables; whatsapp_notices' kind is its template. */
const NOTICE_TABLES = [
  { table: 'whatsapp_notices', kind: (r: { template?: string }) => r.template as NoticeKind, template: true },
  { table: 'album_notices', kind: () => 'album' as const, template: false },
] as const;
/** PostgREST answers at most 1,000 rows a request (Supabase's default): read page by page. */
const PAGE = 1000;
const MAX_PAGES = 50;

type NoticeDbRow = {
  id: string;
  template?: string;
  status: WaStatus;
  price_usd: number | string;
  created_at: string;
  updated_at: string;
  error: string | null;
  claimed_at: string | null;
  next_attempt_at: string | null;
};

export type FailedNotice = {
  id: string;
  kind: NoticeKind;
  error: string | null;
  updated_at: string;
  invitation_id: string;
  owner_id: string;
};

/**
 * The notices queued since `since` — with `waiting`, also those still queued or being sent whenever
 * they were queued; with `charged`, only those Meta charges for (sent, delivered, read). The 'skipped'
 * ones (the guest answered meanwhile: never sent) never.
 */
export async function noticeRows(
  since: string,
  { waiting = false, charged = false }: { waiting?: boolean; charged?: boolean } = {},
): Promise<NoticeRow[]> {
  const db = serviceDb();
  const out: NoticeRow[] = [];
  for (const t of NOTICE_TABLES) {
    for (let page = 0; page < MAX_PAGES; page++) {
      let q = db
        .from(t.table)
        .select(
          `id, ${t.template ? 'template, ' : ''}status, price_usd, created_at, updated_at, error, claimed_at, next_attempt_at`,
        );
      q = waiting ? q.or(`created_at.gte."${since}",status.in.(queued,sending)`) : q.gte('created_at', since);
      q = charged ? q.in('status', ['sent', 'delivered', 'read']) : q.neq('status', 'skipped');
      if (!t.template) q = q.eq('channel', 'whatsapp');
      const { data, error } = await q
        .order('created_at')
        .order('id')
        .range(page * PAGE, page * PAGE + PAGE - 1);
      if (error) throw new Error(`${t.table}: ${error.message}`);
      // (a select built per table: the client can't type it)
      const rows = (data ?? []) as unknown as NoticeDbRow[];
      for (const r of rows)
        out.push({
          id: r.id,
          kind: t.kind(r),
          status: r.status,
          priceUsd: Number(r.price_usd) || 0,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          error: r.error,
          claimedAt: r.claimed_at,
          nextAttemptAt: r.next_attempt_at,
        });
      if (rows.length < PAGE) break;
    }
  }
  return out;
}

/** The latest failed notices of each table (any time), without their invitation and owner. */
export async function failedNotices(): Promise<FailedNotice[]> {
  const db = serviceDb();
  const lists = await Promise.all(
    NOTICE_TABLES.map(async (t) => {
      let q = db
        .from(t.table)
        .select(`id, ${t.template ? 'template, ' : ''}error, updated_at, invitation_id, owner_id`)
        .eq('status', 'failed');
      if (!t.template) q = q.eq('channel', 'whatsapp');
      const { data, error } = await q.order('updated_at', { ascending: false }).limit(FAILURES_MAX);
      if (error) throw new Error(`${t.table}: ${error.message}`);
      return ((data ?? []) as unknown as (Omit<FailedNotice, 'kind'> & { template?: string })[]).map(
        ({ template, ...r }) => ({ ...r, kind: t.kind({ template }) }),
      );
    }),
  );
  return lists.flat();
}

/**
 * The failures with their invitation and owner, as admin_messages_overview gives its own (the owner's
 * email as the role may see it: `pii`, users.pii).
 */
export async function failureDetails(rows: readonly FailedNotice[], pii: boolean): Promise<FailureRaw[]> {
  if (!rows.length) return [];
  const db = serviceDb();
  const invitationIds = [...new Set(rows.map((r) => r.invitation_id))];
  const ownerIds = [...new Set(rows.map((r) => r.owner_id))];
  const [invitations, accounts, emails] = await Promise.all([
    db
      .from('invitations')
      .select('id, slug, hosts:draft->hosts, locale:draft->>defaultLocale')
      .in('id', invitationIds)
      .then(({ data, error }) => {
        if (error) throw new Error(`invitations: ${error.message}`);
        return (data ?? []) as { id: string; slug: string | null; hosts: unknown; locale: string | null }[];
      }),
    db
      .from('accounts')
      .select('user_id, full_name')
      .in('user_id', ownerIds)
      .then(({ data, error }) => {
        if (error) throw new Error(`accounts: ${error.message}`);
        return (data ?? []) as { user_id: string; full_name: string | null }[];
      }),
    Promise.all(
      ownerIds.map(async (id) => {
        const { data } = await db.auth.admin.getUserById(id);
        return [id, data.user?.email ?? null] as const;
      }),
    ),
  ]);
  const invitation = new Map(invitations.map((i) => [i.id, i]));
  const name = new Map(accounts.map((a) => [a.user_id, a.full_name]));
  const email = new Map(emails);
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    at: r.updated_at,
    error: r.error,
    invitationId: r.invitation_id,
    slug: invitation.get(r.invitation_id)?.slug ?? null,
    hosts: invitation.get(r.invitation_id)?.hosts ?? null,
    locale: invitation.get(r.invitation_id)?.locale ?? null,
    ownerId: r.owner_id,
    ownerName: name.get(r.owner_id) ?? null,
    ownerEmail: viewEmail(email.get(r.owner_id) ?? null, pii),
  }));
}
