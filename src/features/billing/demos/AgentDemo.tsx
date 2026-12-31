'use client';

import { CircleCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AgentMark } from '@/features/agent/ui/AgentMark';
import { useUi } from '@/lib/i18n/client';
import { DemoFrame, useDone, type DemoProps } from './frame';

/** The agent's chat with three tasks to give it; its answers are written in the dictionary, not by a model. */
export function AgentDemo({ name, onDone }: DemoProps) {
  const { t, fmt } = useUi();
  const U = t.billing.aiUpsell;
  const D = U.demo.agent;
  const [asked, setAsked] = useState<readonly number[]>([]);
  const [busy, setBusy] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!busy) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const timer = setTimeout(() => setBusy(false), still ? 0 : 1100);
    return () => clearTimeout(timer);
  }, [busy]);
  useEffect(() => {
    // the log's own scroll: scrollIntoView would move the page too
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [asked, busy]);
  const answered = asked.length - (busy ? 1 : 0);
  useDone(answered > 0, onDone);
  const left = D.tasks.map((_, i) => i).filter((i) => !asked.includes(i));
  const give = (i: number) => {
    if (busy) return;
    setAsked((a) => [...a, i]);
    setBusy(true);
  };
  return (
    <DemoFrame
      name={name}
      done={left.length === 0 && !busy}
      running={busy}
      status={busy ? D.typing : left.length ? D.pick : null}
      runLabel={U.agent.run}
      onRun={() => left[0] !== undefined && give(left[0])}
      onReset={() => setAsked([])}
    >
      <div
        ref={log}
        // scrolls when all three were asked: reachable by keyboard
        tabIndex={0}
        role="log"
        aria-label={name}
        className="flex h-[232px] flex-col gap-2.5 overflow-y-auto text-[14px]"
      >
        <p className="flex items-start gap-2">
          <AgentMark size={26} />
          <span className="rounded-[16px] rounded-ss-[4px] bg-subtle px-3 py-2">
            {fmt(D.hello, { name })}
          </span>
        </p>
        {asked.map((i, at) => {
          const task = D.tasks[i]!;
          return (
            <div key={i} className="flex flex-col gap-2.5">
              <p className="upsell-land self-end rounded-[16px] rounded-ee-[4px] bg-primary px-3 py-2 text-primary-ink">
                {task.ask}
              </p>
              <div className="flex items-start gap-2">
                <AgentMark size={26} live={busy && at === asked.length - 1} />
                {busy && at === asked.length - 1 ? (
                  <span aria-hidden className="rounded-[16px] rounded-ss-[4px] bg-subtle px-3 py-2">
                    …
                  </span>
                ) : (
                  <div className="upsell-land min-w-0 rounded-[16px] rounded-ss-[4px] bg-subtle px-3 py-2">
                    {task.answer}
                    <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[12px] border border-line bg-surface px-3 py-2 text-[13px]">
                      <span className="font-semibold">{task.card}</span>
                      <span className="inline-flex items-center gap-1 font-semibold text-success">
                        <CircleCheck aria-hidden className="size-3.5" />
                        {task.state}
                      </span>
                    </span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <ul className="mt-3 flex min-h-[84px] flex-wrap content-start gap-2 max-sm:min-h-[128px]">
        {left.map((i) => (
          <li key={i}>
            <button
              type="button"
              onClick={() => give(i)}
              aria-disabled={busy || undefined}
              className="min-h-9 rounded-full border border-line bg-surface px-3 py-1.5 text-start text-[13px] font-semibold shadow-sm transition-colors hover:border-brand hover:bg-brand-soft aria-disabled:opacity-50"
            >
              {D.tasks[i]!.ask}
            </button>
          </li>
        ))}
      </ul>
    </DemoFrame>
  );
}
