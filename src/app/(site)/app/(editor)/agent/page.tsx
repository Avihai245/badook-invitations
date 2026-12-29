import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AgentChat } from '@/features/agent-exec/client/AgentChat.client';
import { agentHere } from '@/features/agent-exec/server/access';
import { POSTER_FONT_CSS } from '@/features/invitations/app/poster-fonts';
import { AiUpsellPage } from '@/features/billing/AiUpsell.client';
import { getUi } from '@/lib/i18n/server';
import { requireUser } from '@/lib/supabase/session';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getUi();
  return { title: t.agent.metaTitle };
}

/**
 * /app/agent — the agent's studio before there is an event (docs/chat-agent/ANALYSIS-3.md): the chat
 * creates the event (the designs to pick from as posters), then goes on in that event's own studio, its
 * invitation beside the chat. Where the agent isn't on for the host, the gallery starts an event as always; where
 * their plan doesn't include it, the page says what it does and how to upgrade.
 */
export default async function AgentStartPage() {
  await requireUser('/app/agent');
  const access = await agentHere();
  if (access === 'off') redirect('/app/invitations/new');
  if (access === 'plan') return <AiUpsellPage tool="agent" back="/app/invitations" />;
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: POSTER_FONT_CSS }} />
      <AgentChat mode="page" invitationId={null} />
    </>
  );
}
