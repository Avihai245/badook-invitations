// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const m = vi.hoisted(() => ({ loadAccount: vi.fn(), ownerInvitations: vi.fn() }));
vi.mock('@/features/billing/server/account', () => ({ loadAccount: m.loadAccount }));
vi.mock('@/features/invitations/app/workspace/data', () => ({ ownerInvitations: m.ownerInvitations }));

import { isStarting, withoutLocked } from '@/features/billing/server/starting';
import { FEATURES, NO_OVERRIDES, whyOff, type FeatureInput } from '@/features/flags/features';

const user = { id: 'u1', email: 'host@example.com' };
beforeEach(() => {
  m.loadAccount.mockResolvedValue({ admin: false, effective: 'free' });
  m.ownerInvitations.mockResolvedValue([{ publishedAt: null }]);
});

describe('a host with nothing published yet', () => {
  it('is on the free plan, no admin, and never published (an archived one counts)', async () => {
    expect(await isStarting(user)).toBe(true);
    m.ownerInvitations.mockResolvedValue([]);
    expect(await isStarting(user)).toBe(true);
    m.ownerInvitations.mockResolvedValue([{ publishedAt: null }, { publishedAt: '2026-12-01T00:00:00Z' }]);
    expect(await isStarting(user)).toBe(false);
    m.ownerInvitations.mockResolvedValue([]);
    m.loadAccount.mockResolvedValue({ admin: false, effective: 'pro' });
    expect(await isStarting(user)).toBe(false);
    m.loadAccount.mockResolvedValue({ admin: true, effective: 'free' });
    expect(await isStarting(user)).toBe(false);
  });

  it('sees the screens as usual when it can’t be told', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    m.loadAccount.mockRejectedValue(new Error('down'));
    expect(await isStarting(user)).toBe(false);
    error.mockRestore();
  });

  it('what only a higher plan opens isn’t offered; what the plan has stays, and the replies stay known', () => {
    const input: FeatureInput = {
      plan: 'free',
      admin: false,
      overrides: NO_OVERRIDES,
      available: new Set(FEATURES),
    };
    const seen = withoutLocked(input);
    for (const f of FEATURES) {
      const why = whyOff(f, input);
      expect([f, whyOff(f, seen)]).toEqual([f, why === 'plan' && f !== 'rsvp' ? 'unavailable' : why]);
    }
  });
});
