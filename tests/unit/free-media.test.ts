import { describe, expect, it, vi } from 'vitest';

// The free plan's uploads, two months after the event (features/invitations/server/free-media).
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ serviceDb: vi.fn() }));
vi.mock('@/features/billing/server/account', () => ({ isAdminEmail: () => false }));
vi.mock('@/features/invitations/server/revalidate', () => ({ revalidateInvitationPageById: vi.fn() }));

const { freeMediaHousekeeping } = await import('@/features/invitations/server/free-media');
type Deps = NonNullable<Parameters<typeof freeMediaHousekeeping>[0]>;

function fakes(over: Partial<Deps> = {}) {
  const calls: string[] = [];
  const deps: Deps = {
    due: async () => [
      { invitationId: 'a', ownerEmail: 'host@x.test', path: 'u/a/1.jpg' },
      { invitationId: 'b', ownerEmail: 'host@x.test', path: 'u/b/1.jpg' },
      { invitationId: 'a', ownerEmail: 'host@x.test', path: 'u/a/2.mp4' },
      { invitationId: 'c', ownerEmail: 'owner@x.test', path: 'o/c/1.jpg' },
    ],
    remove: async (paths) => void calls.push(`remove ${paths.join(',')}`),
    forget: async (id, paths) => void calls.push(`forget ${id} ${paths.length}`),
    refresh: async (id) => calls.push(`refresh ${id}`),
    isAdmin: (email) => email === 'owner@x.test',
    ...over,
  };
  return { deps, calls };
}

describe('freeMediaHousekeeping', () => {
  it('each invitation stops showing its files, then they go; an owner of the platform keeps theirs', async () => {
    const { deps, calls } = fakes();
    expect(await freeMediaHousekeeping(deps)).toBe(3);
    expect(calls).toEqual([
      'forget a 2',
      'remove u/a/1.jpg,u/a/2.mp4',
      'refresh a',
      'forget b 1',
      'remove u/b/1.jpg',
      'refresh b',
    ]);
  });

  it('does nothing before the migration is applied', async () => {
    const { deps, calls } = fakes({ due: async () => null });
    expect(await freeMediaHousekeeping(deps)).toBeNull();
    expect(calls).toEqual([]);
  });

  it('one invitation that fails leaves the others be, and its files stay', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { deps, calls } = fakes();
    const forget = deps.forget;
    deps.forget = async (id, paths) => {
      if (id === 'a') throw new Error('db');
      return forget(id, paths);
    };
    expect(await freeMediaHousekeeping(deps)).toBe(1);
    expect(calls).not.toContain('remove u/a/1.jpg,u/a/2.mp4');
    log.mockRestore();
  });
});
