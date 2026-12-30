import { beforeEach, describe, expect, it, vi } from 'vitest';

// Who gets the agent chat in place of the support assistant (features/agent-exec/server/access).
vi.mock('server-only', () => ({}));
const aiTools = vi.fn<() => Promise<boolean>>();
const env = {
  INVITES_AGENT_EXEC: 'admins',
  ANTHROPIC_API_KEY: 'unit-key',
  INVITES_ADMIN_EMAILS: ['owner@env.test'],
};
vi.mock('@/lib/env', () => ({ serverEnv: () => env }));
vi.mock('@/lib/feature', () => ({ invitationsEnabled: () => true }));
vi.mock('@/features/billing/server/account', () => ({
  isAdminEmail: (e: string | null | undefined) => !!e && env.INVITES_ADMIN_EMAILS.includes(e.toLowerCase()),
  aiToolsAllowed: () => aiTools(),
}));
const whoami = vi.fn();
vi.mock('@/features/admin/server/db', () => ({ adminDb: { whoami } }));

const { agentAccess } = await import('@/features/agent-exec/server/access');

describe('agentAccess', () => {
  beforeEach(() => {
    env.INVITES_AGENT_EXEC = 'admins';
    env.ANTHROPIC_API_KEY = 'unit-key';
    aiTools.mockReset().mockResolvedValue(true);
    whoami.mockReset().mockResolvedValue(null);
  });

  it('lets in an owner from INVITES_ADMIN_EMAILS without asking the database', async () => {
    expect(await agentAccess({ id: 'u1', email: 'Owner@env.test' })).toBe('on');
    expect(whoami).not.toHaveBeenCalled();
  });

  it('lets in the console’s owners and admins, not its other roles or a host', async () => {
    for (const [role, ok] of [
      ['owner', true],
      ['admin', true],
      ['support', false],
      ['finance', false],
      ['viewer', false],
    ] as const) {
      whoami.mockResolvedValueOnce({ role, email: 'staff@console.test' });
      expect(await agentAccess({ id: 'u2', email: 'staff@console.test' })).toBe(ok ? 'on' : 'off');
    }
    expect(await agentAccess({ id: 'u3', email: 'host@example.test' })).toBe('off');
    expect(whoami).toHaveBeenLastCalledWith('u3', ['owner@env.test']);
  });

  it('keeps the old assistant when the staff lookup fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    whoami.mockRejectedValueOnce(new Error('db down'));
    expect(await agentAccess({ id: 'u2', email: 'staff@console.test' })).toBe('off');
    log.mockRestore();
  });

  it('follows the flag: off for everyone, all for every host; never without the key', async () => {
    env.INVITES_AGENT_EXEC = 'off';
    expect(await agentAccess({ id: 'u1', email: 'owner@env.test' })).toBe('off');
    env.INVITES_AGENT_EXEC = 'all';
    expect(await agentAccess({ id: 'u3', email: 'host@example.test' })).toBe('on');
    env.ANTHROPIC_API_KEY = '';
    expect(await agentAccess({ id: 'u1', email: 'owner@env.test' })).toBe('off');
    expect(whoami).not.toHaveBeenCalled();
  });

  it('for every host: a plan without the AI tools is offered the upgrade, the team is let in', async () => {
    env.INVITES_AGENT_EXEC = 'all';
    aiTools.mockResolvedValue(false);
    expect(await agentAccess({ id: 'u3', email: 'host@example.test' })).toBe('plan');
    whoami.mockResolvedValueOnce({ role: 'admin', email: 'staff@console.test' });
    expect(await agentAccess({ id: 'u2', email: 'staff@console.test' })).toBe('on');
    expect(await agentAccess({ id: 'u1', email: 'owner@env.test' })).toBe('on');
    // a plan that can't be read opens nothing and sells nothing
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    aiTools.mockRejectedValueOnce(new Error('db down'));
    expect(await agentAccess({ id: 'u3', email: 'host@example.test' })).toBe('off');
    log.mockRestore();
  });
});
