'use client';

import { ArrowDown, CircleAlert, RotateCcw } from 'lucide-react';
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { useAgent } from '../client/AgentProvider';
import type { ThreadItem } from '../client/store';
import { showPhones } from '../model/paste';
import { AgentMark } from './AgentMark';
import { CardView } from './cards';

/**
 * The conversation: the host's words in a quiet bubble, the agent's as plain text with its cards under
 * it, the wait in honest words, and what can be said next as chips. New lines are read out; the list
 * follows the newest unless the host scrolled up to read.
 */

/** A long pasted list, shown short (it is all on the card): by its letters, and by its lines. */
const LONG = 600;
const LONG_LINES = 8;
const SHORT_LINES = 6;

/**
 * Which way a text reads, by most of its letters — not by its first one: a Hebrew sentence that opens
 * with an English name (or the other way round) still lines up and punctuates on its own side.
 */
function dirOf(text: string): 'rtl' | 'ltr' | undefined {
  const rtl = text.match(/[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/g)?.length ?? 0;
  const ltr = text.match(/[A-Za-z\u00c0-\u024f\u0400-\u04ff]/g)?.length ?? 0;
  return rtl || ltr ? (rtl >= ltr ? 'rtl' : 'ltr') : undefined;
}

function HostBubble({ item }: { item: Extract<ThreadItem, { role: 'user' }> }) {
  const [open, setOpen] = useState(false);
  const { t } = useUi();
  const rows = item.text.split('\n');
  const long = item.text.length > LONG || rows.length > LONG_LINES;
  const text =
    long && !open ? `${rows.slice(0, SHORT_LINES).join('\n').slice(0, LONG).trimEnd()}…` : item.text;
  return (
    <div className="flex justify-end" data-testid="agent-user">
      <div
        dir={dirOf(item.text)}
        className={cn(
          'max-w-[85%] rounded-[18px] rounded-ee-[6px] bg-subtle px-4 py-2.5 text-start text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]',
          item.failed && 'opacity-60',
        )}
      >
        {text}
        {long ? (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="ms-2 min-h-9 text-[13px] font-semibold text-brand-strong hover:underline pointer-coarse:min-h-11"
          >
            {open ? t.agent.card.showLess : t.agent.card.showAll}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function AgentTurn({ item }: { item: Extract<ThreadItem, { role: 'agent' }> }) {
  const { phones } = useAgent();
  const { t, fmt } = useUi();
  const P = t.agent.past;
  return (
    <div className="agent-turn flex gap-3" data-testid="agent-reply">
      <AgentMark size={28} className="mt-0.5" />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {item.text ? (
          <p
            dir={dirOf(item.text)}
            className="text-start text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"
          >
            {showPhones(item.text, phones)}
          </p>
        ) : null}
        {item.cards.map((entry) => (
          <CardView key={entry.id} entry={entry} />
        ))}
        {item.past?.length ? (
          <ul className="flex flex-wrap gap-1.5">
            {item.past.map((e, i) => (
              <li
                key={i}
                data-testid="agent-past"
                data-kind={e.kind}
                data-state={e.state}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-[12px]',
                  e.state === 'done'
                    ? 'border-success-line bg-success-bg text-success'
                    : 'border-line text-muted',
                )}
              >
                {fmt(P.line, { kind: P.kinds[e.kind], state: P.states[e.state] })}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

/** The wait, in words that say what is happening (they change with the seconds, not with a guess). */
function Thinking() {
  const { t } = useUi();
  const T = t.agent.thinking;
  const [step, setStep] = useState(0);
  useEffect(() => {
    const a = window.setTimeout(() => setStep(1), 3500);
    const b = window.setTimeout(() => setStep(2), 12_000);
    return () => {
      window.clearTimeout(a);
      window.clearTimeout(b);
    };
  }, []);
  return (
    <div className="flex items-center gap-3" role="status" data-testid="agent-thinking">
      <AgentMark size={28} live />
      <span className="agent-shimmer text-[14.5px] text-muted">{[T.first, T.second, T.third][step]}</span>
    </div>
  );
}

export function Thread({ onChip }: { onChip(text: string): void }) {
  const agent = useAgent();
  const { t } = useUi();
  const A = t.agent;
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  /** where the list was last put by this code (a scroll that lands there is not the host's own) */
  const put = useRef(-1);
  const [away, setAway] = useState(false);
  const { items, busy, error, chips } = agent;
  const last = items[items.length - 1];
  const answered = last?.role === 'agent' && !busy;
  const answeredRef = useRef(answered);
  answeredRef.current = answered;

  // Follows the newest line, unless the host scrolled up to read. An answer is read from its top: when
  // it is taller than the screen (a card under a few lines), the list stops where the answer begins,
  // not at its end.
  const follow = useCallback((force = false) => {
    const el = box.current;
    if (!el || (!force && !stick.current)) return;
    const bottom = Math.max(0, el.scrollHeight - el.clientHeight);
    let to = bottom;
    if (answeredRef.current && !force) {
      const turns = el.querySelectorAll('[data-testid="agent-reply"]');
      const turn = turns[turns.length - 1];
      if (turn)
        to = Math.min(
          bottom,
          Math.max(0, turn.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 12),
        );
    }
    put.current = to;
    stick.current = true;
    el.scrollTop = to;
    setAway(bottom - to > 160);
  }, []);

  // the host's own message always brings the list back to the end, wherever they were reading
  const lastUser = last?.role === 'user' ? last.id : null;
  const sentRef = useRef<string | null>(lastUser);
  useLayoutEffect(() => {
    const mine = lastUser !== null && lastUser !== sentRef.current;
    sentRef.current = lastUser ?? sentRef.current;
    follow(mine);
  }, [items, busy, error, chips, lastUser, follow]);
  // a card that grows (its list of changes arrives) stays in view too
  useEffect(() => {
    const el = box.current;
    const inner = el?.firstElementChild;
    if (!el || !inner) return;
    const observer = new ResizeObserver(() => follow());
    observer.observe(inner);
    return () => observer.disconnect();
  }, [follow]);

  const locked = busy || agent.working;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
          stick.current = gap < 80 || Math.abs(el.scrollTop - put.current) < 8;
          setAway(gap > 160);
        }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        data-testid="agent-thread"
      >
        <div
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          className="mx-auto flex w-full max-w-[720px] flex-col gap-5 px-4 pt-5 pb-4"
        >
          {agent.trimmed ? (
            <p className="text-center text-[12.5px] text-muted">{A.errors.longThread}</p>
          ) : null}
          {items.map((item, i) => (
            <Fragment key={item.id}>
              {item.role === 'user' ? <HostBubble item={item} /> : <AgentTurn item={item} />}
              {/* where the earlier visit ends: the note sits at the seam, where the host is reading */}
              {agent.restored && i === Math.min(agent.restoredCount, items.length) - 1 ? (
                <p
                  data-testid="agent-restored"
                  className="rounded-btn bg-subtle px-3 py-2 text-center text-[12.5px] text-muted"
                >
                  {A.past.restored}
                </p>
              ) : null}
            </Fragment>
          ))}
          {busy ? <Thinking /> : null}
          {error ? (
            <div
              role={error.quiet ? 'status' : 'alert'}
              data-testid="agent-error"
              data-quiet={error.quiet ? 'true' : undefined}
              className={cn(
                'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border px-4 py-3 text-[14px]',
                // stopped by the host: said, not sounded as a failure
                error.quiet
                  ? 'border-line bg-subtle text-muted'
                  : 'border-danger-line bg-danger-bg text-danger',
              )}
            >
              {error.quiet ? null : <CircleAlert aria-hidden className="size-4 shrink-0" />}
              <span className="min-w-0 flex-1">{error.message}</span>
              {error.retry ? (
                <button
                  type="button"
                  onClick={agent.retry}
                  data-testid="agent-retry"
                  className="flex min-h-9 items-center gap-1.5 rounded-btn bg-surface px-3 text-[13px] font-semibold text-ink shadow-xs hover:bg-subtle pointer-coarse:min-h-11"
                >
                  <RotateCcw aria-hidden className="size-3.5" />
                  {A.errors.retry}
                </button>
              ) : null}
            </div>
          ) : null}
          {chips.length && !busy ? (
            <div className="flex flex-wrap gap-2 ps-10" data-testid="agent-chips">
              {chips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={locked}
                  onClick={() => onChip(chip)}
                  className="agent-chip min-h-10 rounded-full pointer-coarse:min-h-11 border border-line bg-surface px-3.5 py-1.5 text-start text-[13.5px] font-medium shadow-xs transition-colors hover:border-brand-line hover:bg-brand-soft/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-50"
                >
                  {chip}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      {away ? (
        <button
          type="button"
          onClick={() => follow(true)}
          data-testid="agent-latest"
          aria-label={A.thread.latest}
          title={A.thread.latest}
          className="absolute bottom-3 left-1/2 z-10 grid size-10 -translate-x-1/2 place-items-center rounded-full border border-line bg-surface text-ink shadow-md hover:bg-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:size-11"
        >
          <ArrowDown aria-hidden className="size-4.5" />
        </button>
      ) : null}
    </div>
  );
}
