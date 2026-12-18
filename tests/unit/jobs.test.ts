import { beforeEach, describe, expect, it, vi } from 'vitest';

// The app's recurring jobs (features/jobs): when the daily run is due, the database deciding who runs
// a job, and the clock (pg_cron's call every minute, or the app's own on its traffic): what hosts
// scheduled first, then the WhatsApp queue, what happens at each event's local time, the daily run.

vi.mock('server-only', () => ({}));

const rpc = vi.fn();
vi.mock('@/lib/supabase/server', () => ({ serviceDb: () => ({ rpc }) }));
const env = { INVITES_JOBS_FALLBACK: true };
vi.mock('@/lib/env', () => ({ serverEnv: () => env }));
const sendDigests = vi.fn(async () => ({ sent: 2, failed: 0 }));
vi.mock('@/features/invitations/server/notify', () => ({ sendDigests }));
const reportOverdue = vi.fn(async () => 0);
vi.mock('@/features/billing/server/billing', () => ({ reportOverdue }));
const syncSeedOnce = vi.fn(async () => 'current');
vi.mock('@/features/invitations/server/seed-sync', () => ({ syncSeedOnce }));
let configured = true;
vi.mock('@/features/whatsapp/cloud-api', () => ({ cloudApiConfigured: () => configured }));
const processQueue = vi.fn(async () => ({ sent: 0, failed: 0, retried: 0 }));
vi.mock('@/features/whatsapp/sender', () => ({ processQueue }));
// the scheduled WhatsApp messages: the stages whose time came, and their own queue (features/whatsapp)
const runDueStages = vi.fn(async () => ({ ran: 0, failed: 0 }));
const syncScheduleEvents = vi.fn(async () => ({ shifted: 0 }));
vi.mock('@/features/whatsapp/hub', () => ({ runDueStages, syncScheduleEvents }));
vi.mock('@/features/whatsapp/statuses', () => ({ applyOrphanStatuses: vi.fn(async () => ({ applied: 0 })) }));
const processNotices = vi.fn(async () => ({ sent: 0, failed: 0, retried: 0 }));
vi.mock('@/features/whatsapp/notices', () => ({ processNotices }));
// the table numbers' messages and the arrivals' keeping time (features/event-day)
const processNoticeQueue = vi.fn(async () => ({ sent: 0, failed: 0, retried: 0 }));
vi.mock('@/features/event-day/server/notify', () => ({ processNoticeQueue }));
const eventDayHousekeeping = vi.fn(async () => ({ checkins: 0, undone: 0 }));
vi.mock('@/features/event-day/server/housekeeping', () => ({ eventDayHousekeeping }));

// the weekly planning email (features/planning)
const sendPlanReminders = vi.fn(async () => ({ sent: 0, skipped: 0, failed: 0 }));
vi.mock('@/features/planning/server/reminders', () => ({ sendPlanReminders }));

// what hosts scheduled (features/scheduler) and the album's emails (features/album)
const processScheduledSends = vi.fn(async () => ({ ran: 0, done: 0, failed: 0 }));
vi.mock('@/features/scheduler/server/run', () => ({ processScheduledSends }));
vi.mock('@/features/scheduler/server/deps', () => ({
  scheduleRunDeps: () => ({}),
  failureMailDeps: () => ({}),
  failureAlertDeps: () => ({}),
}));
const alertFailedSends = vi.fn(async () => ({ sent: 0, skipped: 0, failed: 0 }));
vi.mock('@/features/scheduler/server/whatsapp', () => ({ alertFailedSends }));
const mailFailedSends = vi.fn(async () => ({ mailed: 0 }));
vi.mock('@/features/scheduler/server/email', () => ({ mailFailedSends }));
const sendAlbumReadyEmails = vi.fn(async () => ({ sent: 0, skipped: 0, failed: 0 }));
vi.mock('@/features/album/server/ready', () => ({ sendAlbumReadyEmails }));
vi.mock('@/features/album/server/deps', () => ({ readyDeps: () => ({}) }));

const { dailyDue } = await import('@/features/jobs/schedule');
const { runClock, runJob, runWhatsAppQueue, tick } = await import('@/features/jobs/jobs');

