import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ToolUpsell } from '@/features/billing/AiUpsell.client';
import { featureInput } from '@/features/flags/server';
import { ResponsesDashboard } from '@/features/invitations/app/responses/ResponsesDashboard';
import { ownerInvitation } from '@/features/invitations/app/workspace/data';
import { hostsLine } from '@/features/invitations/lib/text';
import { hostDb } from '@/features/invitations/server/host-db';
import { rsvpOffer } from '@/features/invitations/server/rsvp-access';
import { loadDashboard } from '@/features/invitations/server/responses';
import { fmt } from '@/lib/i18n/app';
import { getUi } from '@/lib/i18n/server';
import { getSessionUser, requireUser } from '@/lib/supabase/session';

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const [{ id }, { t, locale }, user] = await Promise.all([params, getUi(), getSessionUser()]);
  const inv = user ? await hostDb.get(id, user.id) : null;
  if (!inv) return { title: t.errorPages.notFound.metaTitle };
  const l = inv.draft.locales.includes(locale) ? locale : inv.draft.defaultLocale;
  return {
    title: fmt(t.responses.metaTitle, { name: hostsLine(inv.draft.hosts, l) || t.eventTypes[inv.eventType] }),
  };
}

/** /app/invitations/[id]/responses — the RSVP dashboard (§9B.3-G). Refreshes itself while open. */
export default async function ResponsesPage({ params }: { params: Params }) {
  const { id } = await params;
  const user = await requireUser(`/app/invitations/${id}/responses`);
  const { locale } = await getUi();
  // the list's counts are the workspace layout's (read once per request): who wasn't sent the invitation
  const [data, item, input] = await Promise.all([
    loadDashboard(id, user.id, locale),
    ownerInvitation(user.id, id).catch(() => null),
    featureInput(id).catch(() => null),
  ]);
  if (!data) notFound();
  // not in the plan: the upgrade's screen — replies already received stay the host's to read
  if (rsvpOffer(input) === 'plan' && !data.responses.length) return <ToolUpsell tool="rsvp" />;
  return <ResponsesDashboard data={data} unsent={item ? Math.max(0, item.guests - item.sent) : 0} />;
}
