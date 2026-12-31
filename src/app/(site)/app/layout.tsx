import { after } from 'next/server';
import { Suspense, type ReactNode } from 'react';
import '@/styles/app.css';
import { tick } from '@/features/jobs/jobs';
import { LegalNoticesProvider } from '@/features/legal/notices/flag.client';
import { legalStatus } from '@/features/legal/status';
import { assertInvitationsEnabled } from '@/lib/feature';
import { ActingAsBar } from '@/features/admin/ui/ActingAsBar.client';
import { serverEnv } from '@/lib/env';
import { UiProvider } from '@/lib/i18n/provider-lazy';
import { getUiLocale } from '@/lib/i18n/server';
import { getActingAs, requireUser } from '@/lib/supabase/session';
import { SupportChat } from '@/features/support/SupportChat.client';
import { AgentChat } from '@/features/agent-exec/client/AgentChat.client';
import { planPrices } from '@/features/billing/server/account';
import { FreeRsvp, UpsellPrice } from '@/features/billing/upsell-context';
import { agentHere } from '@/features/agent-exec/server/access';
import { NavEffects } from '@/components/app/NavEffects.client';
import { AppToasts } from '../AppProviders';

/**
 * Every /app page: feature flag, a verified session (the middleware already redirects signed-out
 * visitors — this is the server-side guarantee), toasts and the support assistant (signed-in hosts
 * only: the public pages don't have it) — or, where INVITES_AGENT_EXEC lets the host in, the agent chat
 * that acts for them (features/agent-exec). Once the page is sent, the app looks for its recurring jobs
 * that are due (features/jobs). The collection notices of the legal documents' version 2 (features/legal/
 * notices) show only while that version is in force: the layout asks once, LegalNoticesProvider tells the
 * screens. The app's screens get the whole UI dictionary here (the root layout gives the public pages
 * only the site's part). Every move between screens starts at the top and shows a bar while the next
 * screen loads (NavEffects).
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  assertInvitationsEnabled();
  const [, locale] = await Promise.all([requireUser('/app/invitations'), getUiLocale()]);
  const acting = await getActingAs();
  // the agent chat in place of the support assistant, where it's on (features/agent-exec; INVITES_AGENT_EXEC)
  const agent = (await agentHere()) === 'on';
  after(() => tick());
  return (
    <UiProvider locale={locale}>
      <LegalNoticesProvider active={legalStatus().active}>
        <FreeRsvp on={serverEnv().INVITES_FREE_RSVP}>
          <AppToasts>
            {acting ? <ActingAsBar who={acting.target.email ?? acting.target.id} /> : null}
            <UpsellPrice price={planPrices().pro}>{children}</UpsellPrice>
            {agent ? <AgentChat /> : <SupportChat />}
            <Suspense>
              <NavEffects />
            </Suspense>
          </AppToasts>
        </FreeRsvp>
      </LegalNoticesProvider>
    </UiProvider>
  );
}
