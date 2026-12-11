'use client';

import { CircleAlert, CircleCheck, LoaderCircle, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button, Dialog } from '@/components/app';
import { hostApi } from '@/features/invitations/app/api';
import { useUi } from '@/lib/i18n/client';
import { applyArrange, type ArrangeAnswer, type ArrangeLine } from '../arrange';
import { LIMITS, newId, type Plan, type UnitInfo } from '../model';

const MAX_NAMES = 6;

/**
 * "Change it in words" (arrange.ts, feature `seating_auto`): the host writes what to change on the
 * plan — add tables, name them, seat a family, clear a table — the model reads it, and the dialog
 * shows exactly what would happen on the plan as it is now, in the screen's own words. Nothing
 * changes until the host approves; then it is one step that "undo" takes back.
 */
export function ArrangeDialog({
  id,
  plan,
  units,
  names,
  whenSaved,
  onApply,
  onAuto,
  onClose,
}: {
  id: string;
  plan: Plan;
  units: readonly UnitInfo[];
  names: ReadonlyMap<string, string>;
  /** the model reads the stored plan: the last change is saved first */
  whenSaved(): Promise<void>;
  /** the host approved: make these changes (`done` of them) */
  onApply(answer: ArrangeAnswer, done: number): void;
  /** the host asked to seat everyone: the automatic seating */
  onAuto(): void;
  onClose(): void;
}) {
  const { t, fmt, plural, locale } = useUi();
  const s = t.seating;
  const A = s.arrange;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<ArrangeAnswer | null>(null);

  // what the answer does to the plan as it is right now
  const preview = useMemo(
    () => (answer ? applyArrange(plan, units, answer, newId) : null),
    [answer, plan, units],
  );
  const will = preview?.lines.filter((l) => l.ok) ?? [];
  const wont = preview?.lines.filter((l) => !l.ok) ?? [];

  const join = (list: string[]) =>
    new Intl.ListFormat(locale === 'he' ? 'he' : 'en', { type: 'conjunction' }).format(list);
  const people = (ids: string[]) => {
    const shown = ids.slice(0, MAX_NAMES).map((u) => names.get(u) ?? '?');
    return ids.length > MAX_NAMES
      ? fmt(A.lines.andMore, { names: shown.join(', '), n: ids.length - MAX_NAMES })
      : join(shown);
  };

  const say = (line: ArrangeLine): string => {
    const L = A.lines;
    switch (line.kind) {
      case 'added':
        if (!line.ok) return fmt(L.addedLimit, { max: LIMITS.tables });
        return (
          plural(L.added, line.numbers.length, {
            numbers: line.numbers.join(', '),
            shape: s.toolbar.shapes[line.shape],
            seats: line.seats,
          }) + (line.name ? fmt(L.named, { name: line.name }) : '')
        );
      case 'edited': {
        if (!line.ok)
          return line.reason === 'no_table'
            ? fmt(L.noTable, { table: line.table })
            : line.reason === 'number_taken'
              ? fmt(L.numberTaken, { table: line.table, number: line.value ?? '' })
              : fmt(L.belowSeated, { table: line.table, seated: line.value ?? '' });
        const parts: string[] = [];
        if (line.name !== undefined) parts.push(line.name ? fmt(L.name, { name: line.name }) : L.nameRemoved);
        if (line.seats !== undefined) parts.push(fmt(L.seats, { seats: line.seats }));
        if (line.shape !== undefined) parts.push(fmt(L.shape, { shape: s.toolbar.shapes[line.shape] }));
        if (line.newNumber !== undefined) parts.push(fmt(L.number, { number: line.newNumber }));
        if (line.accessible !== undefined) parts.push(line.accessible ? L.accessible : L.notAccessible);
        return fmt(L.edited, { table: line.table, changes: parts.join(' · ') });
      }
      case 'cleared':
        if (!line.ok) return fmt(line.reason === 'empty' ? L.emptyTable : L.noTable, { table: line.table });
        return plural(L.cleared, line.units, { table: line.table });
      case 'unseated':
        return fmt(L.unseated, { names: people(line.units) });
      case 'seated':
        if (line.ok) return fmt(L.seated, { table: line.table, names: people(line.units) });
        return line.reason === 'no_table'
          ? fmt(L.seatNoTable, { name: names.get(line.unit) ?? '?', table: line.table })
          : line.reason === 'full'
            ? fmt(L.seatFull, {
                name: names.get(line.unit) ?? '?',
                table: line.table,
                needed: line.needed ?? '',
                free: line.free ?? 0,
              })
            : fmt(L.seatDeclined, { name: names.get(line.unit) ?? '?' });
      case 'removed':
        if (!line.ok) return fmt(L.noTable, { table: line.table });
        return line.units
          ? plural(L.removedSeated, line.units, { table: line.table })
          : fmt(L.removed, { table: line.table });
      case 'rules':
        return plural(L.rules, line.count);
      case 'wishes':
        return plural(L.wishes, line.count);
    }
  };

  const ask = async () => {
    setBusy(true);
    setError(null);
    setAnswer(null);
    await whenSaved();
    const res = await hostApi<{ answer?: ArrangeAnswer; code?: string }>(
      `/api/invitations/${id}/seating/arrange`,
      { method: 'POST', body: { text, locale } },
    );
    setBusy(false);
    if (res.ok && res.body?.answer) {
      setAnswer(res.body.answer);
      return;
    }
    const code = res.body?.code;
    setError(
      code === 'not_understood' || code === 'refused'
        ? A.errors.not_understood
        : code === 'rate_limited'
          ? A.errors.rate_limited
          : A.errors.failed,
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title={A.title}
      description={A.subtitle}
      closeLabel={t.common.close}
      keepOnOutside
      footer={
        answer ? (
          <>
            <Button variant="ghost" onClick={() => setAnswer(null)} data-testid="arrange-back">
              {A.back}
            </Button>
            {will.length ? (
              <Button
                icon={<CircleCheck />}
                onClick={() => onApply(answer, will.length)}
                data-testid="arrange-apply"
              >
                {plural(A.apply, will.length)}
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              {t.common.cancel}
            </Button>
            <Button
              icon={busy ? <LoaderCircle className="motion-safe:animate-spin" /> : <Sparkles />}
              disabled={busy || text.trim().length < 3}
              onClick={ask}
              data-testid="arrange-ask"
            >
              {busy ? A.asking : A.ask}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3" data-testid="arrange-dialog">
        {answer ? (
          <div className="flex flex-col gap-3" data-testid="arrange-preview">
            <p className="rounded-btn bg-subtle px-3 py-2 text-[13px] text-muted">
              <bdi>{text}</bdi>
            </p>
            {answer.reply ? <p className="text-[14px]">{answer.reply}</p> : null}
            {will.length ? (
              <div className="flex flex-col gap-1.5">
                <p className="text-[13px] font-bold">{A.willTitle}</p>
                <ul className="flex flex-col gap-1">
                  {will.map((line, i) => (
                    <li
                      key={i}
                      className="flex items-start gap-2 rounded-btn bg-success-bg/60 px-2.5 py-1.5 text-[13.5px]"
                    >
                      <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
                      <span className="min-w-0">{say(line)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-[13.5px] font-semibold">{A.nothing}</p>
            )}
            {wont.length ? (
              <div className="flex flex-col gap-1.5">
                <p className="text-[13px] font-bold">{A.wontTitle}</p>
                <ul className="flex flex-col gap-1">
                  {wont.map((line, i) => (
                    <li
                      key={i}
                      className="flex items-start gap-2 rounded-btn bg-warning-bg/60 px-2.5 py-1.5 text-[13.5px]"
                    >
                      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
                      <span className="min-w-0">{say(line)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {answer.unclear.length ? (
              <p className="text-[13px] text-warning">
                {fmt(A.unclear, { list: join(answer.unclear.map((q) => `"${q}"`)) })}
              </p>
            ) : null}
            {answer.auto ? (
              <div className="flex flex-wrap items-center gap-2 rounded-btn border border-brand-line bg-brand-soft/40 px-3 py-2 text-[13px]">
                <span className="min-w-0 flex-1">{A.autoOffer}</span>
                <Button size="sm" variant="secondary" icon={<Sparkles />} onClick={onAuto}>
                  {A.autoGo}
                </Button>
              </div>
            ) : null}
            {will.length ? <p className="text-[12px] text-muted">{A.undoNote}</p> : null}
          </div>
        ) : (
          <>
            <label className="flex flex-col gap-1.5">
              <span className="sr-only">{A.title}</span>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={A.placeholder}
                rows={4}
                maxLength={800}
                autoFocus
                disabled={busy}
                data-testid="arrange-text"
                className="w-full resize-y rounded-btn border border-line bg-surface px-3 py-2 text-[16px] outline-none focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/30 sm:text-[14px]"
              />
            </label>
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] font-semibold text-muted">{A.examplesLabel}</span>
              <div className="flex flex-wrap gap-1.5">
                {A.examples.map((example) => (
                  <button
                    key={example}
                    type="button"
                    disabled={busy}
                    onClick={() => setText(example)}
                    className="rounded-full border border-line bg-surface px-3 py-1.5 text-start text-[12.5px] hover:bg-subtle"
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-[12px] leading-snug text-muted">{A.privacy}</p>
            {error ? (
              <p role="alert" className="text-[13px] text-danger">
                {error}
              </p>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  );
}
