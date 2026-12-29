'use client';

import { Check, X } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { DemoFrame, useDone, useSteps, type DemoProps } from './frame';

/** The guests, in the order their answers come in: how many come (0: they can't), and the special meals. */
const REPLIES = [
  { key: 'levi', coming: 4, meals: 1 },
  { key: 'dana', coming: 2, meals: 0 },
  { key: 'amit', coming: 0, meals: 0 },
  { key: 'cohen', coming: 5, meals: 2 },
  { key: 'yael', coming: 2, meals: 1 },
] as const;
type Key = (typeof REPLIES)[number]['key'];

/** The replies: answers land on the guest list one after another, and the counts add up beside them. */
export function RsvpDemo({ name, date: eventDate, onDone }: DemoProps) {
  const { t, fmt, number, plural, date } = useUi();
  const U = t.billing.aiUpsell;
  const D = U.demo.rsvp;
  const { step, running, run, reset } = useSteps(REPLIES.length, 480);
  // answers the host let in by tapping a guest, before the button brings the rest
  const [tapped, setTapped] = useState<readonly Key[]>([]);
  const isIn = (key: Key, i: number) => i < step || tapped.includes(key);
  const answered = REPLIES.filter((r, i) => isIn(r.key, i));
  const done = answered.length === REPLIES.length;
  useDone(done, onDone);
  const sum = (of: 'coming' | 'meals') => answered.reduce((n, r) => n + r[of], 0);
  const waiting = REPLIES.length - answered.length;
  return (
    <DemoFrame
      name={`${name} · ${date(eventDate)}`}
      done={done}
      running={running}
      status={done ? D.done : plural(D.waiting, waiting, { n: number(waiting) })}
      runLabel={U.rsvp.run}
      onRun={run}
      onReset={() => {
        reset();
        setTapped([]);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[1.35fr_1fr] sm:gap-4">
        <ul className="flex flex-col gap-1.5">
          {REPLIES.map((r, i) => (
            <li key={r.key} className="h-10 sm:h-12">
              {isIn(r.key, i) ? (
                <span className="upsell-land flex size-full items-center gap-2.5 rounded-[12px] border border-line bg-surface px-3 text-[13.5px] shadow-xs">
                  <span
                    aria-hidden
                    className={cn(
                      'grid size-5 shrink-0 place-items-center rounded-full',
                      r.coming ? 'bg-success text-surface' : 'bg-subtle text-muted',
                    )}
                  >
                    {r.coming ? (
                      <Check className="size-3" strokeWidth={3.5} />
                    ) : (
                      <X className="size-3" strokeWidth={3.5} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-semibold">{D.guests[r.key]}</span>
                  <span
                    className={cn(
                      'shrink-0 text-[12.5px] font-semibold',
                      r.coming ? 'text-success' : 'text-muted',
                    )}
                  >
                    {r.coming ? fmt(D.coming, { n: number(r.coming) }) : D.notComing}
                  </span>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={running}
                  aria-label={fmt(D.answer, { name: D.guests[r.key] })}
                  onClick={() => setTapped((s) => [...s, r.key])}
                  className="flex size-full items-center gap-2.5 rounded-[12px] border border-dashed border-line-strong px-3 text-start text-[13.5px] text-muted hover:border-brand hover:text-ink"
                >
                  <span aria-hidden className="size-5 shrink-0 rounded-full border-2 border-line" />
                  <span className="min-w-0 flex-1 truncate">{D.guests[r.key]}</span>
                  <span className="shrink-0 text-[12.5px]">{D.noReply}</span>
                </button>
              )}
            </li>
          ))}
        </ul>
        <div className="flex flex-col justify-center rounded-[14px] bg-subtle px-4 py-3 max-sm:flex-row max-sm:items-center max-sm:justify-between">
          <p>
            <strong className="block text-[34px] leading-none font-extrabold tabular-nums sm:text-[52px]">
              {number(sum('coming'))}
            </strong>
            <span className="text-[13.5px] font-semibold">{D.total}</span>
          </p>
          <p className="text-[13px] text-muted sm:mt-4 sm:border-t sm:border-line sm:pt-3">
            {fmt(D.meals, { n: number(sum('meals')) })}
          </p>
        </div>
      </div>
    </DemoFrame>
  );
}
