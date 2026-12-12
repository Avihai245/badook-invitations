'use client';

import { CircleAlert, RotateCcw } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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

/** A long pasted list, shown short (it is all on the card). */
const LONG = 600;

function HostBubble({ item }: { item: Extract<ThreadItem, { role: 'user' }> }) {
  const [open, setOpen] = useState(false);
  const { t } = useUi();
  const long = item.text.length > LONG;
  const text = long && !open ? `${item.text.slice(0, LONG).trimEnd()}…` : item.text;
  return (
    <div className="flex justify-end" data-testid="agent-user">
      <div
        className={cn(
          'max-w-[85%] rounded-[18px] rounded-ee-[6px] bg-subtle px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]',
          item.failed && 'opacity-60',
        )}
      >
        <bdi>{text}</bdi>
        {long ? (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="ms-2 text-[13px] font-semibold text-brand-strong hover:underline"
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
          <p className="text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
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
  const { items, busy, error, chips } = agent;

  // follows the newest line, unless the host scrolled up to read
  useLayoutEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items, busy, error, chips]);
  // a card that grows (its list of changes arrives) keeps the end in view too
  useEffect(() => {
    const el = box.current;
    const inner = el?.firstElementChild;
    if (!el || !inner) return;
    const observer = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);

  const locked = busy || agent.working;
  return (
    <div
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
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
        {agent.restored ? (
          <p className="rounded-btn bg-subtle px-3 py-2 text-center text-[12.5px] text-muted">
            {A.past.restored}
          </p>
        ) : null}
        {agent.trimmed ? <p className="text-center text-[12.5px] text-muted">{A.errors.longThread}</p> : null}
        {items.map((item) =>
          item.role === 'user' ? (
            <HostBubble key={item.id} item={item} />
          ) : (
            <AgentTurn key={item.id} item={item} />
          ),
        )}
        {busy ? <Thinking /> : null}
        {error ? (
          <div
            role="alert"
            data-testid="agent-error"
            className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-danger-line bg-danger-bg px-4 py-3 text-[14px] text-danger"
          >
            <CircleAlert aria-hidden className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">{error.message}</span>
            {error.retry ? (
              <button
                type="button"
                onClick={agent.retry}
                data-testid="agent-retry"
                className="flex min-h-9 items-center gap-1.5 rounded-btn bg-surface px-3 text-[13px] font-semibold text-ink shadow-xs hover:bg-subtle"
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
                className="agent-chip min-h-10 rounded-full border border-line bg-surface px-3.5 py-1.5 text-start text-[13.5px] font-medium shadow-xs transition-colors hover:border-brand-line hover:bg-brand-soft/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-50"
              >
                {chip}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
