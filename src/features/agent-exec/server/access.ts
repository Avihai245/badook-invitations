import 'server-only';
import { isAdminEmail } from '@/features/billing/server/account';
import { serverEnv } from '@/lib/env';
import { invitationsEnabled } from '@/lib/feature';

/**
 * Who may use the agent chat (INVITES_AGENT_EXEC): '' / 'off' — nobody (the migration isn't applied yet);
 * 'admins' — the platform's admins (INVITES_ADMIN_EMAILS); 'all' — every host. It also needs the
 * Anthropic key. A staff member acting as a host counts as themself for this check.
 */
export function agentMode(): 'off' | 'admins' | 'all' {
  const mode = serverEnv().INVITES_AGENT_EXEC;
  return mode === 'admins' || mode === 'all' ? mode : 'off';
}

export function agentAllowed(email: string | null | undefined): boolean {
  if (!invitationsEnabled() || !serverEnv().ANTHROPIC_API_KEY) return false;
  const mode = agentMode();
  return mode === 'all' || (mode === 'admins' && isAdminEmail(email));
}
