'use client';

import { CircleAlert, CircleCheck, LoaderCircle, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button, Dialog } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { hostApi } from '../app/api';
import { applyEdits, type EditAnswer, type EditContext, type EditResult } from '../assist/edits';
import { ASSIST_TEXT_MAX } from '../assist/limits';
import type { Locale } from '../contracts/types';
import { useEditor } from './state/EditorProvider';
import { useFlush } from './state/flush';

/** The longest piece of a new text the list of changes shows. */
const SNIPPET = 220;

/**
 * "Change it in words" (assist/edits.ts): the host writes what to change on the invitation — a text
 * rewritten, a section added or hidden, a time, the colours — the model answers the changes as data,
 * and the dialog shows what they do to the invitation as it is now, each in the host's language.
 * Nothing changes until the host approves; then it is one step that "undo" takes back.
 */
export function AssistDialog({
  onApplied,
  onClose,
}: {
  /** the host approved: the changes are in the document (one undo step) */
  onApplied(result: EditResult): void;
  onClose(): void;
}) {
  const { doc, template, defaults, features, meta, locale, apply } = useEditor();
  const flush = useFlush();
  const { t, fmt, plural, locale: ui } = useUi();
  const A = t.editor.assist;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{ answer: EditAnswer; locale: Locale } | null>(null);

  const ctx: EditContext = useMemo(
    () => ({ template, defaults, liveGallery: features.liveGallery }),
    [template, defaults, features.liveGallery],
  );
  // what the answer does to the invitation as it is right now
  const preview = useMemo(
    () => (answer ? applyEdits(doc, ctx, answer.answer, answer.locale) : null),
    [answer, doc, ctx],
  );
  const rows = preview?.lines.map((line, i) => ({ line, op: answer!.answer.ops[i] })) ?? [];
  const will = rows.filter((r) => r.line.ok);
  const wont = rows.filter((r) => !r.line.ok);

  const join = (list: string[]) =>
    new Intl.ListFormat(ui === 'he' ? 'he' : 'en', { type: 'conjunction' }).format(list);

  const ask = async () => {
    setBusy(true);
    setError(null);
    setAnswer(null);
    // the model reads the stored draft: the last keystrokes are saved first
    await flush();
    const res = await hostApi<{ answer?: EditAnswer; locale?: Locale; code?: string }>(
      `/api/invitations/${meta.id}/assist`,
      { method: 'POST', body: { text, locale } },
    );
    setBusy(false);
    if (res.ok && res.body?.answer) {
      setAnswer({ answer: res.body.answer, locale: res.body.locale ?? locale });
      return;
    }
    const code = res.body?.code;
    setError(
      code === 'not_understood' || code === 'refused'
        ? A.errors.not_understood
        : code === 'rate_limited'
          ? A.errors.rate_limited
          : code === 'ai_unavailable'
            ? A.errors.unavailable
            : A.errors.failed,
    );
  };

  const approve = () => {
    if (!answer || !preview?.done) return;
    // on the document as it is at that moment — the same checks, one undo step
    apply((d) => applyEdits(d, ctx, answer.answer, answer.locale).doc, null);
    onApplied(preview);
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
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              {t.common.cancel}
            </Button>
            <Button
              icon={busy ? <LoaderCircle className="motion-safe:animate-spin" /> : <Sparkles />}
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
          <div className="flex flex-col gap-3" data-testid="assist-preview">
            <p className="rounded-btn bg-subtle px-3 py-2 text-[13px] text-muted">
              <bdi>{text}</bdi>
            </p>
            {answer.answer.reply ? <p className="text-[14px]">{answer.answer.reply}</p> : null}
            {will.length ? (
              <div className="flex flex-col gap-1.5">
                <p className="text-[13px] font-bold">{A.willTitle}</p>
                <ul className="flex flex-col gap-1">
                  {will.map(({ line, op }, i) => {
                    const fresh =
                      op?.op === 'set' && typeof op.value === 'string' && op.value.length > 24
                        ? op.value
                        : null;
                    return (
                      <li
                        key={i}
                        className="flex items-start gap-2 rounded-btn bg-success-bg/60 px-2.5 py-1.5 text-[13.5px]"
                      >
                        <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
                        <span className="min-w-0">
                          {line.note || A.ops[line.op]}
                          {fresh ? (
                            <span className="mt-1 block whitespace-pre-line text-[12.5px] text-muted">
                              <span className="sr-only">{A.newText} </span>
                              <bdi>
                                {fresh.length > SNIPPET ? `${fresh.slice(0, SNIPPET).trimEnd()}…` : fresh}
                              </bdi>
                            </span>
                          ) : null}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : (
              <p className="text-[13.5px] font-semibold">{A.nothing}</p>
            )}
            {wont.length ? (
              <div className="flex flex-col gap-1.5">
                <p className="text-[13px] font-bold">{A.wontTitle}</p>
                <ul className="flex flex-col gap-1">
                  {wont.map(({ line }, i) => (
                    <li
                      key={i}
                      className="flex items-start gap-2 rounded-btn bg-warning-bg/60 px-2.5 py-1.5 text-[13.5px]"
                    >
                      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
                      <span className="min-w-0">
                        {line.note || A.ops[line.op]}
                        {!line.ok ? (
                          <span className="block text-[12.5px] text-muted">{A.reasons[line.reason]}</span>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {answer.answer.unclear.length ? (
              <p className="text-[13px] text-warning">
                {fmt(A.unclear, { list: join(answer.answer.unclear.map((q) => `"${q}"`)) })}
              </p>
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
                maxLength={ASSIST_TEXT_MAX}
                autoFocus
                disabled={busy}
                data-testid="assist-text"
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
