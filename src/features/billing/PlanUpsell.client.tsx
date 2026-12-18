'use client';

import { Crown } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import type { PlanId } from './plans';

/**
 * A capability the host's plan doesn't include, in one line: what it is and which plan has it
 * (`text`), and the way to that plan on the billing page — the line the gallery's cards show (the
 * album, the film, the AI photos, the venue screen). In the editor (`newTab`) the billing page opens
 * beside it, so nothing being edited is left behind.
 */
export function PlanUpsell({
  text,
  plan,
  newTab = false,
  className,
  testId,
}: {
  text: ReactNode;
  plan: PlanId;
  newTab?: boolean;
  className?: string;
  testId?: string;
}) {
  const { t, fmt } = useUi();
  const U = t.billing.upgrade;
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-input border border-brand-line bg-brand-soft px-3 py-2.5 text-[13px]',
        className,
      )}
      data-testid={testId}
    >
      <Crown aria-hidden className="size-4 shrink-0 text-brand-deep" />
      <span className="min-w-0">{text}</span>
      <Link
        href={`/app/billing?plan=${plan}`}
        className="font-semibold text-brand-deep underline"
        {...(newTab ? { target: '_blank', rel: 'noreferrer' } : {})}
      >
        {fmt(U.to, { plan: U.planNames[plan] })}
        {newTab ? <span className="sr-only"> {t.editor.premium.newTab}</span> : null}
      </Link>
    </div>
  );
}
