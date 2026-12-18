import { beforeEach, describe, expect, it, vi } from 'vitest';

// Meta's webhook (app/api/whatsapp/webhook/route.ts) tells the console's open pages when its numbers
// change: a notice with statuses, and a guest's "STOP" / "הסר" that put a phone on the do-not-send list
// (the messages page's "asked to stop") — even in a notice with no statuses at all.

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ after: vi.fn() }));
const nudgeAfter = vi.fn();
vi.mock('@/features/admin/server/nudge', () => ({ nudgeAfter: (k: string) => nudgeAfter(k) }));
vi.mock('@/features/jobs/jobs', () => ({ tick: vi.fn() }));
vi.mock('@/lib/env', () => ({ serverEnv: () => ({ INVITES_WHATSAPP_APP_SECRET: 'secret' }) }));
vi.mock('@/lib/secrets', () => ({ sameSecret: () => true }));
type Payload = {
  statuses?: { id: string; status: string; error: null }[];
  inbound?: { from: string; text: string }[];
};
vi.mock('@/features/whatsapp/cloud-api', () => ({
  validSignature: () => true,
  statusesOf: (p: Payload) => p.statuses ?? [],
  inboundOf: (p: Payload) => p.inbound ?? [],
}));
const optOut = vi.fn(async (_phone: string, _source: string) => true);
vi.mock('@/features/whatsapp/sender', () => ({
  whatsappDb: { status: async () => true, optOut: (phone: string, source: string) => optOut(phone, source) },
}));
vi.mock('@/features/event-day/server/db', () => ({ eventDayDb: { noticeStatus: async () => false } }));
vi.mock('@/features/live-gallery/server/notices-db', () => ({
  galleryNoticesDb: { status: async () => false },
}));
vi.mock('@/features/album/server/notices-db', () => ({ albumNoticesDb: { status: async () => false } }));
vi.mock('@/features/whatsapp/notices', () => ({ noticesDb: { status: async () => false } }));

const { POST } = await import('@/app/api/whatsapp/webhook/route');

const post = (payload: Payload) =>
  POST(
    new Request('http://localhost/api/whatsapp/webhook', {
      method: 'POST',
      headers: { 'x-hub-signature-256': 'sha256=signed', 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  );

beforeEach(() => {
  nudgeAfter.mockClear();
  optOut.mockClear();
});

describe('the console told by the webhook', () => {
  it('a guest’s “הסר” alone, with no statuses: the phone is on the list and the console hears of it', async () => {
    expect((await post({ inbound: [{ from: '+972501234567', text: 'הסר' }] })).status).toBe(200);
    expect(optOut).toHaveBeenCalledWith('+972501234567', 'reply');
    expect(nudgeAfter).toHaveBeenCalledWith('message');
  });

  it('a phone already on the list, or a guest just talking: nothing changed, no hint', async () => {
    optOut.mockResolvedValueOnce(false);
    await post({ inbound: [{ from: '+972501234567', text: 'stop' }] });
    await post({ inbound: [{ from: '+972501234567', text: 'thank you so much, see you there!' }] });
    expect(nudgeAfter).not.toHaveBeenCalled();
  });

  it('statuses: one hint per notice', async () => {
    await post({
      statuses: [
        { id: 'w1', status: 'read', error: null },
        { id: 'w2', status: 'delivered', error: null },
      ],
    });
    expect(nudgeAfter).toHaveBeenCalledTimes(1);
  });
});
