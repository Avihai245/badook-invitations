import { beforeEach, describe, expect, it, vi } from 'vitest';
import { waTotals, type FailureRaw, type MessagesRaw, type NoticeRow } from '@/features/admin/messages/model';

// The console's messages page (features/admin/messages/server.ts): admin_messages_overview counts the
// invitations, the table numbers and the gallery links; the RSVP and event-day reminders, the thank-yous
// and the album's thank-yous (whatsapp_notices, album_notices) are read from their tables and counted
// with them. When those can't be read, the page shows the database's own (logged), never an error.

vi.mock('server-only', () => ({}));
vi.mock('@/lib/env', () => ({ serverEnv: () => ({ INVITES_USD_TO_ILS: 3.7 }) }));
const rpc = vi.fn();
vi.mock('@/features/admin/server/db', () => ({ adminRpc: (fn: string, args: unknown) => rpc(fn, args) }));
const noticeRows = vi.fn();
const failedNotices = vi.fn();
const failureDetails = vi.fn();
vi.mock('@/features/admin/server/notices', () => ({
  noticeRows: (...a: unknown[]) => noticeRows(...a),
  failedNotices: () => failedNotices(),
  failureDetails: (...a: unknown[]) => failureDetails(...a),
}));

const { loadMessages } = await import('@/features/admin/messages/server');

const NOW = Date.parse('2026-12-13T10:00:00Z');
const STAFF = { userId: 'staff-1', email: 's@example.com', role: 'support' as const, permissions: [] };
const RAW: MessagesRaw = {
  from: '2026-11-14',
  to: '2026-12-13',
  days: [{ day: '2026-12-12', kind: 'invitation', status: 'read', n: 3 }],
  totals: [{ kind: 'invitation', status: 'read', n: 3, usd: 0.1059 }],
  monthUsd: 0.1059,
  queue: [],
  errors: [],
  failures: [],
  optOuts: { total: 0, last30: 0, reply: 0, meta: 0 },
  emails: [],
};
const row = (id: string, kind: NoticeRow['kind'], status: NoticeRow['status'], priceUsd = 0): NoticeRow => ({
  id,
  kind,
  status,
  priceUsd,
  createdAt: '2026-12-12T09:00:00Z',
  updatedAt: '2026-12-12T09:01:00Z',
  error: status === 'failed' ? '131026' : null,
  claimedAt: null,
  nextAttemptAt: null,
});

beforeEach(() => {
  rpc.mockReset().mockResolvedValue(RAW);
  noticeRows.mockReset();
  failedNotices.mockReset().mockResolvedValue([]);
  failureDetails.mockReset().mockResolvedValue([]);
});

describe('the messages page', () => {
  it('counts every kind the system’s number sends: the reminders, the thank-yous and the album’s too', async () => {
    noticeRows.mockResolvedValue([
      row('n1', 'reminder', 'read', 0.0353),
      row('n2', 'reminder', 'failed'),
      row('n3', 'reminder', 'queued'),
      row('n4', 'event_reminder', 'delivered', 0.0353),
      row('n5', 'thanks', 'sent', 0.0353),
      row('n6', 'album', 'read', 0.0353),
    ]);
    const failure: FailureRaw = {
      id: 'n2',
      kind: 'reminder',
      at: '2026-12-12T09:01:00Z',
      error: '131026',
      invitationId: 'inv-1',
      slug: 'dana',
      hosts: null,
      locale: 'he',
      ownerId: 'o-1',
      ownerName: 'Dana',
      ownerEmail: 'd***@example.com',
    };
    failedNotices.mockResolvedValue([
      {
        id: 'n2',
        kind: 'reminder',
        error: '131026',
        updated_at: '2026-12-12T09:01:00Z',
        invitation_id: 'inv-1',
        owner_id: 'o-1',
      },
    ]);
    failureDetails.mockResolvedValue([failure]);
    const data = await loadMessages(STAFF, NOW);
    // from a day before the 30 days' first; those still waiting whenever they were queued
    expect(noticeRows).toHaveBeenCalledWith('2026-11-13T00:00:00.000Z', { waiting: true });
    expect(failureDetails).toHaveBeenCalledWith([expect.objectContaining({ id: 'n2' })], false);
    expect(waTotals(data.totals)).toMatchObject({ total: 9, read: 5, failed: 1, pending: 1 });
    for (const kind of ['reminder', 'event_reminder', 'thanks', 'album'] as const)
      expect(waTotals(data.totals, kind).total).toBeGreaterThan(0);
    expect(data.monthIls).toBe(Math.round((0.1059 + 0.0353 * 4) * 3.7 * 100) / 100);
    expect(data.queue.find((q) => q.kind === 'reminder')).toMatchObject({ queued: 1 });
    expect(data.errors).toEqual([expect.objectContaining({ error: '131026', n: 1, reminder: 1 })]);
    expect(data.failures).toEqual([expect.objectContaining({ id: 'n2', kind: 'reminder', title: 'dana' })]);
  });

  it('the notices couldn’t be read: the database’s own numbers (logged), not an error page', async () => {
    noticeRows.mockRejectedValue(new Error('whatsapp_notices: permission denied'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const data = await loadMessages(STAFF, NOW);
    expect(waTotals(data.totals).total).toBe(3);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
