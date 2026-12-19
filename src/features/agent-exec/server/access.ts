import 'server-only';
import { adminDb } from '@/features/admin/server/db';
import { isAdminEmail } from '@/features/billing/server/account';
import { serverEnv } from '@/lib/env';
import { invitationsEnabled } from '@/lib/feature';
import { agentModelConfigured } from './model';

/**
 * Who may use the agent chat (INVITES_AGENT_EXEC): '' / 'off' — nobody (the migration isn't applied yet);
 * 'admins' — the platform's admins: INVITES_ADMIN_EMAILS, and the console's owners and admins (a
 * platform owner added in the console isn't in that list, and was left with the old assistant);
 * 'all' — every host. It also needs a model key: Anthropic's, or else OpenAI's (model.ts). A staff member acting as a host counts as
 * themself for this check.
 */
export function agentMode(): 'off' | 'admins' | 'all' {
  const mode = serverEnv().INVITES_AGENT_EXEC;
  return mode === 'admins' || mode === 'all' ? mode : 'off';
}

export async function agentAllowed(user: { id: string; email?: string | null }): Promise<boolean> {
  if (!invitationsEnabled() || !agentModelConfigured()) return false;
  const mode = agentMode();
  if (mode === 'all') return true;
  if (mode !== 'admins') return false;
  if (isAdminEmail(user.email)) return true;
  // the console's staff list: a lookup that fails leaves the old assistant in place
  const who = await adminDb
    .whoami(user.id, serverEnv().INVITES_ADMIN_EMAILS)
    .catch((err: unknown) => (console.error('[agent-exec] staff lookup', err), null));
  return who?.role === 'owner' || who?.role === 'admin';
}
