import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FEATURES, type FeatureInput } from '@/features/flags/features';

// Who may buy a message pack (features/billing/server/packs.ts): never someone who couldn't send it.

vi.mock('server-only', () => ({}));
const env = { INVITES_FREE_RSVP: false };
vi.mock('@/lib/env', () => ({ serverEnv: () => env }));
const list = vi.fn(async (_: string): Promise<{ id: string; status: string }[]> => []);
vi.mock('@/features/invitations/server/host-db', () => ({ hostDb: { list } }));
const inputs = new Map<string, Partial<FeatureInput>>();
vi.mock('@/features/flags/server', () => ({
  featuresFor: vi.fn(),
  featureInput: vi.fn(async (id: string) => ({
    plan: 'free',
    admin: false,
    overrides: { off: [], grant: [], on: [] },
    gift: false,
    available: new Set(FEATURES),
    ...inputs.get(id),
  })),
}));
const { packsUsable } = await import('@/features/billing/server/packs');

const account = (effective: 'free' | 'pro' | 'business', admin = false) => ({
  userId: 'u1',
  effective,
  admin,
});

describe('buying a message pack', () => {
  beforeEach(() => {
    inputs.clear();
    list.mockReset().mockResolvedValue([]);
  });

  it('Pro, Business and an admin always may', async () => {
    expect(await packsUsable(account('pro'))).toBe(true);
    expect(await packsUsable(account('business'))).toBe(true);
    expect(await packsUsable(account('free', true))).toBe(true);
    expect(list).not.toHaveBeenCalled();
  });

  it('Free may not: without an event, or with a plain one', async () => {
    expect(await packsUsable(account('free'))).toBe(false);
    list.mockResolvedValue([{ id: 'a', status: 'published' }]);
    expect(await packsUsable(account('free'))).toBe(false);
  });

  it('Free may, with any event or none, where the free plan has the replies (INVITES_FREE_RSVP)', async () => {
    env.INVITES_FREE_RSVP = true;
    expect(await packsUsable(account('free'))).toBe(true);
    env.INVITES_FREE_RSVP = false;
    expect(await packsUsable(account('free'))).toBe(false);
  });

  it('Free with an event that takes replies may: a venue’s gift, or replies from before', async () => {
    list.mockResolvedValue([
      { id: 'a', status: 'draft' },
      { id: 'b', status: 'published' },
    ]);
    inputs.set('b', { gift: true });
    expect(await packsUsable(account('free'))).toBe(true);
    inputs.set('b', { overrides: { off: [], grant: ['rsvp'], on: [] } } as Partial<FeatureInput>);
    expect(await packsUsable(account('free'))).toBe(true);
    // an archived one doesn't count
    list.mockResolvedValue([{ id: 'b', status: 'archived' }]);
    expect(await packsUsable(account('free'))).toBe(false);
  });

  it('events that can’t be read turn nobody away', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    list.mockRejectedValue(new Error('down'));
    expect(await packsUsable(account('free'))).toBe(true);
    error.mockRestore();
  });
});
