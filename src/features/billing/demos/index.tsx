'use client';

import dynamic from 'next/dynamic';
import { useState, type ComponentType } from 'react';
import { useUi } from '@/lib/i18n/client';
import type { AiTool, ScreenTool } from '../AiUpsell.client';
import { useUpsellEvent, type UpsellEvent } from '../upsell-context';
import type { DemoProps } from './frame';

// Each loads only on its own locked screen: a host whose plan has the tool never downloads it. In the
// browser alone: they count days from today.
const wait = () => (
  <div aria-hidden className="h-[430px] rounded-[20px] border border-brand-line bg-subtle" />
);
const DEMOS: Record<AiTool | ScreenTool, ComponentType<DemoProps>> = {
  rsvp: dynamic(() => import('./RsvpDemo').then((m) => m.RsvpDemo), { ssr: false, loading: wait }),
  seating: dynamic(() => import('./SeatingDemo').then((m) => m.SeatingDemo), { ssr: false, loading: wait }),
  planning: dynamic(() => import('./PlanningDemo').then((m) => m.PlanningDemo), {
    ssr: false,
    loading: wait,
  }),
  insights: dynamic(() => import('./InsightsDemo').then((m) => m.InsightsDemo), {
    ssr: false,
    loading: wait,
  }),
  agent: dynamic(() => import('./AgentDemo').then((m) => m.AgentDemo), { ssr: false, loading: wait }),
  create: dynamic(() => import('./CreateDemo').then((m) => m.CreateDemo), { ssr: false, loading: wait }),
  edit: dynamic(() => import('./EditDemo').then((m) => m.EditDemo), { ssr: false, loading: wait }),
};

/** Without an event (a new host): a date about half a year ahead. */
const AHEAD = 180 * 86_400_000;

/**
 * What a locked tool does, played on the host's own event: scripted, in the browser, no AI and no
 * request — so showing it costs nothing — and marked as an example.
 */
export function ToolDemo({
  tool,
  event,
  onDone,
}: {
  tool: AiTool | ScreenTool;
  event?: UpsellEvent;
  onDone: () => void;
}) {
  const { t } = useUi();
  const here = useUpsellEvent();
  const about = event ?? here;
  const [ahead] = useState(() => new Date(Date.now() + AHEAD).toISOString().slice(0, 10));
  const Demo = DEMOS[tool];
  return (
    <Demo name={about?.name || t.billing.aiUpsell.yourEvent} date={about?.date || ahead} onDone={onDone} />
  );
}
