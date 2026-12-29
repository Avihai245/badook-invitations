'use client';

import {
  Armchair,
  ArrowRight,
  ChartColumn,
  Check,
  ClipboardList,
  Crown,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import type { ReactNode, RefObject } from 'react';
import { Button, Dialog } from '@/components/app';
import { AgentMark } from '@/features/agent/ui/AgentMark';
import { useUi } from '@/lib/i18n/client';

/** The AI a paid plan includes (plans.ts aiTools): the smart agent, quick create, "write what to change". */
export type AiTool = 'agent' | 'create' | 'edit';
/** An event's screens a paid plan includes (flags/features: planning, seating, analytics). */
export type ScreenTool = 'planning' | 'seating' | 'insights';

/** The cheapest plan that has them. */
const PLAN = 'pro';

/** What the tool does for the host, and that their plan doesn't include it. */
function Pitch({ tool }: { tool: AiTool | ScreenTool }) {
  const { t, fmt } = useUi();
  const U = t.billing.aiUpsell;
  return (
    <>
      <ul className="flex flex-col gap-2.5">
        {U[tool].points.map((point) => (
          <li key={point} className="flex items-start gap-2.5 text-[14.5px] leading-snug">
            <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-brand-soft text-brand-deep">
              <Check aria-hidden className="size-3.5" strokeWidth={2.6} />
            </span>
            {point}
          </li>
        ))}
      </ul>
      <p className="mt-4 flex items-start gap-2 rounded-input border border-brand-line bg-brand-soft px-3 py-2.5 text-[13.5px] font-semibold">
        <Crown aria-hidden className="mt-px size-4 shrink-0 text-brand-deep" />
        {fmt(U.needs, { plan: t.billing.upgrade.planNames[PLAN] })}
      </p>
    </>
  );
}

function UpgradeButton({ newTab = false }: { newTab?: boolean }) {
  const { t, fmt } = useUi();
  return (
    <Button icon={<Sparkles />} asChild>
      <Link
        href={`/app/billing?plan=${PLAN}`}
        data-testid="ai-upsell-link"
        {...(newTab ? { target: '_blank', rel: 'noreferrer' } : {})}
      >
        {fmt(t.billing.upgrade.to, { plan: t.billing.upgrade.planNames[PLAN] })}
        {newTab ? <span className="sr-only"> {t.editor.premium.newTab}</span> : null}
      </Link>
    </Button>
  );
}

/**
 * The upgrade pitch in place of the tool's own dialog. `other`: the free way to the same thing (filling
 * in by hand); `newTab`: the plans open beside the editor, so nothing being edited is left behind.
 */
export function AiUpsellDialog({
  tool,
  onClose,
  other,
  newTab,
  returnFocus,
}: {
  tool: AiTool | ScreenTool;
  onClose: () => void;
  other?: ReactNode;
  newTab?: boolean;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const { t } = useUi();
  const U = t.billing.aiUpsell;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      returnFocus={returnFocus}
      title={U[tool].title}
      description={U[tool].body}
      closeLabel={t.common.close}
      footer={
        <>
          {other ?? (
            <Button variant="ghost" onClick={onClose}>
              {t.billing.upgrade.later}
            </Button>
          )}
          <UpgradeButton newTab={newTab} />
        </>
      }
    >
      <div data-testid={`ai-upsell-${tool}`}>
        <Pitch tool={tool} />
      </div>
    </Dialog>
  );
}

/** The same as a whole screen: the smart agent's page, where the plan doesn't include it. */
export function AiUpsellPage({ tool, back }: { tool: AiTool; back: string }) {
  const { t } = useUi();
  const U = t.billing.aiUpsell;
  return (
    <main className="grid min-h-dvh place-items-center bg-canvas px-4 py-10">
      <section
        aria-labelledby="ai-upsell-title"
        data-testid={`ai-upsell-${tool}`}
        className="w-full max-w-[520px] rounded-[24px] border border-brand-line bg-linear-to-br from-brand-soft/70 via-surface to-surface p-6 shadow-sm sm:p-8"
      >
        <AgentMark size={52} />
        <h1
          id="ai-upsell-title"
          className="mt-4 font-display text-[27px] leading-tight font-bold text-balance sm:text-[32px]"
        >
          {U[tool].title}
        </h1>
        <p className="mt-2 mb-5 text-[15.5px] text-pretty text-muted">{U[tool].body}</p>
        <Pitch tool={tool} />
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <UpgradeButton />
          <Button variant="ghost" icon={<ArrowRight className="icon-dir rotate-180" />} asChild>
            <Link href={back}>{U.back}</Link>
          </Button>
        </div>
      </section>
    </main>
  );
}

const SCREEN_ICONS: Record<ScreenTool, LucideIcon> = {
  planning: ClipboardList,
  seating: Armchair,
  insights: ChartColumn,
};

/** In place of an event's screen the plan doesn't include, inside the event's own frame. */
export function ToolUpsell({ tool }: { tool: ScreenTool }) {
  const { t } = useUi();
  const U = t.billing.aiUpsell[tool];
  const Icon = SCREEN_ICONS[tool];
  return (
    <div className="mx-auto max-w-[640px] px-4 pt-8 pb-16 sm:px-6 sm:pt-12">
      <section
        aria-labelledby="tool-upsell-title"
        data-testid={`tool-upsell-${tool}`}
        className="rounded-[24px] border border-brand-line bg-linear-to-br from-brand-soft/70 via-surface to-surface p-6 shadow-sm sm:p-8"
      >
        <span
          aria-hidden
          className="grid size-13 place-items-center rounded-[16px] bg-brand text-white [&_svg]:size-6"
        >
          <Icon strokeWidth={1.7} />
        </span>
        <h1
          id="tool-upsell-title"
          className="mt-4 font-display text-[27px] leading-tight font-bold text-balance sm:text-[32px]"
        >
          {U.title}
        </h1>
        <p className="mt-2 mb-5 text-[15.5px] text-pretty text-muted">{U.body}</p>
        <Pitch tool={tool} />
        <div className="mt-6">
          <UpgradeButton />
        </div>
      </section>
    </div>
  );
}
