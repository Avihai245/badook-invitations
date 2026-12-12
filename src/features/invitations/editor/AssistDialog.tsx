'use client';

import { CircleAlert, CircleCheck, LoaderCircle, Trash2, WandSparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Dialog } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { hostApi } from '../app/api';
import {
  applyEdits,
  editFields,
  type EditAnswer,
  type EditContext,
  type EditLine,
  type EditOp,
  type EditResult,
} from '../assist/edits';
import { ASSIST_TEXT_MAX } from '../assist/limits';
import type { Locale } from '../contracts/types';
import { sectionName } from './fields/fields';
import { useEditor } from './state/EditorProvider';
import { useFlush } from './state/flush';

/** The longest piece of a new text the list of changes shows. */
const SNIPPET = 220;
/** The most rows of a list a change shows before "and N more". */
const ROWS = 6;

const sectionIdIn = (path: string) => /^sections\.@([^.]+)/.exec(path)?.[1];
const cut = (text: string) => (text.length > SNIPPET ? `${text.slice(0, SNIPPET).trimEnd()}…` : text);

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
  const { t, fmt, plural, locale: ui } = useUi();
  const e = t.editor;
  const A = e.assist;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{ answer: EditAnswer; locale: Locale } | null>(null);
  const request = useRef<AbortController | null>(null);
  const list = useRef<HTMLDivElement>(null);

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
  const preview = useMemo(
    () => (answer ? applyEdits(doc, ctx, answer.answer, answer.locale) : null),
    [answer, doc, ctx],
  );
  const kinds = useMemo(
    () => (preview && answer ? editFields(preview.doc, answer.locale, ctx) : null),
    [preview, answer, ctx],
  );
  const rows = preview?.lines.map((line, i) => ({ line, op: answer!.answer.ops[i]! })) ?? [];
  const will = rows.filter((r) => r.line.ok);
  const wont = rows.filter((r) => !r.line.ok);
  const unclear = answer?.answer.unclear ?? [];

  // the answer is read out, and the keyboard is on it
  useEffect(() => {
    if (answer) list.current?.focus();
  }, [answer]);
  // a request still on its way when the dialog goes is nobody's
  useEffect(() => () => request.current?.abort(), []);

  /** The part of the invitation a change is in, by the name the editor's list gives it. */
  const where = (op: EditOp, line: EditLine): string | null => {
    const named = (id?: string) => {
      const section = preview?.doc.sections.find((s) => s.id === id) ?? doc.sections.find((s) => s.id === id);
      return section ? sectionName(section, e, answer?.locale ?? locale) : null;
    };
    switch (op.op) {
      case 'set': {
        if (op.path.startsWith('sections.')) return named(sectionIdIn(op.path));
        if (op.path.startsWith('event.')) return A.where.event;
        if (op.path.startsWith('hosts.')) return A.where.hosts;
        if (op.path.startsWith('cover.')) return e.names.cover;
        return null;
      }
      case 'add_section':
        return line.ok ? named(line.sectionId) : null;
      case 'remove_section':
      case 'move_section':
        return named(op.id);
      case 'add_items':
        return named(sectionIdIn(op.list));
      case 'remove_item':
        return named(sectionIdIn(op.path));
      case 'colours':
      case 'font':
        return A.where.design;
    }
  };

  /** The new value itself, so what is approved is what was read — not only the model's word for it. */
  const detail = (op: EditOp, line: EditLine): ReactNode => {
    if (op.op === 'set') {
      const kind = kinds?.get(op.path)?.kind;
      const v = op.value;
      if (typeof v === 'boolean')
        return op.path.endsWith('.enabled')
          ? v
            ? A.values.shown
            : A.values.hidden
          : v
            ? A.values.on
            : A.values.off;
      if (kind === 'choice') return null;
      if (v === null || v === '') return A.values.empty;
      if (kind === 'date' && typeof v === 'string') {
        const at = new Date(`${v}T12:00:00Z`);
        return Number.isNaN(at.getTime())
          ? v
          : new Intl.DateTimeFormat(ui === 'he' ? 'he-IL' : 'en-GB', {
              dateStyle: 'full',
              timeZone: 'UTC',
            }).format(at);
      }
      return <bdi className="whitespace-pre-line">{cut(String(v))}</bdi>;
    }
    if (op.op === 'add_items') {
      const shown = op.items.slice(0, ROWS);
      return (
        <>
          {line.ok && line.replaced ? (
            <span className="block font-semibold text-ink">{plural(A.values.replaces, line.replaced)}</span>
          ) : null}
          {shown.map((item, i) => {
            const [first, ...rest] = Object.values(item);
            return (
              <span key={i} className="block">
                <bdi className="font-semibold">{first || A.values.empty}</bdi>
                {rest.map((value, k) => (
                  <span key={k}>
                    {' · '}
                    <bdi>{value ? cut(value) : A.values.empty}</bdi>
                  </span>
                ))}
              </span>
            );
          })}
          {op.items.length > ROWS ? (
            <span className="block">{fmt(A.values.more, { n: op.items.length - ROWS })}</span>
          ) : null}
          {line.ok && line.dropped ? (
            <span className="block font-semibold text-ink">{plural(A.values.dropped, line.dropped)}</span>
          ) : null}
        </>
      );
    }
    if (op.op === 'colours')
      return (
        <span className="flex flex-wrap items-center gap-1.5">
          {Object.entries(op.values).map(([key, value]) => (
            <span key={key} className="inline-flex items-center gap-1">
              <span
                aria-hidden
                className="inline-block size-4 rounded-full border border-line"
                style={{ backgroundColor: value }}
              />
              <bdi dir="ltr">{value}</bdi>
            </span>
          ))}
        </span>
      );
    return null;
  };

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
    const names = [...new Set(will.map((r) => where(r.op, r.line)).filter((n): n is string => !!n))];
    // on the document as it is at that moment — the same checks, one undo step
    apply((d) => applyEdits(d, ctx, answer.answer, answer.locale).doc, null);
    onApplied(preview, names);
  };

  const row = (op: EditOp, line: EditLine, i: number) => {
    const name = where(op, line);
    const more = line.ok ? detail(op, line) : null;
    const gone = line.ok && (op.op === 'remove_section' || op.op === 'remove_item');
    return (
      <li
        key={i}
        className={
          !line.ok
            ? 'flex items-start gap-2 rounded-btn bg-warning-bg/60 px-2.5 py-1.5 text-[13.5px]'
            : gone
              ? 'flex items-start gap-2 rounded-btn bg-subtle px-2.5 py-1.5 text-[13.5px]'
              : 'flex items-start gap-2 rounded-btn bg-success-bg/60 px-2.5 py-1.5 text-[13.5px]'
        }
      >
        {!line.ok ? (
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        ) : gone ? (
          <Trash2 aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
        ) : (
          <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
        )}
        <span className="min-w-0">
          {name ? <b className="font-bold">{name}: </b> : null}
          {line.note || A.ops[line.op]}
          {more ? <span className="mt-0.5 block text-[12.5px] text-muted">{more}</span> : null}
          {!line.ok ? <span className="block text-[12.5px] text-muted">{A.reasons[line.reason]}</span> : null}
        </span>
      </li>
    );
  };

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
                <ul className="flex flex-col gap-1">{will.map(({ line, op }, i) => row(op, line, i))}</ul>
              </div>
            ) : (
              <p className="text-[13.5px] font-semibold">{A.nothing}</p>
            )}
            {wont.length || unclear.length ? (
              <div className="flex flex-col gap-1.5">
                <p className="text-[13px] font-bold">{A.wontTitle}</p>
                <ul className="flex flex-col gap-1">
                  {wont.map(({ line, op }, i) => row(op, line, i))}
                  {unclear.map((words, i) => (
                    <li
                      key={`u${i}`}
                      className="flex items-start gap-2 rounded-btn bg-warning-bg/60 px-2.5 py-1.5 text-[13.5px]"
                    >
                      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
                      <span className="min-w-0">
                        <bdi>“{words}”</bdi>
                        <span className="block text-[12.5px] text-muted">{A.unclearWhy}</span>
                      </span>
                    </li>
                  ))}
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
