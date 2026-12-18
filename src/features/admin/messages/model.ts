/**
 * The console's messages area (/app/admin/messages): what the database counts (admin_messages_overview,
 * supabase/migrations/*_admin_money_messages.sql) and what is worked out from it here — totals and
 * rates, the days of a chart, the emails by group. Isomorphic and pure (tests/unit/admin-messages.test.ts).
 *
 * WhatsApp's kinds, each from the system's number: the invitations (whatsapp_messages), the RSVP
 * reminders, the event-day reminders and the thank-yous (whatsapp_notices, by its template), the table
 * numbers on the event day (seating_notices), the gallery links (gallery_notices) and the thank-yous
 * with the album's link (album_notices). admin_messages_overview counts three of them; the notices of
 * the other four are read from their tables (messages/server.ts) and added here (withNotices). A
 * message counts on the day it was queued (Israel), with the status it has now.
 */

export const WA_KINDS = [
  'invitation',
  'reminder',
  'event_reminder',
  'table',
  'gallery',
  'thanks',
  'album',
] as const;
export type WaKind = (typeof WA_KINDS)[number];
/** The kinds admin_messages_overview doesn't count: whatsapp_notices' templates and album_notices. */
export type NoticeKind = Extract<WaKind, 'reminder' | 'event_reminder' | 'thanks' | 'album'>;
export const WA_STATUSES = ['queued', 'sending', 'sent', 'delivered', 'read', 'failed'] as const;
export type WaStatus = (typeof WA_STATUSES)[number];

export type EmailStatus = 'sent' | 'failed' | 'skipped';

export interface FailureRaw {
  id: string;
  kind: WaKind;
  at: string;
  error: string | null;
  invitationId: string;
  slug: string | null;
  /** the invitation's hosts (its draft), for its title */
  hosts: unknown;
  locale: string | null;
  ownerId: string;
  ownerName: string | null;
  /** masked for roles without users.pii */
  ownerEmail: string | null;
}

export interface QueueRow {
  kind: WaKind;
  /** waiting to go (retrying included) */
  queued: number;
  /** waiting for another try (Meta asked to slow down) */
  retrying: number;
  sending: number;
  /**
   * sending for more than 10 minutes: the sender stopped. The next turn of the queue marks it failed
   * ('timeout') and gives the credit back — it isn't sent again (WhatsApp may already have it)
   */
  stuck: number;
  /** the oldest one waiting (null: none) */
  oldestAt: string | null;
}

/** Failures with one error text: how many of each kind (the kinds without any are left out). */
export type ErrorRow = { error: string; n: number; lastAt: string } & Partial<Record<WaKind, number>>;

export interface MessagesRaw {
  /** the 30 days (Israel), first and last */
  from: string;
  to: string;
  days: { day: string; kind: WaKind; status: WaStatus; n: number }[];
  totals: { kind: WaKind; status: WaStatus; n: number; usd: number }[];
  /** what Meta charges for this month (USD) */
  monthUsd: number;
  queue: QueueRow[];
  /** failures by their error, the ten most common (30 days) */
  errors: ErrorRow[];
  failures: FailureRaw[];
  optOuts: { total: number; last30: number; reply: number; meta: number };
  emails: { day: string; kind: string; status: EmailStatus; n: number }[];
}

// ─── the notices admin_messages_overview doesn't count ─────────────────────────────────────────

/**
 * One message of whatsapp_notices or album_notices (the system's number only), as messages/server.ts
 * reads it: those queued since the 30 days' first day (or this month's, the earlier), and those still
 * waiting whenever they were queued. 'skipped' ones (the guest answered meanwhile: never sent) aren't
 * read.
 */
export interface NoticeRow {
  id: string;
  kind: NoticeKind;
  status: WaStatus;
  priceUsd: number;
  createdAt: string;
  updatedAt: string;
  error: string | null;
  claimedAt: string | null;
  nextAttemptAt: string | null;
}

/** How many of the latest failures the page lists (as admin_messages_overview). */
export const FAILURES_MAX = 50;
/** How many errors the page groups (as admin_messages_overview). */
export const ERRORS_MAX = 10;
const STUCK_MS = 10 * 60_000;

/** A moment's day in Israel (YYYY-MM-DD). */
export const israelDay = (at: string | number): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date(at));

/**
 * The first moment to read the notices from: the 30 days' first day (today's in Israel, and the 29
 * before it) or this month's first, the earlier — a little early: what came before is left out by
 * its day.
 */
export function noticesSince(now: number): string {
  const today = israelDay(now);
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  const first = [from, `${today.slice(0, 7)}-01`].sort()[0]!;
  // Israel is UTC+2 or +3: a day before its midnight in UTC covers both
  return new Date(Date.parse(`${first}T00:00:00Z`) - 86_400_000).toISOString();
}