/** rpc answers: app_job_claim → `claims` (in order), purge_expired → a count, the rest → null. */
function database(claims: boolean[]) {
  rpc.mockImplementation(async (fn: string) => {
    if (fn === 'app_job_claim') return { data: claims.shift() ?? false, error: null };
    if (fn === 'purge_expired') return { data: { rsvpRate: 0 }, error: null };
    return { data: null, error: null };
  });
}
const called = (fn: string) => rpc.mock.calls.filter(([name]) => name === fn);

beforeEach(() => {
  rpc.mockReset();
  processQueue.mockClear();
  sendDigests.mockClear();
  processScheduledSends.mockClear();
  sendAlbumReadyEmails.mockClear();
  env.INVITES_JOBS_FALLBACK = true;
  configured = true;
});

describe('the daily run’s turn', () => {
  it('is today at 06:00 UTC once that has come, else yesterday’s', () => {
    expect(dailyDue(new Date('2026-09-24T05:59:59Z')).toISOString()).toBe('2026-09-23T06:00:00.000Z');
    expect(dailyDue(new Date('2026-09-24T06:00:00Z')).toISOString()).toBe('2026-09-24T06:00:00.000Z');
    expect(dailyDue(new Date('2026-09-24T23:30:00Z')).toISOString()).toBe('2026-09-24T06:00:00.000Z');
    // across a month and a year
    expect(dailyDue(new Date('2027-01-01T01:00:00Z')).toISOString()).toBe('2026-12-31T06:00:00.000Z');
  });
});

describe('runJob', () => {
  it('runs only when the database gives it the job, then records it as done', async () => {
    database([false, true]);
    const job = vi.fn(async () => 'result');
    const due = new Date('2026-09-24T06:00:00Z');
    expect(await runJob('daily', due, 900, job)).toEqual({ ran: false });
    expect(job).not.toHaveBeenCalled();
    expect(await runJob('daily', due, 900, job)).toEqual({ ran: true, result: 'result' });
    expect(called('app_job_claim').at(-1)?.[1]).toEqual({
      p_name: 'daily',
      p_due: '2026-09-24T06:00:00.000Z',
      p_lease_seconds: 900,
    });
    expect(called('app_job_done')).toEqual([['app_job_done', { p_name: 'daily' }]]);
  });

  it('a job that fails stays due; a claim the database refuses runs nothing', async () => {
    database([true]);
    await expect(
      runJob('daily', new Date(), 900, async () => {
        throw new Error('mail server down');
      }),
    ).rejects.toThrow('mail server down');
    expect(called('app_job_done')).toEqual([]);
    rpc.mockResolvedValue({ data: null, error: { message: 'connection refused' } });
    const job = vi.fn();
    expect(await runJob('whatsapp', new Date(), 120, job)).toEqual({ ran: false });
    expect(job).not.toHaveBeenCalled();
  });
});

describe('the WhatsApp queue', () => {
  it('sends in rounds until the queue is empty', async () => {
    processQueue
      .mockResolvedValueOnce({ sent: 50, failed: 0, retried: 0 })
      .mockResolvedValueOnce({ sent: 3, failed: 1, retried: 1 })
      .mockResolvedValueOnce({ sent: 0, failed: 0, retried: 0 });
    expect(await runWhatsAppQueue(60_000)).toEqual({ sent: 53, failed: 1, retried: 1 });
    expect(processQueue).toHaveBeenCalledTimes(3);
    expect(processQueue).toHaveBeenCalledWith(null, 10);
  });

  it('sends the table numbers’ messages in the same rounds', async () => {
    processQueue.mockClear();
    processNoticeQueue.mockClear();
    processNoticeQueue
      .mockResolvedValueOnce({ sent: 4, failed: 0, retried: 1 })
      .mockResolvedValueOnce({ sent: 0, failed: 0, retried: 0 });
    expect(await runWhatsAppQueue(60_000)).toEqual({ sent: 4, failed: 0, retried: 1 });
    expect(processNoticeQueue).toHaveBeenCalledTimes(2);
    expect(processNoticeQueue).toHaveBeenCalledWith(null, 10);
  });
});

