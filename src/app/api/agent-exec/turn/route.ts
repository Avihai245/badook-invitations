import { turnRoute } from '@/features/agent-exec/server/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/** POST /api/agent-exec/turn — the agent chat's turn (features/agent). */
export const POST = (request: Request) => turnRoute(request);
