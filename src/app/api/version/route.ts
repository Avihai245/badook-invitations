import { NextResponse } from 'next/server';
import { agentAvailable } from '@/features/agent/server/deps';
import { agentMode } from '@/features/agent-exec/server/access';
import { agentModelConfigured } from '@/features/agent-exec/server/model';

export const dynamic = 'force-dynamic';

/**
 * GET /api/version — the running build, so a tab left open can tell a new deployment happened; whether
 * the smart agent is on here (its key is set), which any signed-up host sees anyway; and whether the agent
 * chat that acts for the host is on here at all (INVITES_AGENT_EXEC not off, and a model key) — so a deployment can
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

/** whether the agent chat is on at all (its mode and a model key) — not for whom (that stays inside) */
function chatState(): boolean | null {
  try {
    return agentMode() !== 'off' && agentModelConfigured();
  } catch {
    return null;
  }
}
