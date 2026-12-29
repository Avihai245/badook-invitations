'use client';

import { Check } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { DemoFrame, useDone, useSteps, type DemoProps } from './frame';

/** The tasks, each at its share of the days that are left until the event. */
const TASKS = [
  { key: 'venue', at: 0.04 },
  { key: 'photo', at: 0.2 },
  { key: 'guests', at: 0.45 },
  { key: 'invite', at: 0.65 },
  { key: 'seating', at: 0.92 },
] as const;
const TOTAL = 100_000;
const ITEMS = [
  { key: 'venue', sum: 52_000, color: '#a0703f' },
  { key: 'photo', sum: 9_000, color: '#3987e5' },
  { key: 'music', sum: 8_000, color: '#c2557a' },
  { key: 'design', sum: 7_000, color: '#15803d' },
] as const;
const DAY = 86_400_000;

/** The plan: tasks land on real dates before the host's event, and the budget fills up beside them. */
export function PlanningDemo({ name, date: eventDate, onDone }: DemoProps) {
  const { t, fmt, number, date } = useUi();
  const U = t.billing.aiUpsell;
  const D = U.demo.planning;
  const { step, running, run, reset } = useSteps(TASKS.length, 420);
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const [now] = useState(() => Date.now());
  const done = step === TASKS.length;
  useDone(done, onDone);

  const event = Date.parse(`${eventDate}T12:00:00Z`);
  const due = (at: number) =>
    date(new Date(now + Math.max(event - now, 7 * DAY) * at), { day: 'numeric', month: 'short' });
  const money = (n: number) => `${number(n)} ₪`;
  const spent = ITEMS.slice(0, step).reduce((sum, i) => sum + i.sum, 0);
  return (
    <DemoFrame
      name={`${name} · ${date(eventDate)}`}
      done={done}
      running={running}
      status={done ? D.done : null}
      runLabel={U.planning.run}
      onRun={run}
      onReset={() => {
        reset();
        setTicked([]);
      }}
    >
      <div className="grid gap-3 sm:gap-4 sm:grid-cols-[1.25fr_1fr]">
        <div>
          <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-[14px] font-bold">
            {D.list}
            <span className="text-[12px] font-normal text-muted">{done ? D.tick : null}</span>
          </p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {TASKS.map((task, i) => {
              const on = ticked.includes(task.key);
              return (
                <li key={task.key} className="h-8 sm:h-11">
                  {i < step ? (
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setTicked((s) => (on ? s.filter((k) => k !== task.key) : [...s, task.key]))
                      }
                      className="upsell-land flex size-full items-center gap-2.5 rounded-[12px] border border-line bg-surface px-3 text-start text-[13.5px] shadow-xs hover:border-brand"
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'grid size-5 shrink-0 place-items-center rounded-full border-2',
                          on ? 'border-success bg-success text-surface' : 'border-line-strong',
                        )}
                      >
                        {on ? <Check className="size-3" strokeWidth={3.5} /> : null}
                      </span>
                      <span className={cn('min-w-0 flex-1 truncate', on && 'text-muted line-through')}>
                        {D.tasks[task.key]}
                      </span>
                      <span className="shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-[12px] font-semibold text-brand-deep">
                        {due(task.at)}
                      </span>
                    </button>
                  ) : (
                    <span
                      aria-hidden
                      className="flex size-full items-center gap-2.5 rounded-[12px] border border-dashed border-line-strong px-3"
                    >
                      <span className="size-5 rounded-full border-2 border-line" />
                      <span className="h-2 rounded-full bg-line" style={{ width: `${62 - i * 7}%` }} />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
        <div className="rounded-[14px] bg-subtle px-3.5 py-2.5 sm:py-3.5">
          <p className="flex items-baseline justify-between text-[14px] font-bold">
            {D.budget}
            <span className="tabular-nums">{money(TOTAL)}</span>
          </p>
          <div aria-hidden className="mt-2 flex h-3 sm:mt-3 overflow-hidden rounded-full bg-line">
            {ITEMS.map((item, i) => (
              <span
                key={item.key}
                className="h-full transition-[width] duration-500 motion-reduce:transition-none"
                style={{ width: i < step ? `${(item.sum / TOTAL) * 100}%` : 0, background: item.color }}
              />
            ))}
          </div>
          <p className="mt-2 flex flex-wrap justify-between gap-x-3 text-[12.5px]">
            <span className="text-muted">{fmt(D.committed, { sum: money(spent) })}</span>
            <strong className="text-success">{fmt(D.left, { sum: money(TOTAL - spent) })}</strong>
          </p>
          <ul className="mt-3 grid gap-2 text-[13px] max-sm:hidden">
            {ITEMS.map((item, i) => (
              <li key={item.key} className="flex items-center gap-2">
                <span aria-hidden className="size-2.5 rounded-full" style={{ background: item.color }} />
                <span className="flex-1">{D.items[item.key]}</span>
                <span className="text-muted tabular-nums">{i < step ? money(item.sum) : '–'}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </DemoFrame>
  );
}
