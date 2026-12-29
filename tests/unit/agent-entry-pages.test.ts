import { beforeEach, describe, expect, it, vi } from 'vitest';

// The smart agent's pages: the agent's studio (docs/chat-agent/ANALYSIS-3.md) — the chat, beside the
// event's invitation when there is an event — or, where it isn't on, the ordinary screens. The older
// assistant itself is never rendered.

vi.mock('server-only', () => ({}));
const on = vi.fn<() => Promise<'on' | 'plan' | 'off'>>();
vi.mock('@/features/agent-exec/server/access', () => ({ agentHere: () => on() }));
const get = vi.fn();
vi.mock('@/features/invitations/server/host-db', () => ({ hostDb: { get: (...a: unknown[]) => get(...a) } }));
vi.mock('@/lib/supabase/session', () => ({
  requireUser: async () => ({ id: 'user-1' }),
  getSessionUser: async () => ({ id: 'user-1' }),
}));
vi.mock('@/lib/i18n/server', () => ({
  getUi: async () => ({
    locale: 'he',
    t: { agent: { metaTitle: 'x', metaTitleEvent: 'x {name}' }, eventTypes: { wedding: 'חתונה' } },
  }),
}));
vi.mock('@/features/flags/server', () => ({
  featureInput: async () => null,
  deploymentFeatures: () => new Set(['cinematic']),
}));
vi.mock('@/features/agent-exec/client/AgentChat.client', () => ({ AgentChat: () => null }));
vi.mock('@/features/agent-exec/client/StudioCanvas.client', () => ({ StudioCanvas: () => null }));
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

  it('/app/agent is the studio before there is an event, or the gallery where it isn’t on', async () => {
    const { default: Page } = await import('@/app/(site)/app/(editor)/agent/page');
    on.mockResolvedValue('on');
    expect(await where(Page())).toBe('rendered');
    on.mockResolvedValue('off');
    expect(await where(Page())).toBe('/app/invitations/new');
    // not in the host's plan: the upgrade pitch, never the chat
    on.mockResolvedValue('plan');
    expect(await Page()).toMatchObject({ props: { tool: 'agent', back: '/app/invitations' } });
  });

  it('an event’s agent page is its studio; archived or off: the event’s home', async () => {
    const { default: Page } = await import('@/app/(site)/app/(editor)/invitations/[id]/agent/page');
    const params = Promise.resolve({ id: 'ev-1' });
    const draft = {
      locales: ['he'],
      defaultLocale: 'he',
      hosts: { primary: { he: 'דנה' }, secondary: null },
      event: { date: '2027-06-17' },
    };
    get.mockResolvedValue({ id: 'ev-1', status: 'draft', templateId: 't', eventType: 'wedding', draft });
    on.mockResolvedValue('on');
    expect(await where(Page({ params }))).toBe('rendered');
    on.mockResolvedValue('off');
    expect(await where(Page({ params }))).toBe('/app/invitations/ev-1');
    on.mockResolvedValue('plan');
    expect(await Page({ params })).toMatchObject({
      props: { tool: 'agent', back: '/app/invitations/ev-1', event: { name: 'דנה', date: '2027-06-17' } },
    });
    get.mockResolvedValue({ id: 'ev-1', status: 'archived', draft });
    on.mockResolvedValue('on');
    expect(await where(Page({ params }))).toBe('/app/invitations/ev-1');
    get.mockResolvedValue(null);
    expect(await where(Page({ params }))).toBe('404');
  });
});
