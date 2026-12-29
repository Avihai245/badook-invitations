'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { DemoFrame, useDone, type DemoProps } from './frame';

/** Two rows of three tables, eight seats each. */
const TABLES = [
  { x: 110, y: 168 },
  { x: 320, y: 168 },
  { x: 530, y: 168 },
  { x: 110, y: 298 },
  { x: 320, y: 298 },
  { x: 530, y: 298 },
] as const;
const SEATS = 8;

/** The first two tables are taken; these wait: the seats each takes at its table, and its color. */
const GROUPS = [
  { key: 'levi', table: 2, from: 0, n: 4, color: '#c2557a' },
  { key: 'cohen', table: 2, from: 4, n: 4, color: '#3987e5' },
  { key: 'friends', table: 3, from: 0, n: 8, color: '#eb6834' },
  { key: 'work', table: 4, from: 0, n: 8, color: '#15803d' },
  { key: 'neighbours', table: 5, from: 0, n: 4, color: '#7c5cc4' },
  { key: 'studies', table: 5, from: 4, n: 4, color: '#0e8f97' },
] as const;
type GroupKey = (typeof GROUPS)[number]['key'];

/** The hall map: a tap seats a group, the button seats everyone who still waits. */
export function SeatingDemo({ name, onDone }: DemoProps) {
  const { t, fmt, plural, number } = useUi();
  const U = t.billing.aiUpsell;
  const D = U.demo.seating;
  const [seated, setSeated] = useState<readonly GroupKey[]>([]);
  const [auto, setAuto] = useState(false);
  const waiting = GROUPS.filter((g) => !seated.includes(g.key));
  const done = waiting.length === 0;
  useDone(done, onDone);

  const seat = (key: GroupKey) => setSeated((s) => (s.includes(key) ? s : [...s, key]));
  const next = waiting[0]?.key;
  useEffect(() => {
    if (!auto) return;
    if (!next) return setAuto(false);
    const timer = setTimeout(() => seat(next), 380);
    return () => clearTimeout(timer);
  }, [auto, next]);
  const seatAll = () => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
      return setSeated(GROUPS.map((g) => g.key));
    setAuto(true);
  };

  const colorOf = (table: number, i: number): string | null => {
    if (table < 2) return '#a0703f';
    const g = GROUPS.find((x) => x.table === table && i >= x.from && i < x.from + x.n);
    return g && seated.includes(g.key) ? g.color : null;
  };
  return (
    <DemoFrame
      name={name}
      done={done}
      running={auto}
      status={done ? D.done : plural(D.waiting, waiting.length, { n: number(waiting.length) })}
      runLabel={U.seating.run}
      onRun={seatAll}
      onReset={() => setSeated([])}
    >
      <svg viewBox="0 0 640 372" aria-hidden className="block w-full rounded-[14px] bg-brand-soft">
        <g className="fill-surface stroke-brand-line">
          <rect x="220" y="14" width="200" height="34" rx="8" />
          <rect x="245" y="58" width="150" height="38" rx="8" strokeDasharray="5 4" />
        </g>
        <g className="fill-brand-deep" fontSize="15" fontWeight="600" textAnchor="middle">
          <text x="320" y="36">
            {D.stage}
          </text>
          <text x="320" y="82">
            {D.floor}
          </text>
        </g>
        {TABLES.map((table, ti) => {
          const seats = Array.from({ length: SEATS }, (_, i) => colorOf(ti, i));
          const taken = seats.filter(Boolean).length;
          return (
            <g key={ti} transform={`translate(${table.x} ${table.y})`}>
              {seats.map((color, i) => {
                const a = (i / SEATS) * Math.PI * 2 - Math.PI / 2;
                const at = { cx: Math.round(Math.cos(a) * 52), cy: Math.round(Math.sin(a) * 52) };
                return (
                  <g key={i}>
                    <circle {...at} r="9" className="fill-surface stroke-line-strong" strokeWidth="1.5" />
                    {color ? (
                      <circle
                        {...at}
                        r="10"
                        fill={color}
                        className="upsell-pop"
                        style={{ animationDelay: `${(i % 4) * 45}ms` }}
                      />
                    ) : null}
                  </g>
                );
              })}
              <circle
                r="36"
                className={cn('fill-surface', taken === SEATS ? 'stroke-success' : 'stroke-line-strong')}
                strokeWidth={taken === SEATS ? 2.5 : 1.5}
              />
              <g className="fill-ink" textAnchor="middle">
                <text y="-2" fontSize="13" fontWeight="600">
                  {fmt(D.table, { n: number(ti + 1) })}
                </text>
                <text y="16" fontSize="14" className="fill-muted">
                  {`${taken}/${SEATS}`}
                </text>
              </g>
            </g>
          );
        })}
      </svg>
      {/* the row keeps its height as it empties, so nothing under it jumps; on a phone it goes once empty,
          and the upgrade comes up onto the screen */}
      <ul
        className={cn(
          'mt-3 flex min-h-[80px] flex-wrap content-start gap-2',
          done ? 'max-sm:hidden' : 'max-sm:min-h-[128px]',
        )}
      >
        {waiting.map((g) => (
          <li key={g.key}>
            <button
              type="button"
              onClick={() => seat(g.key)}
              aria-label={fmt(D.seat, { name: D.groups[g.key], n: number(g.n) })}
              className="inline-flex h-9 items-center gap-2 rounded-full border border-line bg-surface px-3 text-[13px] font-semibold shadow-sm transition-colors hover:border-brand hover:bg-brand-soft"
            >
              <span aria-hidden className="size-2.5 rounded-full" style={{ background: g.color }} />
              {D.groups[g.key]}
              <span className="text-muted">{number(g.n)}</span>
            </button>
          </li>
        ))}
      </ul>
    </DemoFrame>
  );
}
