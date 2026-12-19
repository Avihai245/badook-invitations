import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { agentAvailable } from '@/features/agent/server/deps';
import { agentAllowed } from '@/features/agent-exec/server/access';
import { AgentScreen } from '@/features/agent/ui/AgentScreen';
import { POSTER_FONT_CSS } from '@/features/invitations/app/poster-fonts';
import { getUi } from '@/lib/i18n/server';
import { getActingAs, requireUser } from '@/lib/supabase/session';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getUi();
  return { title: t.agent.metaTitle };
}

/**
 * /app/agent — the smart agent before there is an event: a few words about the celebration, a design
 * to choose, and the event is created; the chat goes on at /app/invitations/:id/agent.
 */
export default async function AgentStartPage() {
  const user = await requireUser('/app/agent');
  // the agent chat that acts for the host is on for them: it creates the event in the chat, on any screen
  // (docs/chat-agent/ANALYSIS-2.md); this page sends them to their events with it open
  const acting = await getActingAs();
  if (await agentAllowed(acting?.staff ?? user)) redirect('/app/invitations?chat=open');
  // no model on this deployment (or the agent is switched off): the gallery starts an event as always
  if (!agentAvailable()) redirect('/app/invitations/new');
  return (
    <>
      {/* the designs offered in the chat are drawn with the hosts' own names */}
      <style dangerouslySetInnerHTML={{ __html: POSTER_FONT_CSS }} />
      <AgentScreen userId={user.id} persist={!acting} event={null} />
    </>
  );
}
