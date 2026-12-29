'use client';

import { CircleCheck, LoaderCircle, WandSparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dialog } from '@/components/app';
import { AiUpsellDialog } from '@/features/billing/AiUpsell.client';
import { hostsLine } from '@/features/invitations/lib/text';
import { planRefusal } from '@/features/flags/features';
import { useUi } from '@/lib/i18n/client';
import { hostApi } from '../app/api';
import { applyEdits, type EditAnswer, type EditContext, type EditResult } from '../assist/edits';
import { ASSIST_TEXT_MAX } from '../assist/limits';
import type { Locale } from '../contracts/types';
import { useEditPreview } from './assist-rows';
import { useEditor } from './state/EditorProvider';
import { useFlush } from './state/flush';

/**
 * "Write what to change" (assist/edits.ts): the host writes what to change on the invitation — a text
 * rewritten, a section added or hidden, a time, the colours — the model answers the changes as data,
 * and the dialog shows what they do to the invitation as it is now: where, what, and the new value
 * itself. Nothing changes until the host approves; then it is one step that "undo" takes back.
 */
export function AssistDialog({
  text,
  onText,
  onApplied,
  onClose,
}: {
  /** what the host wrote — kept by the editor, so closing the dialog doesn't lose it */
  text: string;
  onText(text: string): void;
  /** the host approved: the changes are in the document (one undo step); `where` names what changed */
  onApplied(result: EditResult, where: string[]): void;
  onClose(): void;
}) {
  const { doc, template, defaults, features, meta, locale, apply } = useEditor();
  const flush = useFlush();
  const { t, plural, locale: ui } = useUi();
  const e = t.editor;
  const A = e.assist;
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{ answer: EditAnswer; locale: Locale } | null>(null);
  const request = useRef<AbortController | null>(null);
  const list = useRef<HTMLDivElement>(null);
  // the dialog opens from an event (the bar, a shortcut), not a trigger: focus goes back to what had it
  const opener = useRef<HTMLElement | null>(
    typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null),
  );

  const ctx: EditContext = useMemo(
    () => ({
      template,
      defaults,
      liveGallery: !!features.liveGallery,
      cinematic: !!features.cinematic,
    }),
    [template, defaults, features.liveGallery, features.cinematic],
  );
  // what the answer does to the invitation as it is right now
  const { preview, will, wont, unclear, places, row, unclearRow } = useEditPreview(doc, ctx, answer);

  // the answer is read out, and the keyboard is on it
  useEffect(() => {
    if (answer) list.current?.focus();
  }, [answer]);
  // a request still on its way when the dialog goes is nobody's
  useEffect(() => () => request.current?.abort(), []);

  const ask = async () => {
    const control = new AbortController();
    request.current = control;
    setBusy(true);
    setError(null);
    setAnswer(null);
    try {
      // the model reads the stored draft: the last keystrokes are saved first
      if (!(await flush())) {
        if (!control.signal.aborted) setError(A.errors.unsaved);
        return;
      }
      if (control.signal.aborted) return;
      const res = await hostApi<{ answer?: EditAnswer; locale?: Locale; code?: string }>(
        `/api/invitations/${meta.id}/assist`,
        { method: 'POST', body: { text, locale, ui }, signal: control.signal },
      );
      if (control.signal.aborted) return;
      if (res.ok && res.body?.answer) {
        setAnswer({ answer: res.body.answer, locale: res.body.locale ?? locale });
        return;
      }
      // the plan ended while the editor was open
      if (planRefusal(res.status, res.body, 'pro')) return setLocked(true);
      const code = res.body?.code;
      setError(
        code === 'not_understood' || code === 'refused'
          ? A.errors.not_understood
          : code === 'rate_limited'
            ? A.errors.rate_limited
            : code === 'ai_unavailable'
              ? A.errors.unavailable
              : code === 'ai_slow' || res.status === 504
                ? A.errors.slow
                : code === 'too_large'
                  ? A.errors.tooLarge
                  : A.errors.failed,
      );
    } catch {
      // cancelled: nothing to say
    } finally {
      if (request.current === control) {
        request.current = null;
        setBusy(false);
      }
    }
  };

  /** Stops waiting (the words stay where they were written). */
  const stop = () => {
    request.current?.abort();
    request.current = null;
    setBusy(false);
  };

  const approve = () => {
    if (!answer || !preview?.done) return;
    const names = places();
    // on the document as it is at that moment — the same checks, one undo step
    apply((d) => applyEdits(d, ctx, answer.answer, answer.locale).doc, null);
    onApplied(preview, names);
  };

  if (locked)
    return (
      <AiUpsellDialog
        tool="edit"
        newTab
        onClose={onClose}
        event={{ name: hostsLine(doc.hosts, locale), date: doc.event.date }}
      />
    );
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (o) return;
        stop();
        onClose();
      }}
      title={A.title}
      description={A.subtitle}
      closeLabel={t.common.close}
      returnFocus={opener}
      keepOnOutside
      footer={
        answer ? (
          <>
            <Button variant="ghost" onClick={() => setAnswer(null)} data-testid="assist-back">
              {A.back}
            </Button>
            {will.length ? (
              <Button icon={<CircleCheck />} onClick={approve} data-testid="assist-apply">
                {plural(A.apply, will.length)}
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <Button
              variant="ghost"
              onClick={() => {
                if (busy) stop();
                else onClose();
              }}
              data-testid="assist-cancel"
            >
              {t.common.cancel}
            </Button>
            <Button
              icon={busy ? <LoaderCircle className="motion-safe:animate-spin" /> : <WandSparkles />}
              disabled={busy || text.trim().length < 3}
              onClick={ask}
              data-testid="assist-ask"
            >
              {busy ? A.asking : A.ask}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3" data-testid="assist-dialog">
        {answer ? (
          <div
            ref={list}
            tabIndex={-1}
            aria-live="polite"
            className="flex flex-col gap-3 outline-none"
            data-testid="assist-preview"
          >
            <p className="rounded-btn bg-subtle px-3 py-2 text-[13px] text-muted">
              <span className="sr-only">{A.asked} </span>
              <bdi>{text}</bdi>
            </p>
            {answer.answer.reply ? <p className="text-[14px]">{answer.answer.reply}</p> : null}
            {will.length ? (
              <div className="flex flex-col gap-1.5">
                <p className="text-[13px] font-bold">{A.willTitle}</p>
                <ul className="flex flex-col gap-1">{will.map((r, i) => row(r, i))}</ul>
              </div>
            ) : (
              <p className="text-[13.5px] font-semibold">{A.nothing}</p>
            )}
            {wont.length || unclear.length ? (
              <div className="flex flex-col gap-1.5">
                <p className="text-[13px] font-bold">{A.wontTitle}</p>
                <ul className="flex flex-col gap-1">
                  {wont.map((r, i) => row(r, i))}
                  {unclear.map((words, i) => unclearRow(words, `u${i}`))}
                </ul>
              </div>
            ) : null}
            {will.length ? <p className="text-[12px] text-muted">{A.undoNote}</p> : null}
          </div>
        ) : (
          <>
            <label className="flex flex-col gap-1.5">
              <span className="sr-only">{A.fieldLabel}</span>
              <textarea
                value={text}
                onChange={(ev) => onText(ev.target.value)}
                placeholder={A.placeholder}
                rows={4}
                maxLength={ASSIST_TEXT_MAX}
                autoFocus
                readOnly={busy}
                data-testid="assist-text"
                className="w-full resize-y rounded-btn border border-line bg-surface px-3 py-2 text-[16px] outline-none focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/30 sm:text-[14px]"
              />
            </label>
            {busy ? (
              <p role="status" className="flex items-center gap-2 text-[13px] text-muted">
                <LoaderCircle aria-hidden className="size-4 shrink-0 motion-safe:animate-spin" />
                <span>
                  {A.asking} {A.waiting}
                </span>
              </p>
            ) : !text.trim() ? (
              // a start for an empty page; once there are words of the host's own they are out of the way
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] font-semibold text-muted">{A.examplesLabel}</span>
                <div className="flex flex-wrap gap-2">
                  {A.examples.map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => onText(example)}
                      className="min-h-11 rounded-btn border border-line bg-surface px-3 py-2 text-start text-[13.5px] hover:bg-subtle"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {error ? (
              <p role="alert" className="text-[13px] text-danger">
                {error}
              </p>
            ) : null}
            <p className="text-[12px] leading-snug text-muted">{A.privacy}</p>
          </>
        )}
      </div>
    </Dialog>
  );
}
