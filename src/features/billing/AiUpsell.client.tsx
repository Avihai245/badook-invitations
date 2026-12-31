'use client';

import { ArrowRight, Check, Play, Sparkles } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useState, type ReactNode, type RefObject } from 'react';
import { Button, Dialog } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { ToolDemo } from './demos';
import { useProPrice, type UpsellEvent } from './upsell-context';

/** The AI a paid plan includes (plans.ts aiTools): the smart agent, quick create, "write what to change". */
export type AiTool = 'agent' | 'create' | 'edit';
/** An event's screens a paid plan includes (flags/features: rsvp, planning, seating, analytics). */
export type ScreenTool = 'rsvp' | 'planning' | 'seating' | 'insights';

/** The cheapest plan that has them. */
const PLAN = 'pro';

const SeatingTutorial = dynamic(
  () => import('@/features/seating/ui/SeatingTutorial').then((m) => m.SeatingTutorial),
  { ssr: false },
);

/** The demo ran: what is said then, and the upgrade's button is named after what the host just saw. */
function useRan() {
  const [ran, setRan] = useState(false);
  return [ran, useCallback(() => setRan(true), [])] as const;
}

function UpgradeButton({
  tool,
  ran,
  newTab = false,
  size,
}: {
  tool: AiTool | ScreenTool;
  ran: boolean;
  newTab?: boolean;
  size?: 'lg';
}) {
  const { t, fmt } = useUi();
  const plan = t.billing.upgrade.planNames[PLAN];
  return (
    <Button icon={<Sparkles />} size={size} asChild>
      <Link
        href={`/app/billing?plan=${PLAN}`}
        data-testid="ai-upsell-link"
        {...(newTab ? { target: '_blank', rel: 'noreferrer' } : {})}
      >
        {fmt(ran ? t.billing.aiUpsell[tool].cta : t.billing.upgrade.to, { plan })}
        {newTab ? <span className="sr-only"> {t.editor.premium.newTab}</span> : null}
      </Link>
    </Button>
  );
}

/** The price (the plan's list price: a partner's discount shows on the billing page), its renewal, its end. */
function Price() {
  const { t, fmt, number } = useUi();
  const U = t.billing.aiUpsell;
  const price = useProPrice();
  const plan = t.billing.upgrade.planNames[PLAN];
  return (
    <p className="text-[13px] leading-snug text-muted">
      <span className="font-semibold text-ink">
        {price ? fmt(U.price, { plan, price: `${number(price)} ₪` }) : fmt(U.needs, { plan })}
      </span>{' '}
      {U.cancel}
    </p>
  );
}

/**
 * The upgrade pitch in place of the tool's own dialog. `other`: the free way to the same thing (filling
 * in by hand); `newTab`: the plans open beside the editor, so nothing being edited is left behind;
 * `event`: whose event the demo is about, outside an event's workspace.
 */
export function AiUpsellDialog({
  tool,
  onClose,
  other,
  newTab,
  returnFocus,
  event,
}: {
  tool: AiTool | ScreenTool;
  onClose: () => void;
  other?: ReactNode;
  newTab?: boolean;
  returnFocus?: RefObject<HTMLElement | null>;
  event?: UpsellEvent;
}) {
  const { t } = useUi();
  const U = t.billing.aiUpsell;
  const [ran, onDone] = useRan();
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      returnFocus={returnFocus}
      title={U[tool].title}
      description={U[tool].body}
      closeLabel={t.common.close}
      className="max-w-[680px]"
      footer={
        <>
          {other ?? (
            <Button variant="ghost" onClick={onClose}>
              {t.billing.upgrade.later}
            </Button>
          )}
          <UpgradeButton tool={tool} ran={ran} newTab={newTab} />
        </>
      }
    >
      <div data-testid={`ai-upsell-${tool}`}>
        <ToolDemo tool={tool} event={event} onDone={onDone} />
        {ran ? (
          <p className="upsell-land mt-4 text-[15px] font-semibold max-sm:hidden">{U[tool].after}</p>
        ) : null}
        <div className="mt-3">
          <Price />
        </div>
      </div>
    </Dialog>
  );
}

/**
 * A locked tool's screen: its promise and the upgrade beside a demo the host plays with. On a phone the
 * demo comes between the two, so what they just saw is right above the button.
 */
function Pitch({
  tool,
  testId,
  back,
  event,
}: {
  tool: AiTool | ScreenTool;
  testId: string;
  back?: string;
  event?: UpsellEvent;
}) {
  const { t } = useUi();
  const U = t.billing.aiUpsell;
  const [ran, onDone] = useRan();
  const [video, setVideo] = useState(false);
  return (
    <section
      aria-labelledby="tool-upsell-title"
      data-testid={testId}
      className="mx-auto w-full max-w-[1120px]"
    >
      <div className="grid gap-x-10 gap-y-4 lg:grid-cols-[minmax(0,370px)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:gap-y-6">
        <div className="lg:pt-6">
          <h1
            id="tool-upsell-title"
            className="font-display text-[26px] leading-tight font-bold text-balance sm:text-[32px] lg:text-[38px]"
          >
            {U[tool].title}
          </h1>
          <p className="mt-2 text-[15px] text-pretty text-muted sm:text-[16px]">{U[tool].body}</p>
        </div>
        <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <ToolDemo tool={tool} event={event} onDone={onDone} />
        </div>
        <div className="flex flex-col items-start gap-3">
          {ran ? (
            <p className="upsell-land text-[16px] font-semibold text-balance max-lg:order-1">
              {U[tool].after}
            </p>
          ) : null}
          <UpgradeButton tool={tool} ran={ran} size="lg" />
          <div className="max-lg:order-2">
            <Price />
          </div>
          {tool === 'seating' ? (
            <Button
              variant="ghost"
              className="-ms-4 max-lg:order-3"
              icon={<Play />}
              onClick={() => setVideo(true)}
            >
              {U.video}
            </Button>
          ) : null}
          {back ? (
            <Button
              variant="ghost"
              className="-ms-4 max-lg:order-3"
              icon={<ArrowRight className="icon-dir rotate-180" />}
              asChild
            >
              <Link href={back}>{U.back}</Link>
            </Button>
          ) : null}
        </div>
      </div>
      <ul className="mt-8 grid gap-3 border-t border-line pt-6 md:grid-cols-3 md:gap-6">
        {U[tool].points.map((point) => (
          <li key={point} className="flex items-start gap-2.5 text-[14px] leading-snug">
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-brand-soft text-brand-deep">
              <Check aria-hidden className="size-3.5" strokeWidth={2.6} />
            </span>
            {point}
          </li>
        ))}
      </ul>
      {video ? <SeatingTutorial open onOpenChange={setVideo} /> : null}
    </section>
  );
}

/** As a whole screen: the smart agent's page, where the plan doesn't include it. */
export function AiUpsellPage({ tool, back, event }: { tool: AiTool; back: string; event?: UpsellEvent }) {
  return (
    <main className="grid min-h-dvh items-center bg-canvas px-4 py-8 sm:px-8">
      <Pitch tool={tool} testId={`ai-upsell-${tool}`} back={back} event={event} />
    </main>
  );
}

/** In place of an event's screen the plan doesn't include, inside the event's own frame. */
export function ToolUpsell({ tool }: { tool: ScreenTool }) {
  return (
    <div className="px-4 pt-5 pb-16 sm:px-6 sm:pt-8">
      <Pitch tool={tool} testId={`tool-upsell-${tool}`} />
    </div>
  );
}
