import { describe, expect, it } from 'vitest';
import { messagesEn } from '@/features/admin/i18n/messages.en';
import { messagesHe } from '@/features/admin/i18n/messages.he';
import {
  daysBetween,
  emailDays,
  emailGroupOf,
  emailTotals,
  israelDay,
  noticesSince,
  viewEmail,
  WA_KINDS,
  waDays,
  waTotals,
  withNotices,
  type FailureRaw,
  type MessagesRaw,
  type NoticeRow,
} from '@/features/admin/messages/model';
import type { EmailKind } from '@/features/invitations/server/email';

// The console's messages (features/admin/messages/model.ts): WhatsApp's totals and rates by kind, the
// days of the chart, the emails by group — from the database's counts (the seeded month of
// tests/db/admin-money.test.ts).

const TOTALS: MessagesRaw['totals'] = [
  { kind: 'gallery', status: 'delivered', n: 1, usd: 0.0353 },
  { kind: 'gallery', status: 'failed', n: 1, usd: 0.0353 },
  { kind: 'invitation', status: 'delivered', n: 1, usd: 0.0353 },
  { kind: 'invitation', status: 'failed', n: 1, usd: 0.0353 },
  { kind: 'invitation', status: 'queued', n: 1, usd: 0.0353 },
  { kind: 'invitation', status: 'read', n: 3, usd: 0.1059 },
  { kind: 'invitation', status: 'sent', n: 1, usd: 0.0353 },
  { kind: 'table', status: 'failed', n: 1, usd: 0.0353 },
  { kind: 'table', status: 'read', n: 2, usd: 0.0706 },
];

describe('WhatsApp', () => {
  it('totals and rates: delivered of those that went out, read of those delivered; cost of what Meta charges for', () => {
    const all = waTotals(TOTALS);
    expect(all).toMatchObject({ total: 12, pending: 1, sent: 8, delivered: 7, read: 5, failed: 3 });
    expect(all.deliveredRate).toBeCloseTo(7 / 11);
    expect(all.readRate).toBeCloseTo(5 / 7);
    expect(all.failRate).toBeCloseTo(3 / 11);
    // not the failed ones, not the queued one
    expect(all.usd).toBeCloseTo(0.2824, 6);
    expect(waTotals(TOTALS, 'table')).toMatchObject({ total: 3, delivered: 2, read: 2, failed: 1 });
    expect(waTotals(TOTALS, 'gallery').readRate).toBe(0);
    // nothing finished yet: no rates
    expect(waTotals([{ kind: 'invitation', status: 'queued', n: 4, usd: 0.1412 }])).toMatchObject({
      total: 4,
      pending: 4,
      deliveredRate: null,
      readRate: null,
      failRate: null,
      usd: 0,
    });
  });

  it('every day of the 30, queued and sending as waiting, by kind or all', () => {
    const raw = {
      from: '2026-09-13',
      to: '2026-09-15',
      days: [
        { day: '2026-09-13', kind: 'invitation', status: 'read', n: 4 },
        { day: '2026-09-13', kind: 'table', status: 'read', n: 2 },
        { day: '2026-09-15', kind: 'invitation', status: 'queued', n: 3 },
        { day: '2026-09-15', kind: 'invitation', status: 'sending', n: 1 },
        { day: '2026-09-15', kind: 'gallery', status: 'failed', n: 1 },
        // outside the range: ignored
        { day: '2026-09-12', kind: 'invitation', status: 'read', n: 9 },
      ],
    } satisfies Pick<MessagesRaw, 'days' | 'from' | 'to'>;
    const zero = { read: 0, delivered: 0, sent: 0, failed: 0, pending: 0 };
    expect(waDays(raw, 'all')).toEqual([
      { day: '2026-09-13', ...zero, read: 6 },
      { day: '2026-09-14', ...zero },
      { day: '2026-09-15', ...zero, failed: 1, pending: 4 },
    ]);
    expect(waDays(raw, 'table').map((d) => d.read)).toEqual([2, 0, 0]);
    // across the clocks' change and a month's end
    expect(daysBetween('2026-10-24', '2026-10-26')).toEqual(['2026-10-24', '2026-10-25', '2026-10-26']);
    expect(daysBetween('2026-08-30', '2026-09-02')).toHaveLength(4);
    expect(daysBetween('2026-09-02', '2026-09-01')).toEqual([]);
  });
});

