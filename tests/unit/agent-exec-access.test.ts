import { beforeEach, describe, expect, it, vi } from 'vitest';

// Who gets the agent chat in place of the support assistant (features/agent-exec/server/access).
vi.mock('server-only', () => ({}));
const env = {
  INVITES_AGENT_EXEC: 'admins',
  ANTHROPIC_API_KEY: 'unit-key',
  INVITES_ADMIN_EMAILS: ['owner@env.test'],
};
vi.mock('@/lib/env', () => ({ serverEnv: () => env }));
vi.mock('@/lib/feature', () => ({ invitationsEnabled: () => true }));
vi.mock('@/features/billing/server/account', () => ({
  isAdminEmail: (e: string | null | undefined) => !!e && env.INVITES_ADMIN_EMAILS.includes(e.toLowerCase()),
}));
const whoami = vi.fn();
vi.mock('@/features/admin/server/db', () => ({ adminDb: { whoami } }));

const { agentAllowed } = await import('@/features/agent-exec/server/access');

describe('agentAllowed', () => {
  beforeEach(() => {
    env.INVITES_AGENT_EXEC = 'admins';
    env.ANTHROPIC_API_KEY = 'unit-key';
    whoami.mockReset().mockResolvedValue(null);
  });

  it('lets in an owner from INVITES_ADMIN_EMAILS without asking the database', async () => {
    expect(await agentAllowed({ id: 'u1', email: 'Owner@env.test' })).toBe(true);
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
      expect(await agentAllowed({ id: 'u2', email: 'staff@console.test' })).toBe(ok);
    }
    expect(await agentAllowed({ id: 'u3', email: 'host@example.test' })).toBe(false);
    expect(whoami).toHaveBeenLastCalledWith('u3', ['owner@env.test']);
  });

  it('keeps the old assistant when the staff lookup fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    whoami.mockRejectedValueOnce(new Error('db down'));
    expect(await agentAllowed({ id: 'u2', email: 'staff@console.test' })).toBe(false);
    log.mockRestore();
  });

  it('follows the flag: off for everyone, all for every host; never without the key', async () => {
    env.INVITES_AGENT_EXEC = 'off';
    expect(await agentAllowed({ id: 'u1', email: 'owner@env.test' })).toBe(false);
    env.INVITES_AGENT_EXEC = 'all';
    expect(await agentAllowed({ id: 'u3', email: 'host@example.test' })).toBe(true);
    env.ANTHROPIC_API_KEY = '';
    expect(await agentAllowed({ id: 'u1', email: 'owner@env.test' })).toBe(false);
    expect(whoami).not.toHaveBeenCalled();
  });
});
