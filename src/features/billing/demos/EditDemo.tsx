'use client';

import { Check } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { DemoFrame, useDone, type DemoProps } from './frame';
import { MiniInvitation } from './MiniInvitation';

const ASKS = ['opening', 'time', 'green'] as const;
type Ask = (typeof ASKS)[number];

/** Three sentences to try, each changing the small invitation at once, and one undo for all of them. */
export function EditDemo({ name, date: eventDate, onDone }: DemoProps) {
  const { t, fmt, date } = useUi();
  const U = t.billing.aiUpsell;
  const D = U.demo.edit;
  const [made, setMade] = useState<readonly Ask[]>([]);
  useDone(made.length > 0, onDone);
  const next = ASKS.find((a) => !made.includes(a));
  const make = (a: Ask) => setMade((m) => (m.includes(a) ? m : [...m, a]));
  return (
    <DemoFrame
      name={name}
      done={!next}
      running={false}
      status={made.length ? D.changed : null}
      runLabel={next === 'opening' || !next ? U.edit.run : D.asks[next]}
      onRun={() => next && make(next)}
      onReset={() => setMade([])}
    >
      <div className="grid items-center gap-4 sm:grid-cols-[1fr_auto]">
        <div className="flex flex-col gap-2 max-sm:order-last">
          {ASKS.map((a) => (
            <button
              key={a}
              type="button"
              aria-pressed={made.includes(a)}
              onClick={() => make(a)}
              className={cn(
                'flex min-h-11 items-center gap-2 rounded-[14px] border px-3 py-2 text-start text-[13.5px] font-semibold transition-colors',
                made.includes(a)
                  ? 'border-success-line bg-success-bg'
                  : 'border-line bg-surface shadow-sm hover:border-brand hover:bg-brand-soft',
              )}
            >
              <span className="flex-1">{D.asks[a]}</span>
              {made.includes(a) ? <Check aria-hidden className="size-4 text-success" /> : null}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setMade([])}
            className={cn(
              'self-start px-1 py-1 text-[13px] font-semibold text-muted underline hover:text-ink',
              made.length === 0 && 'invisible',
            )}
          >
            {D.undo}
          </button>
        </div>
        <MiniInvitation
          opening={made.includes('opening') ? D.openingAfter : D.opening}
          name={name === U.yourEvent ? U.demo.create.namesExample : name}
          date={date(eventDate)}
          place={fmt(D.place, { time: made.includes('time') ? '20:00' : '19:00' })}
          green={made.includes('green')}
        />
      </div>
    </DemoFrame>
  );
}