describe('emails', () => {
  it('five groups on the chart (each keeps its color); the kinds in the table, the most first', () => {
    expect(
      ['rsvp_reply', 'rsvp_digest', 'review', 'billing_alert', 'contact', 'support', 'other', 'new_kind'].map(
        emailGroupOf,
      ),
    ).toEqual(['replies', 'digests', 'review', 'team', 'team', 'team', 'other', 'other']);
    const raw = {
      from: '2026-09-14',
      to: '2026-09-15',
      emails: [
        { day: '2026-09-14', kind: 'rsvp_reply', status: 'sent', n: 3 },
        { day: '2026-09-14', kind: 'rsvp_reply', status: 'failed', n: 1 },
        { day: '2026-09-14', kind: 'contact', status: 'sent', n: 2 },
        { day: '2026-09-15', kind: 'billing_alert', status: 'skipped', n: 1 },
        { day: '2026-09-15', kind: 'review', status: 'sent', n: 2 },
      ],
    } satisfies Pick<MessagesRaw, 'emails' | 'from' | 'to'>;
    expect(emailDays(raw)).toEqual([
      { day: '2026-09-14', replies: 4, digests: 0, review: 0, team: 2, other: 0 },
      { day: '2026-09-15', replies: 0, digests: 0, review: 2, team: 1, other: 0 },
    ]);
    expect(emailTotals(raw)).toEqual([
      { kind: 'rsvp_reply', sent: 3, failed: 1, skipped: 0 },
      { kind: 'contact', sent: 2, failed: 0, skipped: 0 },
      { kind: 'review', sent: 2, failed: 0, skipped: 0 },
      { kind: 'billing_alert', sent: 0, failed: 0, skipped: 1 },
    ]);
  });
});

