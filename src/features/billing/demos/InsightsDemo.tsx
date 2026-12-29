'use client';

import { useUi } from '@/lib/i18n/client';
import { DemoFrame, useDone, useSteps, type DemoProps } from './frame';

/** A week of an invitation: each day's visits, readers to the end and replies (120, 96 and 78 in all). */
const DAYS = [
  [18, 14, 9],
  [31, 26, 21],
  [24, 19, 17],
  [15, 12, 10],
  [12, 9, 8],
  [9, 7, 6],
  [11, 9, 7],
] as const;
const PEAK = 31;

/** The invitation's week: it opens on the first day, and the button lets the other six go by. */
export function InsightsDemo({ name, onDone }: DemoProps) {
  const { t, fmt, number } = useUi();
  const U = t.billing.aiUpsell;
  const D = U.demo.insights;
  const { step, running, run, reset } = useSteps(DAYS.length - 1, 380);
  const done = step === DAYS.length - 1;
  useDone(done, onDone);
  const sum = (i: 0 | 1 | 2) => DAYS.slice(0, step + 1).reduce((n, day) => n + day[i], 0);
  const visits = sum(0);
  const rows = [
    { label: D.visits, n: visits, color: 'var(--color-funnel-1)' },
    { label: D.read, n: sum(1), color: 'var(--color-funnel-2)' },
    { label: D.replied, n: sum(2), color: 'var(--color-funnel-4)' },
  ];
  return (
    <DemoFrame
      name={name}
      done={done}
      running={running}
      status={done ? D.done : step === 0 && !running ? D.start : fmt(D.day, { n: number(step + 1) })}
      runLabel={U.insights.run}
      onRun={run}
      onReset={reset}
    >
      <ul className="grid gap-2 sm:gap-3">
        {rows.map((row) => (
          <li key={row.label}>
            <span className="flex items-baseline justify-between text-[13.5px] font-semibold">
              {row.label}
              <strong className="text-[22px] leading-none tabular-nums">{number(row.n)}</strong>
            </span>
            <span aria-hidden className="mt-1.5 flex h-3 overflow-hidden rounded-full bg-subtle">
              <span
                className="h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${(row.n / 120) * 100}%`, background: row.color }}
              />
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[13.5px] font-semibold">{D.chart}</p>
      <div
        aria-hidden
        className="mt-2 grid h-[84px] grid-cols-7 sm:h-[120px] items-end gap-2 border-b border-line"
      >
        {DAYS.map(([n], i) => (
          <span
            key={i}
            className="flex h-full flex-col items-center justify-end gap-1 text-[12px] text-muted"
          >
            {i <= step ? n : null}
            <span
              className="w-full max-w-10 rounded-t-[5px] bg-chart-1 transition-[height] duration-300 motion-reduce:transition-none"
              style={{ height: i <= step ? `${(n / PEAK) * 70}%` : 0 }}
            />
          </span>
        ))}
      </div>
      <div aria-hidden className="mt-1.5 grid grid-cols-7 gap-2 text-center text-[11.5px] text-muted">
        {DAYS.map((_, i) => (
          <span key={i}>{fmt(D.day, { n: number(i + 1) })}</span>
        ))}
      </div>
    </DemoFrame>
  );
}
