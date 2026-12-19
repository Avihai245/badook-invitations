import { NextResponse } from 'next/server';
import { agentAvailable } from '@/features/agent/server/deps';
import { agentMode } from '@/features/agent-exec/server/access';

export const dynamic = 'force-dynamic';

/**
 * GET /api/version — the running build, so a tab left open can tell a new deployment happened; whether
 * the smart agent is on here (its key is set), which any signed-up host sees anyway; and whether the agent
 * chat that acts for the host is on here at all (INVITES_AGENT_EXEC not off) — so a deployment can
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

/** whether the agent chat is on at all — not for whom (who it is on for stays inside) */
function chatState(): boolean | null {
  try {
    return agentMode() !== 'off';
  } catch {
    return null;
  }
}
