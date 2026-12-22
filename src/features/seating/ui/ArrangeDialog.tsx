'use client';

import { CircleAlert, CircleCheck, LoaderCircle, Sparkles, Trash2, Undo2, WandSparkles } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, Dialog } from '@/components/app';
import { hostApi } from '@/features/invitations/app/api';
import { useUi } from '@/lib/i18n/client';
import { ARRANGE_TEXT_MAX, applyArrange, type ArrangeAnswer } from '../arrange';
import { newId, type Plan, type UnitInfo } from '../model';
import { takesAway, useArrangeSay } from './arrange-lines';

/**
 * "Write what to change" (arrange.ts, feature `seating_auto`): the host writes what to change on the
 * plan — add tables, name them, seat a family, clear a table — the model reads it, and the dialog
 * shows exactly what would happen on the plan as it is now, in the screen's own words. Nothing
 * changes until the host approves; then it is one step that "undo" takes back.
 */
export function ArrangeDialog({
  id,
  plan,
  units,
  names,
  text,
  onText,
  whenSaved,
  onApply,
  onAuto,
  onClose,
}: {
  id: string;
  plan: Plan;
  units: readonly UnitInfo[];
  names: ReadonlyMap<string, string>;
  /** what the host wrote — kept by the screen, so closing the dialog doesn't lose it */
  text: string;
  onText(text: string): void;
  /** the model reads the stored plan: the last change is saved first (false: it couldn't be) */
  whenSaved(): Promise<boolean>;
  /** the host approved: make these changes — the screen closes the dialog once they are made */
  onApply(answer: ArrangeAnswer): void;
  /** the host asked to seat everyone: the automatic seating */
  onAuto(): void;
  onClose(): void;
}) {
  const { t, plural, locale } = useUi();
  const s = t.seating;
  const A = s.arrange;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<ArrangeAnswer | null>(null);
  /** the request on its way (null: none) — "cancel" stops it */
  const asking = useRef<AbortController | null>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const askButton = useRef<HTMLButtonElement>(null);
  const willId = useId();
  const wontId = useId();

  // closed from outside while a request is on its way: it is not waited for
  useEffect(() => () => asking.current?.abort(), []);

  // what the answer does to the plan as it is right now
  const preview = useMemo(
    () => (answer ? applyArrange(plan, units, answer, newId) : null),
    [answer, plan, units],
  );
  const will = preview?.lines.filter((l) => l.ok) ?? [];
  const wont = preview?.lines.filter((l) => !l.ok) ?? [];
  const unclear = answer?.unclear ?? [];

  const say = useArrangeSay(names);

  const ask = async () => {
    if (asking.current) return;
    const request = new AbortController();
    asking.current = request;
    // the button pressed is about to be disabled: the way out of the wait gets the focus (and Esc)
    cancelButton.current?.focus();
    setBusy(true);
    setError(null);
    setAnswer(null);
    try {
      // the model reads what is stored: a plan that can't be saved would be answered about as it was
      const stored = await whenSaved();
      if (request.signal.aborted) return;
      if (!stored) {
        setError(A.errors.unsaved);
        return;
      }
      const res = await hostApi<{ answer?: ArrangeAnswer; code?: string }>(
        `/api/invitations/${id}/seating/arrange`,
        { method: 'POST', body: { text, locale }, signal: request.signal },
      );
      if (request.signal.aborted) return;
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
            : code === 'ai_slow'
              ? A.errors.slow
              : code === 'ai_unavailable'
                ? A.errors.unavailable
                : A.errors.failed,
      );
    } catch (err) {
      // stopped by the host: back at the form, nothing to say
      if (!(err instanceof DOMException && err.name === 'AbortError')) setError(A.errors.failed);
    } finally {
      // a request that was stopped has already given the form back (and a newer one may be waiting)
      if (asking.current === request) {
        asking.current = null;
        setBusy(false);
      }
    }
  };

  /** "cancel", the X and Esc: while waiting they stop the request and keep the form; else they close */
  const close = () => {
    const request = asking.current;
    if (!request) return onClose();
    asking.current = null;
    request.abort();
    setBusy(false);
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && close()}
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
              <Button icon={<CircleCheck />} onClick={() => onApply(answer)} data-testid="arrange-apply">
                {plural(A.apply, will.length)}
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <Button ref={cancelButton} variant="ghost" onClick={close} data-testid="arrange-cancel">
              {t.common.cancel}
            </Button>
            <Button
              ref={askButton}
              icon={busy ? <LoaderCircle className="motion-safe:animate-spin" /> : <WandSparkles />}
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
      <div data-testid="arrange-dialog">
        {/* there before the answer is, so a screen reader says the answer when it arrives */}
        <div aria-live="polite">
          {answer ? (
            <div className="flex flex-col gap-3" data-testid="arrange-preview">
              <p className="rounded-btn bg-subtle px-3 py-2 text-[13px] text-muted">
                <bdi>{text}</bdi>
              </p>
              {/* only the screen's own lines say what will happen: the model's sentence about it
                  (answer.reply) once said "done" for a change that wasn't there, so it isn't shown */}
              {will.length ? (
                <div className="flex flex-col gap-1.5">
                  <p id={willId} className="text-[13px] font-bold">
                    {A.willTitle}
                  </p>
                  <ul aria-labelledby={willId} className="flex flex-col gap-1">
                    {will.map((line, i) => {
                      const away = takesAway(line);
                      const Icon = !away ? CircleCheck : line.kind === 'removed' ? Trash2 : Undo2;
                      return (
                        <li
                          key={i}
                          className={
                            'flex items-start gap-2 rounded-btn px-2.5 py-1.5 text-[13.5px] ' +
                            (away ? 'bg-subtle' : 'bg-success-bg/60')
                          }
                        >
                          <Icon
                            aria-hidden
                            className={'mt-0.5 size-4 shrink-0 ' + (away ? 'text-muted' : 'text-success')}
                          />
                          <span className="min-w-0">{say(line)}</span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : answer.auto ? null : (
                <p className="text-[13.5px] font-semibold">{A.nothing}</p>
              )}
              {wont.length || unclear.length ? (
                <div className="flex flex-col gap-1.5">
                  <p id={wontId} className="text-[13px] font-bold">
                    {A.wontTitle}
                  </p>
                  <ul aria-labelledby={wontId} className="flex flex-col gap-1">
                    {wont.map((line, i) => (
                      <li
                        key={i}
                        className="flex items-start gap-2 rounded-btn bg-warning-bg/60 px-2.5 py-1.5 text-[13.5px]"
                      >
                        <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
                        <span className="min-w-0">{say(line)}</span>
                      </li>
                    ))}
                    {/* what the model could not read, in the host's own words */}
                    {unclear.map((words, i) => (
                      <li
                        key={`unclear-${i}`}
                        className="flex items-start gap-2 rounded-btn bg-warning-bg/60 px-2.5 py-1.5 text-[13.5px]"
                      >
                        <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
                        <span className="flex min-w-0 flex-col">
                          <bdi>{words}</bdi>
                          <span className="text-[12px] text-muted">{A.unclearRow}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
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
          ) : null}
        </div>
        {answer ? null : (
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="sr-only">{A.title}</span>
              <textarea
                value={text}
                onChange={(e) => onText(e.target.value)}
                placeholder={A.placeholder}
                rows={4}
                maxLength={ARRANGE_TEXT_MAX}
                autoFocus
                disabled={busy}
                data-testid="arrange-text"
                className="w-full resize-y rounded-btn border border-line bg-surface px-3 py-2 text-[16px] outline-none focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/30 sm:text-[14px]"
              />
            </label>
            {/* ideas while the field is empty: once something is written, a phone's screen is for it */}
            {text.trim() === '' ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] font-semibold text-muted">{A.examplesLabel}</span>
                <div className="flex flex-wrap gap-1.5">
                  {A.examples.map((example) => (
                    <button
                      key={example}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        onText(example);
                        // the ideas step aside now: on to the button that shows what will change
                        requestAnimationFrame(() => askButton.current?.focus());
                      }}
                      className="min-h-10 rounded-full border border-line bg-surface px-3.5 text-start text-[13px] hover:bg-subtle disabled:opacity-50"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <p className="text-[12px] leading-snug text-muted">{A.privacy}</p>
              {/* always there, so a screen reader says the wait when it starts */}
              <p role="status" className="text-[13px] font-semibold" data-testid="arrange-waiting">
                {busy ? `${A.asking} ${A.waiting}` : null}
              </p>
            </div>
            {error ? (
              <p role="alert" className="text-[13px] text-danger">
                {error}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </Dialog>
  );
}
