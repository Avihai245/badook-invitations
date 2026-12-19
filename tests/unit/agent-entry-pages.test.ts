import { beforeEach, describe, expect, it, vi } from 'vitest';

// The older assistant's pages: only ways into the agent chat now (or, where it isn't on, the ordinary
// screens). The older assistant itself is never rendered.

vi.mock('server-only', () => ({}));
const on = vi.fn<() => Promise<boolean>>();
vi.mock('@/features/agent-exec/server/access', () => ({ agentOnHere: () => on() }));
const get = vi.fn();
vi.mock('@/features/invitations/server/host-db', () => ({ hostDb: { get: (...a: unknown[]) => get(...a) } }));
vi.mock('@/lib/supabase/session', () => ({ requireUser: async () => ({ id: 'user-1' }) }));
class Redirect extends Error {}
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirect(to);
  },
  notFound: () => {
    throw new Redirect('404');
  },
}));

const where = async (page: Promise<unknown>) => {
  try {
    await page;
  } catch (e) {
    if (e instanceof Redirect) return e.message;
    throw e;
  }
  return 'rendered';
};

describe('the smart agent pages', () => {
  beforeEach(() => {
    on.mockReset();
    get.mockReset();
  });

  it('/app/agent opens the host’s events with the chat, or the gallery where it isn’t on', async () => {
    const { default: Page } = await import('@/app/(site)/app/(editor)/agent/page');
    on.mockResolvedValue(true);
    expect(await where(Page())).toBe('/app/invitations?chat=open');
    on.mockResolvedValue(false);
    expect(await where(Page())).toBe('/app/invitations/new');
  });

  it('an event’s agent page opens the editor with the chat; archived or off: the event’s home', async () => {
    const { default: Page } = await import('@/app/(site)/app/(editor)/invitations/[id]/agent/page');
    const params = Promise.resolve({ id: 'ev-1' });
    get.mockResolvedValue({ id: 'ev-1', status: 'draft' });
    on.mockResolvedValue(true);
    expect(await where(Page({ params }))).toBe('/app/invitations/ev-1/edit?chat=open');
    on.mockResolvedValue(false);
    expect(await where(Page({ params }))).toBe('/app/invitations/ev-1');
    get.mockResolvedValue({ id: 'ev-1', status: 'archived' });
    on.mockResolvedValue(true);
    expect(await where(Page({ params }))).toBe('/app/invitations/ev-1');
    get.mockResolvedValue(null);
    expect(await where(Page({ params }))).toBe('404');
  });
});
