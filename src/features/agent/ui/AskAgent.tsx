'use client';

import { ArrowUp } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { navigate } from '@/components/app/NavEffects.client';
import { useState } from 'react';
import { useUi } from '@/lib/i18n/client';
import { markAsk } from '../client/store';
import { AGENT } from '../model/protocol';
import { AgentMark } from './AgentMark';

/**
 * The agent, from the event's home: one line to write what to do. Sending opens the event's chat with
 * the words already asked (handed over in the tab's storage, read once by the chat); an empty line
 * just opens the chat.
 */
export function AskAgent({ eventId }: { eventId: string }) {
  const { t } = useUi();
  const E = t.agent.entry;
  const router = useRouter();
  const [text, setText] = useState('');
  const [going, setGoing] = useState(false);
  return (
    <form
      data-testid="ask-agent"
      className="rounded-card border border-brand-line bg-linear-to-br from-brand-soft/70 via-surface to-surface p-3 shadow-xs sm:p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (going) return;
        setGoing(true);
        const q = text.trim();
        if (q) markAsk(eventId, q);
        navigate(router, `/app/invitations/${eventId}/agent`);
      }}
    >
      <label htmlFor="ask-agent-input" className="flex items-center gap-2 text-[14px] font-bold">
        <AgentMark size={24} />
        {E.askLabel}
        <span className="rounded-full bg-brand-strong px-1.5 py-0.5 text-[10.5px] leading-none font-bold text-white">
          {E.badge}
        </span>
      </label>
      <div className="mt-2.5 flex items-center gap-2 rounded-[14px] border border-line-strong bg-surface py-1 ps-3.5 pe-1 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/25">
        <input
          id="ask-agent-input"
          data-testid="ask-agent-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={AGENT.userMax}
          placeholder={E.askPlaceholder}
          aria-describedby="ask-agent-hint"
          autoComplete="off"
          enterKeyHint="send"
          className="h-10 min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-muted"
        />
        <button
          type="submit"
          data-testid="ask-agent-send"
          aria-label={E.askButton}
          title={E.askButton}
          disabled={going}
          className="grid size-10 shrink-0 place-items-center rounded-full bg-brand text-white transition-colors hover:bg-brand-strong disabled:opacity-60 motion-reduce:transition-none pointer-coarse:size-11"
        >
          <ArrowUp aria-hidden className="size-5" strokeWidth={2.4} />
        </button>
      </div>
      <p id="ask-agent-hint" className="mt-2 text-[12.5px] leading-snug text-muted">
        {E.askHint}
      </p>
    </form>
  );
}