/** As a role sees an owner's email: whole with users.pii, else "d***@example.com" (admin_view_email). */
export function viewEmail(email: string | null, pii: boolean): string | null {
  if (!email) return null;
  if (pii) return email;
  const at = email.indexOf('@');
  return at > 0 ? `${email.slice(0, 1)}***${email.slice(at)}` : '***';
}

const CHARGED: readonly WaStatus[] = ['sent', 'delivered', 'read'];

/**
 * The database's counts with the notices it doesn't know added: the days, the totals and this month's
 * cost (by the day they were queued, as admin_messages_overview), a queue row for each of the notices'
 * kinds, their failures grouped by error (the ten most common of all kinds — of the database's own,
 * the ten it gave) and the latest of them among the latest failures.
 */
export function withNotices(
  raw: MessagesRaw,
  notices: { rows: readonly NoticeRow[]; failures: readonly FailureRaw[] },
  now: number,
): MessagesRaw {
  const month = israelDay(now).slice(0, 7);
  const inRange = notices.rows.filter((r) => {
    const day = israelDay(r.createdAt);
    return day >= raw.from && day <= raw.to;
  });

  const count = <K extends string>(rows: readonly NoticeRow[], key: (r: NoticeRow) => K) => {
    const by = new Map<K, { r: NoticeRow; n: number; usd: number }>();
    for (const r of rows) {
      const k = key(r);
      const c = by.get(k) ?? { r, n: 0, usd: 0 };
      c.n += 1;
      c.usd += r.priceUsd;
      by.set(k, c);
    }
    return [...by.values()];
  };
  const days = count(inRange, (r) => `${israelDay(r.createdAt)} ${r.kind} ${r.status}`).map(({ r, n }) => ({
    day: israelDay(r.createdAt),
    kind: r.kind as WaKind,
    status: r.status,
    n,
  }));
  const totals = count(inRange, (r) => `${r.kind} ${r.status}`).map(({ r, n, usd }) => ({
    kind: r.kind as WaKind,
    status: r.status,
    n,
    usd,
  }));
  const monthUsd = notices.rows
    .filter((r) => CHARGED.includes(r.status) && israelDay(r.createdAt).slice(0, 7) === month)
    .reduce((a, r) => a + r.priceUsd, 0);

  const queue: QueueRow[] = (['reminder', 'event_reminder', 'thanks', 'album'] as const).map((kind) => {
    const waiting = notices.rows.filter(
      (r) => r.kind === kind && (r.status === 'queued' || r.status === 'sending'),
    );
    const queued = waiting.filter((r) => r.status === 'queued');
    const sending = waiting.filter((r) => r.status === 'sending');
    return {
      kind,
      queued: queued.length,
      retrying: queued.filter((r) => r.nextAttemptAt && Date.parse(r.nextAttemptAt) > now).length,
      sending: sending.length,
      stuck: sending.filter((r) => r.claimedAt && Date.parse(r.claimedAt) < now - STUCK_MS).length,
      oldestAt: waiting.map((r) => r.createdAt).sort()[0] ?? null,
    };
  });

  const errors = new Map<string, ErrorRow>(raw.errors.map((e) => [e.error, { ...e }]));
  for (const r of inRange) {
    if (r.status !== 'failed') continue;
    const key = r.error?.trim() ?? '';
    const e = errors.get(key) ?? { error: key, n: 0, lastAt: r.updatedAt };
    e.n += 1;
    e[r.kind] = (e[r.kind] ?? 0) + 1;
    if (Date.parse(r.updatedAt) > Date.parse(e.lastAt)) e.lastAt = r.updatedAt;
    errors.set(key, e);
  }

  return {
    ...raw,
    days: [...raw.days, ...days],
    totals: [...raw.totals, ...totals],
    monthUsd: raw.monthUsd + monthUsd,
    queue: [...raw.queue, ...queue],
    errors: [...errors.values()]
      .sort((a, b) => b.n - a.n || Date.parse(b.lastAt) - Date.parse(a.lastAt))
      .slice(0, ERRORS_MAX),
    failures: [...raw.failures, ...notices.failures]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id))
      .slice(0, FAILURES_MAX),
  };
}

// ─── WhatsApp ──────────────────────────────────────────────────────────────────────────────────

export interface WaTotals {
  total: number;
  /** still queued or being sent */
  pending: number;
  /** accepted by WhatsApp: sent, delivered or read */
  sent: number;
  /** delivered or read */
  delivered: number;
  read: number;
  failed: number;
  /** what Meta charges for them: sent, delivered, read (USD) */
  usd: number;
  /** delivered ÷ (accepted + failed); null: none finished */
  deliveredRate: number | null;
  /** read ÷ delivered */
  readRate: number | null;
  /** failed ÷ (accepted + failed) */
  failRate: number | null;
}

