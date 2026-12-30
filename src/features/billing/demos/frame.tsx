'use client';

import { Play, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/components/app';
import { useUi } from '@/lib/i18n/client';

/** What every demo gets: the event it is about, and whom to tell that it ran to its end. */
export interface DemoProps {
  name: string;
  /** the event's date, YYYY-MM-DD */
  date: string;
  onDone: () => void;
}

/**
 * A demo's steps: 0 before it runs, then one more every `ms` up to `last`. Nothing is asked of a server.
 * With reduced motion it goes straight to the end.
 */
export function useSteps(last: number, ms: number) {
  const [step, setStep] = useState(0);
  const [running, setRunning] = useState(false);
  useEffect(() => {
    if (!running) return;
    if (step >= last) return setRunning(false);
    const timer = setTimeout(() => setStep((s) => s + 1), step === 0 ? 120 : ms);
    return () => clearTimeout(timer);
  }, [running, step, last, ms]);
  return {
    step,
    running,
    run: () => {
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return setStep(last);
      setStep(0);
      setRunning(true);
    },
    reset: () => {
      setRunning(false);
      setStep(0);
    },
  };
}

/** Tells the screen once that the demo reached its result (the upgrade's button is then named after it). */
export function useDone(done: boolean, onDone: () => void) {
  const told = useRef(false);
  useEffect(() => {
    if (!done || told.current) return;
    told.current = true;
    onDone();
  }, [done, onDone]);
}

/** The demo's window: whose event it is, that it is an example, the picture, what happened, its button. */
export function DemoFrame({
  name,
  status,
  done,
  running,
  runLabel,
  onRun,
  onReset,
  children,
}: {
  name: string;
  status: ReactNode;
  done: boolean;
  running: boolean;
  runLabel: string;
  onRun: () => void;
  onReset: () => void;
  children: ReactNode;
}) {
  const { t } = useUi();
  const U = t.billing.aiUpsell;
  return (
    <div
      data-testid="upsell-demo"
      data-done={done || undefined}
      className="overflow-hidden rounded-[20px] border border-brand-line bg-surface shadow-md"
    >
      <div className="flex items-center gap-2 border-b border-line bg-subtle px-3.5 py-2">
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{name}</span>
        <span
          title={U.exampleNote}
          className="shrink-0 rounded-full border border-brand-line bg-brand-soft px-2 py-0.5 text-[11.5px] font-semibold text-brand-deep"
        >
          {U.example}
        </span>
      </div>
      <div className="p-3 sm:p-4">{children}</div>
      <div className="flex min-h-[60px] flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-3.5 py-2.5">
        <p
          aria-live="polite"
          className={cn('min-w-0 flex-1 text-[13px] font-semibold', done ? 'text-success' : 'text-muted')}
        >
          {status}
        </p>
        {done ? (
          <button
            type="button"
            onClick={onReset}
            className="inline-flex h-9 items-center gap-1.5 rounded-btn px-2.5 text-[13px] font-semibold text-muted hover:bg-subtle hover:text-ink"
          >
            <RotateCcw aria-hidden className="size-3.5" />
            {U.replay}
          </button>
        ) : (
          <button
            type="button"
            data-testid="upsell-demo-run"
            onClick={onRun}
            // not `disabled`: the button would lose the keyboard's focus in the middle of the demo
            aria-disabled={running || undefined}
            className={cn(
              'inline-flex h-10 items-center gap-2 rounded-btn bg-brand-strong px-4 text-[14px] font-semibold text-white transition-colors hover:bg-[#65431f]',
              running ? 'pointer-events-none opacity-60' : 'upsell-call',
            )}
          >
            <Play aria-hidden className="size-3.5" fill="currentColor" />
            {runLabel}
          </button>
        )}
      </div>
    </div>
  );
}
