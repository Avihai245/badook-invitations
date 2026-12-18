import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURES } from '@/features/invitations/templates/demo';

// The host's daily RSVP summary goes out once a day per invitation, even when two runs read the same
// list of summaries due at the same moment — the daily call and the clock's every few minutes (m49-d0).
// Each run takes the invitation's summary first (app_job_claim on "digest:<id>", as the database does
// it: app_meta's row, its value = when it was last sent, updated_at = when a run took it).

vi.mock('server-only', () => ({}));
vi.mock('@/lib/env', () => ({
  serverEnv: () => ({ INVITES_PUBLIC_BASE_URL: 'https://example.test', INVITES_BRAND_NAME: 'Badook' }),
}));
const sendEmail = vi.fn(async (_: { to: string; kind: string }) => true);
vi.mock('@/features/invitations/server/email', () => ({ sendEmail }));

/** app_meta's job rows, as app_job_claim and app_job_done keep them (dbNow: the database's clock) */
const meta = new Map<string, { value: number; updatedAt: number }>();
let dbNow = 0;
/** invitations marked as sent today (mark_rsvp_digest_sent): they are no longer due */
const marked = new Set<string>();
const DUE = {
  id: 'inv-1',
  email: 'host@example.com',
  document: FIXTURES['wedding-he-en'],
  responses: [{ name: 'דנה', attending: true, adults: 2, children: 0 }],
};
/** what rsvp_digest_due_local returns, read by every run before any of them sends */
let due: (typeof DUE)[] = [];

const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
  await Promise.resolve();
  if (fn === 'rsvp_digest_due_local') return { data: due, error: null };
  if (fn === 'app_job_claim') {
    const key = `job:${args.p_name as string}`;
    const row = meta.get(key);
    if (!row) {
      meta.set(key, { value: -Infinity, updatedAt: dbNow });
      return { data: true, error: null };
    }
    const take =
      row.value < Date.parse(args.p_due as string) &&
      row.updatedAt < dbNow - (args.p_lease_seconds as number) * 1000;
    if (take) row.updatedAt = dbNow;
    return { data: take, error: null };
  }
  if (fn === 'app_job_done') {
    const key = `job:${args.p_name as string}`;
    meta.set(key, { value: dbNow, updatedAt: meta.get(key)?.updatedAt ?? dbNow });
    return { data: null, error: null };
  }
  if (fn === 'mark_rsvp_digest_sent') {
    marked.add(args.p_id as string);
    return { data: null, error: null };
  }
  return { data: null, error: { message: `unexpected ${fn}` } };
});
vi.mock('@/lib/supabase/server', () => ({ serviceDb: () => ({ rpc }) }));

const { sendDigests } = await import('@/features/invitations/server/notify');

const at = (iso: string) => {
  dbNow = Date.parse(iso);
  return new Date(iso);
};

beforeEach(() => {
  meta.clear();
  marked.clear();
  sendEmail.mockClear();
  sendEmail.mockImplementation(async () => true);
  rpc.mockClear();
  due = [DUE];
});

describe('the daily RSVP summary is sent once per invitation (m49-d0)', () => {
  it('two runs at the same moment: one email, and only one of them counts it as sent', async () => {
    const now = at('2027-03-01T06:05:00Z');
    const results = await Promise.all([sendDigests(now), sendDigests(now)]);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0]![0]).toMatchObject({ to: 'host@example.com', kind: 'rsvp_digest' });
    expect(results.map((r) => r.sent).sort()).toEqual([0, 1]);
    expect(results.every((r) => r.failed === 0)).toBe(true);
  });

  it('a run that read the list before another one sent it leaves it alone, even after the lease', async () => {
    const started = at('2027-03-01T06:05:00Z');
    await sendDigests(started);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    // a second run that began at the same moment, but reached the invitation 3 minutes later
    at('2027-03-01T06:08:00Z');
    expect(await sendDigests(started)).toEqual({ sent: 0, failed: 0 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('an email that failed is tried again once the lease is over, not while another run holds it', async () => {
    sendEmail.mockImplementationOnce(async () => false);
    expect(await sendDigests(at('2027-03-01T06:05:00Z'))).toEqual({ sent: 0, failed: 1 });
    // a minute later: the failed run's lease is still on
    expect(await sendDigests(at('2027-03-01T06:06:00Z'))).toEqual({ sent: 0, failed: 0 });
    // five minutes later: taken again, and sent
    expect(await sendDigests(at('2027-03-01T06:10:00Z'))).toEqual({ sent: 1, failed: 0 });
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(marked.has('inv-1')).toBe(true);
  });

  it('the next day it is sent again', async () => {
    await sendDigests(at('2027-03-01T06:05:00Z'));
    await sendDigests(at('2027-03-02T06:05:00Z'));
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it('an invitation with nothing to say is not taken (no job row for it)', async () => {
    due = [{ ...DUE, responses: [] }];
    await sendDigests(at('2027-03-01T06:05:00Z'));
    expect(sendEmail).not.toHaveBeenCalled();
    expect(rpc.mock.calls.some(([fn]) => fn === 'app_job_claim')).toBe(false);
  });
});
