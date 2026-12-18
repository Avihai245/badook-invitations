import { actionRoute } from '@/features/agent-exec/server/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST /api/agent-exec/actions/:id — confirm, cancel or undo an agent action (features/agent). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return actionRoute(request, (await params).id);
}
