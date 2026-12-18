import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvitationSummary } from '@/features/invitations/server/host-db';

// What the event's home knows (server/event-home.ts) for its path: its own time zone (the screens count
// the days there, council m75-d2), whether the guests' RSVP form has closed (m75-d1: no reminders after
// the deadline) and whether the package has the highlights film (m75-d4: the deployment's gallery is
// not the Business plan's film).

vi.mock('server-only', () => ({}));

const doc = vi.hoisted(() => ({
  value: null as unknown,
}));
const input = vi.hoisted(() => ({ value: null as unknown }));

vi.mock('@/features/planning/server/deps', () => ({
  planningDeps: { rpc: async () => null },
  planTaskStates: async () => [],
}));
vi.mock('@/features/flags/server', async () => {
  const { FEATURES } = await import('@/features/flags/features');
  return { deploymentFeatures: () => new Set(FEATURES), featureInput: async () => input.value };
});
vi.mock('@/features/invitations/server/guests', () => ({ guestsDb: { list: async () => [] } }));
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

const load = async () => (await loadEventHome(OWNER, item(), 'https://example.test', NOW))!;

beforeEach(() => {
  doc.value = invitation(null);
  input.value = plan('business');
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
});
