import { NextResponse } from 'next/server';
import { agentAvailable } from '@/features/agent/server/deps';
import { agentMode } from '@/features/agent-exec/server/access';

export const dynamic = 'force-dynamic';

/**
 * GET /api/version — the running build, so a tab left open can tell a new deployment happened; whether
 * the smart agent is on here (its key is set), which any signed-up host sees anyway; and who the agent
 * chat that acts for the host is on for (INVITES_AGENT_EXEC: off, admins or all) — so a deployment can
 * be checked from outside. Never the key itself.
 */
export function GET() {
  return NextResponse.json(
    { commit: process.env.NEXT_PUBLIC_BUILD_COMMIT ?? null, agent: agentState(), agentChat: chatState() },
    { headers: { 'cache-control': 'no-store' } },
  );
}

/** null when the settings can't be read: the build's commit is answered whatever happens */
function agentState(): boolean | null {
  try {
    return agentAvailable();
  } catch {
    return null;
  }
}

function chatState(): 'off' | 'admins' | 'all' | null {
  try {
    return agentMode();
  } catch {
    return null;
  }
}
