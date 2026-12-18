'use client';

import { Check, X } from 'lucide-react';
import { useId, useState } from 'react';
import { Button, cn, Hint, Input, Select } from '@/components/app';
import { useAdminUi } from '../AdminUi.client';
import { useQueryUpdater } from './query';

/**
 * A list filter as a native select, labelled; it writes its parameter into the address. It stays
 * usable while the list reads again: a control that turned disabled would drop the keyboard's focus.
 */
export function FilterSelect({
  label,
  param,
  value,
  options,
  anyLabel,
  testId,
  className,
}: {
  label: string;
  param: string;
  value: string | undefined;
  options: readonly { value: string; label: string }[];
  /** the "all" choice (none: a value is always chosen) */
  anyLabel?: string;
  testId?: string;
  className?: string;
}) {
  const { set } = useQueryUpdater();
  const id = useId();
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <label htmlFor={id} className="text-[12px] font-semibold text-muted">
        {label}
      </label>
      <Select
        id={id}
        value={value ?? ''}
        data-testid={testId}
        onChange={(e) => set({ [param]: e.target.value || null })}
        className="h-9 text-[13.5px]"
      >
        {anyLabel !== undefined ? <option value="">{anyLabel}</option> : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    </div>
  );
}

/**
 * A date a filter can use: a whole one, with a 4-digit year. Typing a year into a date field makes a
 * value of each digit on the way (0002, 0020, 0202, 2026) — filtering by those would empty the list.
 */
export const wholeDate = (value: string) => /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value);

/**
 * A date filter (YYYY-MM-DD), labelled; it writes its parameter into the address once the date is
 * whole (picked, or typed to its year's last digit), and an emptied field on leaving it or on Enter.
 * A date left half typed goes back to the one in force.
 */
export function FilterDate({
  label,
  param,
  value,
  min,
  max,
  testId,
}: {
  label: string;
  param: string;
  value: string | undefined;
  min?: string;
  max?: string;
  testId?: string;
}) {
  const { set } = useQueryUpdater();
  const id = useId();
  const applied = value ?? '';
  // what the field holds while it is typed in; the address (another filter, back) resets it
  const [draft, setDraft] = useState(applied);
  const [seen, setSeen] = useState(applied);
  if (seen !== applied) {
    setSeen(applied);
    setDraft(applied);
  }
  const apply = (next: string) => {
    if (next !== applied) set({ [param]: next || null });
  };
  const settle = (input: HTMLInputElement) => {
    if (wholeDate(draft) || (draft === '' && !input.validity.badInput)) return apply(draft);
    setDraft(applied);
    // a half-typed field reads as '' — its segments stay on screen unless the value is set again
    input.value = applied;
  };
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-[12px] font-semibold text-muted">
        {label}
      </label>
      <Input
        id={id}
        type="date"
        value={draft}
        min={min}
        max={max}
        data-testid={testId}
        onChange={(e) => {
          setDraft(e.target.value);
          if (wholeDate(e.target.value)) apply(e.target.value);
        }}
        onBlur={(e) => settle(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') settle(e.currentTarget);
        }}
        className="h-9 text-[13.5px]"
      />
    </div>
  );
}

/** A yes/no filter as a toggle button (aria-pressed); on: the parameter is '1'. */
export function FilterToggle({
  label,
  help,
  param,
  on,
  testId,
}: {
  label: string;
  help: string;
  param: string;
  on: boolean;
  testId?: string;
}) {
  const { set } = useQueryUpdater();
  return (
    <Hint text={help}>
      <button
        type="button"
        aria-pressed={on}
        data-testid={testId}
        onClick={() => set({ [param]: on ? null : '1' })}
        className={cn(
          'inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors',
          on ? 'border-ink bg-inverse text-white' : 'border-line bg-surface text-ink hover:bg-subtle',
        )}
      >
        {on ? <Check aria-hidden className="size-3.5" /> : null}
        {label}
      </button>
    </Hint>
  );
}

/** Clears the list's filters (shown only when there are any). */
export function ClearFilters({ params, active }: { params: readonly string[]; active: boolean }) {
  const { t } = useAdminUi();
  const { set } = useQueryUpdater();
  if (!active) return null;
  return (
    <Hint text={t.kit.clearFiltersHelp}>
      <Button
        variant="ghost"
        size="sm"
        icon={<X />}
        onClick={() => set(Object.fromEntries(params.map((p) => [p, null])))}
      >
        {t.kit.clearFilters}
      </Button>
    </Hint>
  );
}