describe('the messages the database function doesn’t count (reminders, thank-yous, the album)', () => {
  // 13 Dec 2026, noon in Israel (UTC+2)
  const NOW = Date.parse('2026-12-13T10:00:00Z');
  const failure = (id: string, kind: FailureRaw['kind'], at: string): FailureRaw => ({
    id,
    kind,
    at,
    error: 'rate limit',
    invitationId: 'inv-1',
    slug: 'dana-and-yoni',
    hosts: null,
    locale: 'he',
    ownerId: 'owner-1',
    ownerName: 'Dana',
    ownerEmail: 'd***@example.com',
  });
  const RAW: MessagesRaw = {
    from: '2026-11-14',
    to: '2026-12-13',
    days: [{ day: '2026-12-13', kind: 'invitation', status: 'read', n: 2 }],
    totals: [{ kind: 'invitation', status: 'read', n: 2, usd: 0.0706 }],
    monthUsd: 0.0706,
    queue: [
      { kind: 'invitation', queued: 1, retrying: 0, sending: 0, stuck: 0, oldestAt: '2026-12-13T09:00:00Z' },
    ],
    errors: [{ error: 'rate limit', n: 3, lastAt: '2026-12-09T00:00:00Z', invitation: 3 }],
    failures: [failure('f-inv', 'invitation', '2026-12-11T08:00:00Z')],
    optOuts: { total: 0, last30: 0, reply: 0, meta: 0 },
    emails: [],
  };
  const notice = (
    n: Partial<NoticeRow> & Pick<NoticeRow, 'id' | 'kind' | 'status' | 'createdAt'>,
  ): NoticeRow => ({
    priceUsd: 0,
    updatedAt: n.createdAt,
    error: null,
    claimedAt: null,
    nextAttemptAt: null,
    ...n,
  });
  const ROWS: NoticeRow[] = [
    // after Israel's midnight: the 13th there
    notice({
      id: 'r1',
      kind: 'reminder',
      status: 'delivered',
      createdAt: '2026-12-12T22:30:00Z',
      priceUsd: 0.0353,
    }),
    notice({
      id: 'r2',
      kind: 'reminder',
      status: 'read',
      createdAt: '2026-12-01T08:00:00Z',
      priceUsd: 0.0353,
    }),
    notice({
      id: 't1',
      kind: 'thanks',
      status: 'failed',
      createdAt: '2026-12-10T09:00:00Z',
      updatedAt: '2026-12-10T09:05:00Z',
      error: ' rate limit ',
    }),
    // last month: in the 30 days, not in this month's cost
    notice({
      id: 'e1',
      kind: 'event_reminder',
      status: 'sent',
      createdAt: '2026-11-20T09:00:00Z',
      priceUsd: 0.03,
    }),
    // being sent for 20 minutes: stuck
    notice({
      id: 'e2',
      kind: 'event_reminder',
      status: 'sending',
      createdAt: '2026-12-13T09:30:00Z',
      claimedAt: '2026-12-13T09:40:00Z',
    }),
    // queued long ago (read because it still waits), waiting for another try: not in the 30 days
    notice({
      id: 'a1',
      kind: 'album',
      status: 'queued',
      createdAt: '2026-11-01T09:00:00Z',
      nextAttemptAt: '2026-12-13T10:05:00Z',
    }),
  ];

  it('reads from a day before the 30 days’ first (or this month’s, the earlier) — in Israel', () => {
    expect(israelDay('2026-12-12T22:30:00Z')).toBe('2026-12-13');
    expect(israelDay('2026-07-12T21:30:00Z')).toBe('2026-07-13');
    expect(noticesSince(NOW)).toBe('2026-11-13T00:00:00.000Z');
    // the 31st: the month's first is the earlier
    expect(noticesSince(Date.parse('2026-12-31T10:00:00Z'))).toBe('2026-11-30T00:00:00.000Z');
  });

  it('are counted with the others: by day and kind, the totals, this month’s cost, the queue, the errors and the failures', () => {
    const all = withNotices(
      RAW,
      { rows: ROWS, failures: [failure('f-th', 'thanks', '2026-12-10T09:05:00Z')] },
      NOW,
    );
    expect(all.days).toEqual(
      expect.arrayContaining([
        { day: '2026-12-13', kind: 'reminder', status: 'delivered', n: 1 },
        { day: '2026-12-01', kind: 'reminder', status: 'read', n: 1 },
        { day: '2026-12-10', kind: 'thanks', status: 'failed', n: 1 },
        { day: '2026-11-20', kind: 'event_reminder', status: 'sent', n: 1 },
        { day: '2026-12-13', kind: 'event_reminder', status: 'sending', n: 1 },
      ]),
    );
    expect(all.days.some((d) => d.kind === 'album')).toBe(false);
    expect(waTotals(all.totals)).toMatchObject({
      total: 7,
      pending: 1,
      sent: 5,
      delivered: 4,
      read: 3,
      failed: 1,
    });
    expect(waTotals(all.totals, 'reminder')).toMatchObject({ total: 2, delivered: 2, read: 1 });
    expect(waDays(all, 'reminder').at(-1)).toMatchObject({ day: '2026-12-13', delivered: 1 });
    // this month: the database's, the two reminders; not last month's, not the failed one
    expect(all.monthUsd).toBeCloseTo(0.0706 + 0.0353 * 2, 6);

    expect(all.queue.map((q) => q.kind)).toEqual([
      'invitation',
      'reminder',
      'event_reminder',
      'thanks',
      'album',
    ]);
    expect(all.queue.find((q) => q.kind === 'album')).toEqual({
      kind: 'album',
      queued: 1,
      retrying: 1,
      sending: 0,
      stuck: 0,
      oldestAt: '2026-11-01T09:00:00Z',
    });
    expect(all.queue.find((q) => q.kind === 'event_reminder')).toMatchObject({
      sending: 1,
      stuck: 1,
      queued: 0,
    });

    // one error text, whatever the kind
    expect(all.errors).toEqual([
      { error: 'rate limit', n: 4, invitation: 3, thanks: 1, lastAt: '2026-12-10T09:05:00Z' },
    ]);
    expect(all.failures.map((f) => f.id)).toEqual(['f-inv', 'f-th']);
    // nothing else changed
    expect(withNotices(RAW, { rows: [], failures: [] }, NOW)).toEqual({ ...RAW, queue: expect.any(Array) });
  });

  it('keep the ten most common errors and the 50 latest failures', () => {
    const rows = Array.from({ length: 12 }, (_, i) =>
      notice({
        id: `x${i}`,
        kind: 'thanks',
        status: 'failed',
        createdAt: '2026-12-12T09:00:00Z',
        error: `error ${i}`,
      }),
    );
    const failures = Array.from({ length: 60 }, (_, i) =>
      failure(`n${String(i).padStart(2, '0')}`, 'reminder', new Date(NOW - i * 60_000).toISOString()),
    );
    const all = withNotices(RAW, { rows, failures }, NOW);
    expect(all.errors).toHaveLength(10);
    expect(all.errors[0]).toMatchObject({ error: 'rate limit', n: 3 });
    expect(all.failures).toHaveLength(50);
    expect(all.failures[0]!.id).toBe('n00');
  });

  it('show an owner’s email as the role may see it', () => {
    expect(viewEmail('dana@example.com', true)).toBe('dana@example.com');
    expect(viewEmail('dana@example.com', false)).toBe('d***@example.com');
    expect(viewEmail(null, false)).toBeNull();
  });

  it('each kind has a name on the screen, in both languages', () => {
    for (const k of WA_KINDS) {
      expect(messagesHe.kinds[k]).toBeTruthy();
      expect(messagesEn.kinds[k]).toBeTruthy();
    }
  });
});

describe('the emails’ kinds', () => {
  // every kind the app logs (features/invitations/server/email.ts)
  const KINDS: Record<EmailKind, true> = {
    rsvp_reply: true,
    rsvp_digest: true,
    plan_reminder: true,
    scheduled_send: true,
    review: true,
    billing_alert: true,
    contact: true,
    support: true,
    other: true,
  };
  it('have a name in both languages, never the raw key', () => {
    for (const k of Object.keys(KINDS)) {
      expect((messagesHe.emails.kinds as Record<string, string>)[k], k).toBeTruthy();
      expect((messagesEn.emails.kinds as Record<string, string>)[k], k).toBeTruthy();
    }
  });
});
