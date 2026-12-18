import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvitationSummary } from '@/features/invitations/server/host-db';

// What the event's home knows (server/event-home.ts) for its path: its own time zone (the screens count
// the days there, council m75-d2), whether the guests' RSVP form has closed (m75-d1: no reminders after
// the deadline) and whether the package has the highlights film (m75-d4: the deployment's gallery is
// not the Business plan's film) — after the event, only when the event's gallery has photos (r75-n0).

vi.mock('server-only', () => ({}));

const doc = vi.hoisted(() => ({
  value: null as unknown,
}));
const input = vi.hoisted(() => ({ value: null as unknown }));
/** what the gallery's owner read answers (null: not the host's invitation) */
const gallery = vi.hoisted(() => ({ value: null as unknown, reads: 0 }));

vi.mock('@/features/planning/server/deps', () => ({
  planningDeps: { rpc: async () => null },
  planTaskStates: async () => [],
}));
vi.mock('@/features/flags/server', async () => {
  const { FEATURES } = await import('@/features/flags/features');
  return { deploymentFeatures: () => new Set(FEATURES), featureInput: async () => input.value };
});
vi.mock('@/features/invitations/server/guests', () => ({ guestsDb: { list: async () => [] } }));
vi.mock('@/features/live-gallery/server/db', () => ({
  galleryDb: {
    ownerGet: async () => {
      gallery.reads++;
      return gallery.value;
    },
  },
}));
vi.mock('@/features/invitations/server/host-db', () => ({
  hostDb: { get: async () => doc.value, responses: async () => ({ responses: [] }) },
}));

const { loadEventHome } = await import('@/features/invitations/server/event-home');
const { FEATURES, NO_OVERRIDES } = await import('@/features/flags/features');

const ID = '11111111-1111-4111-8111-111111111111';
const OWNER = '22222222-2222-4222-8222-222222222222';
// 2026-12-18, noon in Jerusalem
const NOW = Date.UTC(2026, 11, 18, 10);

const item = (over: Partial<InvitationSummary> = {}) =>
  ({
    id: ID,
    slug: 'dana-and-noam',
    status: 'published',
    eventType: 'wedding',
    date: '2026-12-28',
    unpublishedChanges: false,
    responses: 1,
    attending: 1,
    guests: 2,
    sent: 2,
    ...over,
  }) as InvitationSummary;

const invitation = (deadline: string | null, timezone = 'Asia/Jerusalem') => {
  const d = { timezone, event: { startTime: '19:00', rsvpDeadline: deadline } };
  return { draft: d, published: d };
};

const plan = (plan: 'free' | 'pro' | 'business') => ({
  ownerId: OWNER,
  plan,
  admin: false,
  overrides: NO_OVERRIDES,
  available: new Set(FEATURES),
  tools: null,
});

const load = async (date = '2026-12-28') =>
  (await loadEventHome(OWNER, item({ date }), 'https://example.test', NOW))!;

beforeEach(() => {
  doc.value = invitation(null);
  input.value = plan('business');
  gallery.value = null;
  gallery.reads = 0;
});

describe('the event home’s facts', () => {
  it('its own time zone, the days to it counted there', async () => {
    doc.value = invitation(null, 'Pacific/Kiritimati');
    const home = await load();
    expect(home.timeZone).toBe('Pacific/Kiritimati');
    // 2026-12-18 10:00 UTC is already the 19th in Kiritimati
    expect(home.daysLeft).toBe(9);
  });

  it('the RSVP form closes after the deadline’s day, as the guests’ form does', async () => {
    doc.value = invitation('2026-12-18');
    expect((await load()).facts.rsvpClosed).toBe(false);
    doc.value = invitation('2026-12-17');
    expect((await load()).facts.rsvpClosed).toBe(true);
    doc.value = invitation(null);
    expect((await load()).facts.rsvpClosed).toBe(false);
  });

  it('the film only on a package that has it', async () => {
    expect((await load()).facts.film).toBe(true);
    input.value = plan('pro');
    expect((await load()).facts.film).toBe(false);
    input.value = plan('free');
    expect((await load()).facts.film).toBe(false);
  });

  it('after the event, the film waits only when the event’s gallery has photos (r75-n0)', async () => {
    const owned = (counts: { published: number; pending: number } | null) => ({
      slug: 'dana-and-noam',
      status: 'published',
      timezone: 'Asia/Jerusalem',
      gallery: counts ? { invitationId: ID, enabled: true } : null,
      counts,
    });
    // two days ago: the gallery was never turned on
    gallery.value = owned(null);
    expect((await load('2026-12-16')).facts.film).toBe(false);
    // turned on, nobody uploaded
    gallery.value = owned({ published: 0, pending: 0 });
    expect((await load('2026-12-16')).facts.film).toBe(false);
    // photos: in the gallery, or waiting for the hosts' approval
    gallery.value = owned({ published: 12, pending: 0 });
    expect((await load('2026-12-16')).facts.film).toBe(true);
    gallery.value = owned({ published: 0, pending: 3 });
    expect((await load('2026-12-16')).facts.film).toBe(true);
    // a package without the film is not asked about the gallery at all
    input.value = plan('pro');
    gallery.reads = 0;
    expect((await load('2026-12-16')).facts.film).toBe(false);
    expect(gallery.reads).toBe(0);
  });
});
