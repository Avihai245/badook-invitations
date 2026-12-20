import { redirect } from 'next/navigation';
import { AGENT_START_HREF } from '@/features/agent-exec/client/events';
import { agentOnHere } from '@/features/agent-exec/server/access';
import { requireUser } from '@/lib/supabase/session';

/**
 * /app/agent — "the smart agent" before there is an event (older links; the list's button and the start
 * wizard open the chat in place): the agent chat, which creates the event in the chat, open over the host's events
 * (docs/chat-agent/ANALYSIS-2.md). Where it isn't on for the host, the gallery starts an event as
 * always. The older assistant that only guided is not offered any more (the owner's call, 2026-12-19).
 */
export default async function AgentStartPage() {
  await requireUser('/app/agent');
  redirect((await agentOnHere()) ? AGENT_START_HREF : '/app/invitations/new');
}
