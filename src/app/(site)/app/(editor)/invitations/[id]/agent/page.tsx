import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { agentAvailable } from '@/features/agent/server/deps';
import { agentAllowed } from '@/features/agent-exec/server/access';
import { AgentScreen } from '@/features/agent/ui/AgentScreen';
import { whyOff } from '@/features/flags/features';
import { featureInput } from '@/features/flags/server';
import { hostsLine } from '@/features/invitations/lib/text';
import { hostDb } from '@/features/invitations/server/host-db';
import { fmt } from '@/lib/i18n/app';
import { getUi } from '@/lib/i18n/server';
import { requestBaseUrl } from '@/lib/request-url';
import { getActingAs, getSessionUser, requireUser } from '@/lib/supabase/session';

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const [{ id }, { t, locale }, user] = await Promise.all([params, getUi(), getSessionUser()]);
  const inv = user ? await hostDb.get(id, user.id) : null;
  if (!inv) return { title: t.errorPages.notFound.metaTitle };
  const l = inv.draft.locales.includes(locale) ? locale : inv.draft.defaultLocale;
  return {
    title: fmt(t.agent.metaTitleEvent, {
      name: hostsLine(inv.draft.hosts, l) || t.eventTypes[inv.eventType],
    }),
  };
}

/**
 * /app/invitations/[id]/agent — the smart agent on an event: the chat, and beside it the invitation,
 * the guests and the tables. Full screen, without the app shell.
 */
export default async function EventAgentPage({ params }: { params: Params }) {
  const { id } = await params;
  const user = await requireUser(`/app/invitations/${id}/agent`);
  const inv = await hostDb.get(id, user.id);
  if (!inv) notFound();
  // the agent chat that acts for the host is on for them: one assistant, which does the work in the chat
  // beside the editor's live preview (docs/chat-agent/ANALYSIS-2.md), instead of this one
  const actingNow = await getActingAs();
  if (inv.status !== 'archived' && (await agentAllowed(actingNow?.staff ?? user)))
    redirect(`/app/invitations/${id}/edit?chat=open`);
  // no model on this deployment, or an event in the archive: its ordinary screens
  if (!agentAvailable() || inv.status === 'archived') redirect(`/app/invitations/${id}`);
  const [{ t, locale }, acting, publicBaseUrl, input] = await Promise.all([
    getUi(),
    getActingAs(),
    requestBaseUrl(),
    featureInput(inv.id).catch((err: unknown) => {
      console.error('agent: the event’s features are unavailable', err);
      return null;
    }),
  ]);
  const on = (feature: Parameters<typeof whyOff>[0]) => !!input && whyOff(feature, input) === null;
  const l = inv.draft.locales.includes(locale) ? locale : inv.draft.defaultLocale;
  return (
    <AgentScreen
      userId={user.id}
      persist={!acting}
      event={{
        id: inv.id,
        name: hostsLine(inv.draft.hosts, l) || t.eventTypes[inv.eventType],
        slug: inv.slug,
        status: inv.status,
        draft: inv.draft,
        updatedAt: inv.updatedAt,
        unpublished:
          inv.status === 'published' && JSON.stringify(inv.draft) !== JSON.stringify(inv.published),
        publicBaseUrl,
        features: {
          seating: on('seating'),
          seatingAuto: on('seating_auto'),
          cinematic: on('cinematic'),
          liveGallery: on('live_gallery'),
        },
      }}
    />
  );
}
