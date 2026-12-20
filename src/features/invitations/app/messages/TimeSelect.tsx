'use client';

import { useId } from 'react';
import { Select } from '@/components/app';

const pad = (n: number) => String(n).padStart(2, '0');
const HOURS = Array.from({ length: 24 }, (_, h) => pad(h));

/**
 * A time of day as two lists, hours 00-23 and minutes, in the 24-hour clock used in Israel.
 * Replaces the browser's own time field for WhatsApp scheduling: that field shows AM/PM in an
 * English browser and, in a host's browser, could show one time while the page kept another
 * (a send scheduled for the suggested hour instead of the one picked). A list sends what it shows.
 * `value` and `onChange` are "HH:mm".
 */
export function TimeSelect({
  value,
  onChange,
  step = 5,
  hoursLabel,
  minutesLabel,
  testId,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Minutes between the choices; a current value off the step stays in the list. */
  step?: number;
  hoursLabel: string;
  minutesLabel: string;
  testId?: string;
}) {
  const minutesId = useId();
  const [hh = '00', mm = '00'] = value.split(':');
  const minutes = Array.from({ length: Math.ceil(60 / step) }, (_, i) => pad(i * step));
  if (!minutes.includes(mm)) {
    minutes.push(mm);
    minutes.sort();
  }
  return (
    <div dir="ltr" className="inline-flex items-center gap-1.5" data-testid={testId}>
      <Select
        value={hh}
        aria-label={hoursLabel}
        onChange={(ev) => onChange(`${ev.target.value}:${mm}`)}
        wrapperClassName="w-[76px]"
        className="tabular-nums"
        data-testid={testId ? `${testId}-hours` : undefined}
      >
        {HOURS.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </Select>
      <span aria-hidden className="text-[15px] font-bold">
        :
      </span>
      <Select
        id={minutesId}
        value={mm}
        aria-label={minutesLabel}
        onChange={(ev) => onChange(`${hh}:${ev.target.value}`)}
        wrapperClassName="w-[76px]"
        className="tabular-nums"
        data-testid={testId ? `${testId}-minutes` : undefined}
      >
        {minutes.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </Select>
    </div>
  );
}
