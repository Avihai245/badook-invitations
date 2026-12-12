import { NextResponse } from 'next/server';
import { agentAvailable } from '@/features/agent/server/deps';

export const dynamic = 'force-dynamic';

/**
 * GET /api/version — the running build, so a tab left open can tell a new deployment happened; and
 * whether the smart agent is on here (its key is set), which any signed-up host sees anyway — so a
 * deployment can be checked from outside. Never the key itself.
 */
export function GET() {
  return NextResponse.json(
    { commit: process.env.NEXT_PUBLIC_BUILD_COMMIT ?? null, agent: agentAvailable() },
    { headers: { 'cache-control': 'no-store' } },
  );
}
