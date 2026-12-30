import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AgentChat } from '@/features/agent-exec/client/AgentChat.client';
import { StudioCanvas } from '@/features/agent-exec/client/StudioCanvas.client';
import { agentHere } from '@/features/agent-exec/server/access';
import { AiUpsellPage } from '@/features/billing/AiUpsell.client';
import { effectiveFeatures } from '@/features/flags/features';
import { deploymentFeatures, featureInput } from '@/features/flags/server';
import { POSTER_FONT_CSS } from '@/features/invitations/app/poster-fonts';
import { hostsLine } from '@/features/invitations/lib/text';
import { hostDb } from '@/features/invitations/server/host-db';
import { getUi } from '@/lib/i18n/server';
import { getSessionUser, requireUser } from '@/lib/supabase/session';

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const [{ id }, { t, locale }, user] = await Promise.all([params, getUi(), getSessionUser()]);
  const inv = user ? await hostDb.get(id, user.id) : null;
  if (!inv) return { title: t.agent.metaTitle };
  const l = inv.draft.locales.includes(locale) ? locale : inv.draft.defaultLocale;
  const name = hostsLine(inv.draft.hosts, l) || t.eventTypes[inv.eventType];
  return { title: t.agent.metaTitleEvent.replace('{name}', name) };
}

/**
 * /app/invitations/[id]/agent — the agent's studio on an event (docs/chat-agent/ANALYSIS-3.md): the chat,
 * where the agent does the work, beside the event's invitation, which shows every change as it happens
 * (on a phone, a tap switches between the two). Every "smart agent" entry of the event comes here.
 * Where the agent isn't on for the host, or the event is in the archive: the event's own screens.
 * Where the host's plan doesn't include it: what it does, and how to upgrade.
 */
export default async function EventAgentPage({ params }: { params: Params }) {
  const { id } = await params;
  const user = await requireUser(`/app/invitations/${id}/agent`);
  const inv = await hostDb.get(id, user.id);
  if (!inv) notFound();
  const access = await agentHere();
  if (inv.status === 'archived' || access === 'off') redirect(`/app/invitations/${id}`);
  const [{ t, locale }, input] = await Promise.all([
    getUi(),
    // what the preview shows (`cinematic`); a database hiccup: what this deployment offers
    featureInput(inv.id).catch(() => null),
  ]);
  const features = input ? effectiveFeatures(input) : deploymentFeatures();
  const l = inv.draft.locales.includes(locale) ? locale : inv.draft.defaultLocale;
  const name = hostsLine(inv.draft.hosts, l) || t.eventTypes[inv.eventType];
  if (access === 'plan')
    return (
      <AiUpsellPage
        tool="agent"
        back={`/app/invitations/${id}`}
        event={{ name, date: inv.draft.event.date }}
      />
    );
  return (
    <>
      {/* the designs' posters the chat offers write the names in each design's display face */}
      <style dangerouslySetInnerHTML={{ __html: POSTER_FONT_CSS }} />
      <AgentChat
        mode="page"
        invitationId={inv.id}
        eventName={name}
        aside={
          <StudioCanvas
            invitationId={inv.id}
            templateId={inv.templateId}
            draft={inv.draft}
            cinematic={features.has('cinematic')}
          />
        }
      />
    </>
  );
}
