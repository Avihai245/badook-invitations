import { notFound, redirect } from 'next/navigation';
import { agentOnHere } from '@/features/agent-exec/server/access';
import { hostDb } from '@/features/invitations/server/host-db';
import { requireUser } from '@/lib/supabase/session';

type Params = Promise<{ id: string }>;

/**
 * /app/invitations/[id]/agent — "the smart agent" on an event (the event's menu, older links): the
 * agent chat that does the work, open beside the editor's live preview (docs/chat-agent/ANALYSIS-2.md).
 * Where it isn't on for the host, or the event is in the archive: the event's own screens. The older
 * assistant that only guided is not offered any more (the owner's call, 2026-12-19).
 */
export default async function EventAgentPage({ params }: { params: Params }) {
  const { id } = await params;
  const user = await requireUser(`/app/invitations/${id}/agent`);
  const inv = await hostDb.get(id, user.id);
  if (!inv) notFound();
  if (inv.status !== 'archived' && (await agentOnHere())) redirect(`/app/invitations/${id}/edit?chat=open`);
  redirect(`/app/invitations/${id}`);
}
