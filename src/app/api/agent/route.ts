import { agentDeps } from '@/features/agent/server/deps';
import { agentTurn } from '@/features/agent/server/turn';
import { hostRoute } from '@/features/invitations/server/host-route';

/**
 * POST /api/agent — one turn of the smart agent's chat (features/agent). It reads the event and asks
 * the model; it never writes. JSON only (hostRoute: a cross-site form cannot post here).
 */
export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  const startedAt = Date.now();
  return hostRoute(request, (_userId, body, _deps, user) => {
    const ui = (body as { ui?: unknown } | null)?.ui === 'en' ? 'en' : 'he';
    return agentTurn(user, body, agentDeps(ui), startedAt);
  });
}