export function waTotals(rows: MessagesRaw['totals'], kind: WaKind | 'all' = 'all'): WaTotals {
  const of = (statuses: readonly WaStatus[]) =>
    rows
      .filter((r) => (kind === 'all' || r.kind === kind) && statuses.includes(r.status))
      .reduce((a, r) => a + r.n, 0);
  const sent = of(CHARGED);
  const delivered = of(['delivered', 'read']);
  const read = of(['read']);
  const failed = of(['failed']);
  const finished = sent + failed;
  return {
    total: of(WA_STATUSES),
    pending: of(['queued', 'sending']),
    sent,
    delivered,
    read,
    failed,
    usd: rows
      .filter((r) => (kind === 'all' || r.kind === kind) && CHARGED.includes(r.status))
      .reduce((a, r) => a + r.usd, 0),
    deliveredRate: finished > 0 ? delivered / finished : null,
    readRate: delivered > 0 ? read / delivered : null,
    failRate: finished > 0 ? failed / finished : null,
  };
}

/** Every day from `from` to `to` (YYYY-MM-DD), both included. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= end && out.length < 400; t += 86_400_000)
    out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

export interface WaDay {
  day: string;
  read: number;
  /** delivered, not read (yet) */
  delivered: number;
  /** sent, not delivered (yet) */
  sent: number;
  failed: number;
  /** queued or being sent */
  pending: number;
}

/** A day per row of the chart (the stack's order: read at the bottom, then delivered, sent, failed, pending). */
export function waDays(raw: Pick<MessagesRaw, 'days' | 'from' | 'to'>, kind: WaKind | 'all'): WaDay[] {
  const byDay = new Map(
    daysBetween(raw.from, raw.to).map((day) => [
      day,
      { day, read: 0, delivered: 0, sent: 0, failed: 0, pending: 0 } as WaDay,
    ]),
  );
  for (const r of raw.days) {
    const d = byDay.get(r.day);
    if (!d || (kind !== 'all' && r.kind !== kind)) continue;
    const key: keyof Omit<WaDay, 'day'> =
      r.status === 'queued' || r.status === 'sending' ? 'pending' : r.status;
    d[key] += r.n;
  }
  return [...byDay.values()];
}

// ─── emails ────────────────────────────────────────────────────────────────────────────────────

/**
 * The emails' groups on the chart (five, so each keeps its color): guests' replies to hosts, the hosts'
 * daily summaries, the family's comments on a draft, the team's (money alerts, the contact form,
 * support), anything else.
 */
export const EMAIL_GROUPS = ['replies', 'digests', 'review', 'team', 'other'] as const;
export type EmailGroup = (typeof EMAIL_GROUPS)[number];

export function emailGroupOf(kind: string): EmailGroup {
  switch (kind) {
    case 'rsvp_reply':
      return 'replies';
    case 'rsvp_digest':
      return 'digests';
    case 'review':
      return 'review';
    case 'billing_alert':
    case 'contact':
    case 'support':
      return 'team';
    default:
      return 'other';
  }
}

export type EmailDay = { day: string } & Record<EmailGroup, number>;

export function emailDays(raw: Pick<MessagesRaw, 'emails' | 'from' | 'to'>): EmailDay[] {
  const byDay = new Map(
    daysBetween(raw.from, raw.to).map((day) => [
      day,
      { day, replies: 0, digests: 0, review: 0, team: 0, other: 0 } as EmailDay,
    ]),
  );
  for (const r of raw.emails) {
    const d = byDay.get(r.day);
    if (d) d[emailGroupOf(r.kind)] += r.n;
  }
  return [...byDay.values()];
}

export interface EmailKindTotals {
  kind: string;
  sent: number;
  failed: number;
  /** email isn't set up: only logged */
  skipped: number;
}

/** The 30 days' emails by kind, the most first. */
export function emailTotals(raw: Pick<MessagesRaw, 'emails'>): EmailKindTotals[] {
  const by = new Map<string, EmailKindTotals>();
  for (const r of raw.emails) {
    const t = by.get(r.kind) ?? { kind: r.kind, sent: 0, failed: 0, skipped: 0 };
    t[r.status] += r.n;
    by.set(r.kind, t);
  }
  return [...by.values()].sort(
    (a, b) => b.sent + b.failed + b.skipped - (a.sent + a.failed + a.skipped) || a.kind.localeCompare(b.kind),
  );
}
