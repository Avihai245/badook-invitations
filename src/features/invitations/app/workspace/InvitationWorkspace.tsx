'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { UpsellEventContext } from '@/features/billing/upsell-context';
import { useUi } from '@/lib/i18n/client';
import { hostsLine } from '../../lib/text';
import { lockedTools, offeredTools } from '../../lib/tools';
import type { InvitationSummary } from '../../server/host-db';
import { ToolsDialog } from '../tools/ToolsDialog';
import { EventInfo, InWorkspace, OpenTools } from './context';
import { EventBar, EventBottomBar, EventSidebar } from './EventSpace';
import type { WorkspaceCaps } from './stages';

/**
 * An event's space (UX report §4.1): every screen of the event — its home, the four stages (planning,
 * inviting, arranging, celebrating), insights and settings — inside one frame. From 1024px the app's
 * sidebar gives way to the event's own (the shell hides its sidebar while `data-event-space` is on the
 * page), and a compact strip (names, date, countdown, publish) tops every screen; on phones the bottom
 * bar is the event's. The editor (app/(editor)) stays full-screen.
 */
export function InvitationWorkspace({
  item,
  timeZone,
  caps,
  plan = null,
  seating = null,
  agent = false,
  agentLocked = false,
  account,
  thumb,
  children,
}: {
  item: InvitationSummary;
  /** the event's own time zone: the days to it are counted there */
  timeZone?: string;
  caps: WorkspaceCaps;
  /** the plan's open tasks, this week's and its budget (null: no plan yet, or no planning) */
  plan?: { open: number; week: number; totalBudget?: number | null } | null;
  /** the seating's tables and confirmed guests not seated yet (null: not known) */
  seating?: { tables: number; unseated: number } | null;
  /** the smart agent is offered (feature agent): its link in the sidebar, the strip and the home */
  agent?: boolean;
  /** offered, and not in the host's plan: its entries lead to the upgrade pitch */
  agentLocked?: boolean;
  /** the account menu at the sidebar's foot */
  account: ReactNode;
  /** the invitation's poster, drawn on the server (app/ItemPoster) */
  thumb?: ReactNode;
  children: ReactNode;
}) {
  const data = { item, timeZone, caps, plan, seating, thumb };
  const [toolsOpen, setToolsOpen] = useState(false);
  const openTools = useCallback(() => setToolsOpen(true), []);
  const info = useMemo(
    () => ({
      id: item.id,
      caps,
      // the agent works on the invitation, the guests and the tables: offered where one of them is in use
      agent:
        agent &&
        item.status !== 'archived' &&
        (caps.tools.includes('invite') || caps.tools.includes('seating')),
      agentLocked,
    }),
    [item.id, item.status, caps, agent, agentLocked],
  );
  // the locked tools' demos are about this event
  const { t, locale } = useUi();
  const upsellEvent = useMemo(() => {
    const l = item.locales.includes(locale) ? locale : item.defaultLocale;
    return { name: hostsLine(item.hosts, l) || t.eventTypes[item.eventType], date: item.date };
  }, [item, locale, t]);
  return (
    <InWorkspace.Provider value>
      <EventInfo.Provider value={info}>
        <OpenTools.Provider value={openTools}>
          <div data-event-space="" className="lg:grid lg:min-h-dvh lg:grid-cols-[264px_minmax(0,1fr)]">
            <EventSidebar data={data} account={account} />
            <div className="min-w-0">
              <EventBar data={data} />
              <UpsellEventContext.Provider value={upsellEvent}>{children}</UpsellEventContext.Provider>
            </div>
          </div>
          <EventBottomBar data={data} />
          {/* the event's tools: one dialog for every screen of the event (a ?tools=1 link opens it too) */}
          <ToolsDialog
            id={item.id}
            open={toolsOpen}
            onOpenChange={setToolsOpen}
            current={caps.tools}
            offered={offeredTools(caps)}
            locked={lockedTools(caps)}
            source="workspace"
          />
          <Suspense>
            <ToolsFromLink onOpen={openTools} />
          </Suspense>
        </OpenTools.Provider>
      </EventInfo.Provider>
    </InWorkspace.Provider>
  );
}

/** `?tools=1` (a link from outside the event's frame, or an older bookmark): opens the tools, once. */
function ToolsFromLink({ onOpen }: { onOpen: () => void }) {
  const params = useSearchParams();
  const router = useRouter();
  const asked = params.has('tools');
  useEffect(() => {
    if (!asked) return;
    onOpen();
    const url = new URL(window.location.href);
    url.searchParams.delete('tools');
    // through the router: a bare history.replaceState leaves ?tools=1 in the router's own address, and
    // the next router.refresh() (saving the tools) puts it back, so a reload opens the dialog again
    router.replace(url.pathname + url.search + url.hash, { scroll: false });
  }, [asked, onOpen, router]);
  return null;
}
