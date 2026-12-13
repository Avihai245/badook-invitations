'use client';

import { ArrowUp, Square } from 'lucide-react';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { cn } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { useAgent } from '../client/AgentProvider';

export interface ComposerHandle {
  focus(): void;
  /** puts words in the box for the host to finish */
  fill(text: string): void;
}

/**
 * Where the host writes: one box that grows with the words (a pasted list of two hundred guests is
 * welcome), Enter to send (a phone's keyboard shows it as "send"; Shift+Enter is a new line), and "stop"
 * while the agent is answering. The words stay in the box when they could not be taken.
 */
export const Composer = forwardRef<
  ComposerHandle,
  {
    /** a line above the box (how to paste a list): it has done its work once something is sent */
    hint?: string | null;
    /** the host's words were taken */
    onSent?: () => void;
  }
>(function Composer({ hint, onSent }, ref) {
  const agent = useAgent();
  const { t } = useUi();
  const C = t.agent.composer;
  const [text, setText] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  // the words on the line hold a pasted block of lines (a list of guests is read from one)
  const pasted = useRef(false);
  const lines = (v: string) => v.split('\n').length;
  const change = (next: string) => {
    // a paste shows as many lines arriving at once (some keyboards paste without the paste event)
    if (next.length - text.length > 12 && lines(next) - lines(text) >= 2) pasted.current = true;
    if (lines(next) < 3) pasted.current = false;
    setText(next);
  };

  useImperativeHandle(ref, () => ({
    focus: () => field.current?.focus(),
    fill: (words) => {
      setText(words);
      field.current?.focus();
    },
  }));

  // as tall as its words, up to a third of the screen
  const fit = useCallback(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    // (an empty box is one line: a placeholder that wraps in a narrow box is not the host's words)
    if (el.value)
      el.style.height = `${Math.min(el.scrollHeight, Math.max(120, window.innerHeight * 0.32))}px`;
  }, []);
  useLayoutEffect(fit, [fit, text]);
  // a box that changes width (the phone turned, the side panel opened) wraps its words anew
  useEffect(() => {
    const el = field.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [fit]);

  const locked = agent.busy || agent.working;
  const submit = () => {
    if (locked || !text.trim()) return;
    if (agent.send(text, { pasted: pasted.current })) {
      pasted.current = false;
      setText('');
      onSent?.();
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends — also a phone's, whose key says "send" (enterKeyHint); Shift+Enter is a new line, and
    // an Enter that ends a word being composed (a phone's suggestions, Japanese, Chinese) only ends it
    if (e.key !== 'Enter' || e.shiftKey || composing.current || e.nativeEvent.isComposing) return;
    e.preventDefault();
    submit();
  };

  return (
    <div className="shrink-0 border-t border-line/70 bg-canvas/95 px-3 pt-2.5 pb-[max(0.6rem,env(safe-area-inset-bottom))] backdrop-blur">
      <div className="mx-auto w-full max-w-[720px]">
        {hint ? <p className="mb-1.5 px-1 text-[12.5px] text-brand-strong">{hint}</p> : null}
        <div
          className={cn(
            'agent-composer flex items-end gap-2 rounded-[22px] border bg-surface py-1.5 ps-4 pe-1.5 shadow-sm transition-shadow focus-within:border-brand focus-within:shadow-md focus-within:ring-2 focus-within:ring-brand/25',
            agent.working ? 'border-line opacity-80' : 'border-line-strong',
          )}
        >
          <label className="flex min-w-0 flex-1">
            <span className="sr-only">{C.label}</span>
            <textarea
              ref={field}
              value={text}
              onChange={(e) => change(e.target.value)}
              onPaste={(e) => {
                if (lines(e.clipboardData.getData('text')) >= 3) pasted.current = true;
              }}
              onKeyDown={onKeyDown}
              onCompositionStart={() => (composing.current = true)}
              onCompositionEnd={() => (composing.current = false)}
              rows={1}
              dir="auto"
              enterKeyHint="send"
              placeholder={agent.working ? C.waitCard : agent.event ? C.placeholder : C.placeholderStart}
              readOnly={agent.working}
              data-testid="agent-input"
              className="max-h-[32dvh] min-h-9 w-full resize-none bg-transparent py-1.5 text-[16px] leading-relaxed outline-none placeholder:text-muted"
            />
          </label>
          {agent.busy ? (
            <button
              type="button"
              onClick={agent.stop}
              aria-label={C.stop}
              data-testid="agent-stop"
              className="grid size-10 shrink-0 place-items-center rounded-full bg-ink text-canvas pointer-coarse:size-11 transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              <Square aria-hidden className="size-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={submit}
              disabled={locked || !text.trim()}
              aria-label={C.send}
              data-testid="agent-send"
              className="grid size-10 shrink-0 place-items-center rounded-full bg-linear-to-br pointer-coarse:size-11 from-brand to-brand-strong text-white shadow-sm transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:scale-100 disabled:bg-none disabled:bg-subtle disabled:text-faint disabled:shadow-none"
            >
              <ArrowUp aria-hidden className="size-5" />
            </button>
          )}
        </div>
        {/* (said in full where the conversation starts; once it runs, a short screen keeps the room for it) */}
        <p
          className={cn(
            'mt-1.5 px-1 text-center text-[11.5px] leading-snug text-muted',
            agent.items.length > 0 && '[@media(max-height:620px)]:hidden',
          )}
        >
          {C.privacy}
        </p>
      </div>
    </div>
  );
});
