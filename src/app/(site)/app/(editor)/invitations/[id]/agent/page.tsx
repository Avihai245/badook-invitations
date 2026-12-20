import { notFound, redirect } from 'next/navigation';
import { eventAgentHref } from '@/features/agent-exec/client/events';
import { agentOnHere } from '@/features/agent-exec/server/access';
import { hostDb } from '@/features/invitations/server/host-db';
import { requireUser } from '@/lib/supabase/session';

type Params = Promise<{ id: string }>;

/**
 * /app/invitations/[id]/agent — "the smart agent" on an event (older links; the event's menu opens the
 * chat in place): the event's home with the agent chat open over it (docs/chat-agent/ANALYSIS-2.md).
 * Where it isn't on for the host, or the event is in the archive: the event's own screens. The older
 * assistant that only guided is not offered any more (the owner's call, 2026-12-19).
 */
export default async function EventAgentPage({ params }: { params: Params }) {
  const { id } = await params;
  const user = await requireUser(`/app/invitations/${id}/agent`);
  const inv = await hostDb.get(id, user.id);
  if (!inv) notFound();
  if (inv.status !== 'archived' && (await agentOnHere())) redirect(eventAgentHref(id));
  redirect(`/app/invitations/${id}`);
}