describe('the scheduled messages', () => {
  it('run the stages whose time came before the queues, and send their messages in the same rounds', async () => {
    const order: string[] = [];
    runDueStages.mockImplementationOnce(async () => (order.push('stages'), { ran: 2, failed: 1 }));
    processQueue.mockImplementationOnce(
      async () => (order.push('queue'), { sent: 0, failed: 0, retried: 0 }),
    );
    processNotices
      .mockResolvedValueOnce({ sent: 2, failed: 0, retried: 0 })
      .mockResolvedValueOnce({ sent: 0, failed: 0, retried: 0 });
    expect(await runWhatsAppQueue(60_000)).toEqual({
      sent: 2,
      failed: 0,
      retried: 0,
      stages: { ran: 2, failed: 1 },
    });
    expect(order).toEqual(['stages', 'queue']);
    expect(processNotices).toHaveBeenCalledWith(null, 10);
  });

  it('a stage run that throws never stops the queues', async () => {
    runDueStages.mockRejectedValueOnce(new Error('database down'));
    processQueue.mockResolvedValueOnce({ sent: 1, failed: 0, retried: 0 });
    expect(await runWhatsAppQueue(60_000)).toEqual({ sent: 1, failed: 0, retried: 0 });
  });
});

describe('the app’s own clock (tick)', () => {
  // each test moves the clock well past the once-a-minute limit of the one before
  let now = Date.parse('2026-09-24T08:00:00Z');
  const later = () => (now += 10 * 60_000);

  it('what hosts scheduled first, then the WhatsApp queue, the local times and the daily run when due', async () => {
    database([true, true, true]);
    await tick(later());
    expect(processScheduledSends).toHaveBeenCalledTimes(1);
    expect(called('app_job_claim').map(([, a]) => (a as { p_name: string }).p_name)).toEqual([
      'whatsapp',
      'local',
      'daily',
    ]);
    expect(processQueue).toHaveBeenCalled();
    // at each event's own local time: the album's email and the RSVP summaries
    expect(sendAlbumReadyEmails).toHaveBeenCalled();
    expect(sendDigests).toHaveBeenCalled();
    // the daily run keeps the privacy policy's promise about arrivals too
    expect(eventDayHousekeeping).toHaveBeenCalled();
    expect(called('app_job_done')).toHaveLength(3);
  });

  it('the local times are looked at every five minutes', async () => {
    database([false, true, false]);
    const t = later();
    await tick(t);
    expect(
      called('app_job_claim').find(([, a]) => (a as { p_name: string }).p_name === 'local')?.[1],
    ).toEqual({
      p_name: 'local',
      p_due: new Date(t - 5 * 60_000).toISOString(),
      p_lease_seconds: 300,
    });
  });

  it('looks at most once a minute per server', async () => {
    database([false, false, false]);
    const t = later();
    await tick(t);
    await tick(t + 30_000);
    expect(called('app_job_claim')).toHaveLength(3);
    await tick(t + 61_000);
    expect(called('app_job_claim')).toHaveLength(3 + 3);
  });

  it('pg_cron’s call turns the clock even when the app’s own is off; scheduled sends every turn', async () => {
    env.INVITES_JOBS_FALLBACK = false;
    database([false, false, false]);
    expect(await runClock(later())).toEqual({
      scheduled: { ran: 0, done: 0, failed: 0 },
      failureMails: 0,
      failureAlerts: 0,
      whatsapp: false,
      local: false,
      daily: false,
    });
    processScheduledSends.mockResolvedValueOnce({ ran: 1, done: 1, failed: 0 });
    database([false, false, false]);
    expect((await runClock(later())).scheduled).toEqual({ ran: 1, done: 1, failed: 0 });
    expect(processScheduledSends).toHaveBeenCalledTimes(2);
  });

  it('without WhatsApp set up: no queue; switched off: nothing', async () => {
    configured = false;
    database([false, false]);
    await tick(later());
    expect(called('app_job_claim').map(([, a]) => (a as { p_name: string }).p_name)).toEqual([
      'local',
      'daily',
    ]);
    rpc.mockReset();
    env.INVITES_JOBS_FALLBACK = false;
    await tick(later());
    expect(rpc).not.toHaveBeenCalled();
  });

  it('never throws', async () => {
    rpc.mockRejectedValue(new Error('network'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(tick(later())).resolves.toBeUndefined();
    spy.mockRestore();
  });
});
