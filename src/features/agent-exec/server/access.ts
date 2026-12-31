import 'server-only';
import { adminDb } from '@/features/admin/server/db';
import { chatAllowed, isAdminEmail } from '@/features/billing/server/account';
import { serverEnv } from '@/lib/env';
import { cache } from 'react';
import { invitationsEnabled } from '@/lib/feature';
import { getActingAs, getRealUser } from '@/lib/supabase/session';
import { agentModelConfigured } from './model';

/**
 * Who may use the agent chat (INVITES_AGENT_EXEC): '' / 'off' — nobody (the migration isn't applied yet);
 * 'admins' — the platform's admins: INVITES_ADMIN_EMAILS, and the console's owners and admins (a
 * platform owner added in the console isn't in that list, and was left with the old assistant);
 * 'all' — every host whose plan includes the AI tools (billing/plans aiTools), or with a package for an event. It also needs a model key: Anthropic's, or else OpenAI's (model.ts). A staff member acting as a host counts as
 * themself for this check.
 */
export function agentMode(): 'off' | 'admins' | 'all' {
  const mode = serverEnv().INVITES_AGENT_EXEC;
  return mode === 'admins' || mode === 'all' ? mode : 'off';
}

/** 'on': the chat; 'plan': it is offered, and the user's plan doesn't include it; 'off': not offered. */
export type AgentAccess = 'on' | 'plan' | 'off';

export async function agentAccess(user: { id: string; email?: string | null }): Promise<AgentAccess> {
  if (!invitationsEnabled() || !agentModelConfigured()) return 'off';
  const mode = agentMode();
  if (mode === 'off') return 'off';
  if (isAdminEmail(user.email)) return 'on';
  if (mode === 'all') {
    // the free plan doesn't include it; a plan that can't be read opens nothing (and sells nothing)
    const included = await chatAllowed({ id: user.id, email: user.email ?? undefined }).catch(
      (err: unknown) => (console.error('[agent-exec] plan lookup', err), null),
    );
    if (included) return 'on';
    if (await isStaff(user.id)) return 'on';
    return included === null ? 'off' : 'plan';
  }
  return (await isStaff(user.id)) ? 'on' : 'off';
}

/** The console's owners and admins: a lookup that fails counts as not one of them. */
async function isStaff(userId: string): Promise<boolean> {
  const who = await adminDb
    .whoami(userId, serverEnv().INVITES_ADMIN_EMAILS)
    .catch((err: unknown) => (console.error('[agent-exec] staff lookup', err), null));
  return who?.role === 'owner' || who?.role === 'admin';
}

/**
 * The agent chat for whoever is signed in on this request (a staff member acting as a host: for
 * themself), once per request. The entries to "the smart agent" (the event's menu, the list's button,
 * the start wizard, the event home's question box) show unless it is 'off'; with 'plan' they lead to
 * the upgrade pitch, and the chat bubble stays the support assistant.
 */
export const agentHere = cache(async (): Promise<AgentAccess> => {
  const acting = await getActingAs();
  const user = acting?.staff ?? (await getRealUser());
  return user ? agentAccess(user) : 'off';
});
