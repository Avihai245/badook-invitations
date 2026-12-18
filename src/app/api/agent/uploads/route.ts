import { uploadRoute } from '@/features/agent/server/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST /api/agent/uploads — a guest list file attached to the agent chat (features/agent). */
export const POST = (request: Request) => uploadRoute(request);
