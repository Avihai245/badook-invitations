'use client';

import { useId, useState } from 'react';
import { Input } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { DemoFrame, useDone, useSteps, type DemoProps } from './frame';
import { MiniInvitation } from './MiniInvitation';

/** The host writes names, and an invitation with them comes together line by line. Nothing leaves the page. */
export function CreateDemo({ name, date: eventDate, onDone }: DemoProps) {
  const { t, fmt, date } = useUi();
  const U = t.billing.aiUpsell;
  const D = U.demo.create;
  const [typed, setTyped] = useState('');
  const { step, running, run, reset } = useSteps(4, 480);
  const done = step === 4;
  useDone(done, onDone);
  const field = useId();
  const who = typed.trim() || (name === U.yourEvent ? D.namesExample : name);
  const when = date(eventDate);
  return (
    <DemoFrame
      name={U.yourEvent}
      done={done}
      running={running}
      status={done ? fmt(D.done, { name: who }) : null}
      runLabel={U.create.run}
      onRun={run}
      onReset={reset}
    >
      <div className="grid items-center gap-4 sm:grid-cols-[1fr_auto]">
        <div>
          <label htmlFor={field} className="text-[13px] font-semibold">
            {D.names}
          </label>
          <Input
            id={field}
            className="mt-1"
            value={typed}
            maxLength={40}
            autoComplete="off"
            placeholder={D.namesExample}
            onChange={(e) => setTyped(e.target.value)}
          />
          <p className="mt-3 rounded-[14px] bg-subtle px-3 py-2.5 text-[13.5px] leading-relaxed">
            {fmt(D.prompt, { name: who, date: when })}
          </p>
        </div>
        <MiniInvitation opening={U.demo.edit.opening} name={who} date={when} place={D.place} shown={step} />
      </div>
    </DemoFrame>
  );
}
