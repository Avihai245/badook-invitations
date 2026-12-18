'use client';

import { ArrowLeft, CircleHelp, Eye, MessageSquarePlus, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dialog, IconButton, cn, useMedia } from '@/components/app';
import { wasSent } from '@/features/invitations/lib/guest-status';
import { openHelp } from '@/features/support/open';
import { useUi } from '@/lib/i18n/client';
import { AgentProvider, useAgent, type AgentEvent, type CanvasTab } from '../client/AgentProvider';
import { AgentMark } from './AgentMark';
import { Canvas } from './Canvas';
import { Composer, type ComposerHandle } from './Composer';
import { Thread } from './Thread';

/**
 * The smart agent's screen (/app/agent, /app/invitations/:id/agent): the chat, and beside it — on a
 * wide screen — the event itself: the invitation, the guests, the tables. On a phone the chat is the
 * whole screen and the event opens over it.
 */
export function AgentScreen({
  userId,
  persist,
  event,
}: {
  userId: string;
  /** false: nothing is kept in the browser (staff looking at a customer's account) */
  persist: boolean;
  event: AgentEvent | null;
}) {
  return (
    <AgentProvider userId={userId} persist={persist} event={event}>
      <Screen persist={persist} />
    </AgentProvider>
  );
}

/**
 * The screen is as tall as what is really visible: a phone's keyboard covers the page instead of
 * shrinking it, and the box the host writes in would be under it.
 */
function useVisibleHeight(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const view = window.visualViewport;
    const el = ref.current;
    if (!view || !el) return;
    const fit = () => {
      // from where the screen starts (below the remote-support bar while staff act as the host)
      el.style.height = `${view.height - (el.getBoundingClientRect().top + window.scrollY)}px`;
      // the browser may have scrolled the page to bring the field into view: the screen is the page
      if (window.scrollY) window.scrollTo(0, 0);
    };
    fit();
    view.addEventListener('resize', fit);
    view.addEventListener('scroll', fit);
    return () => {
      view.removeEventListener('resize', fit);
      view.removeEventListener('scroll', fit);
      el.style.height = '';
    };
  }, [ref]);
}

/** Where the event is shown beside the chat (below it, it opens over the chat: the CSS's `lg`). */
const WIDE = '(min-width: 1024px)';
const CANVAS_TABS: readonly CanvasTab[] = ['invitation', 'guests', 'tables'];

/**
 * Below WIDE the event opens over the chat like a screen of its own, and the phone's Back closes it
 * (and does not leave the agent): opening it adds a step to the browser's history, closing it by its
 * button takes that step back, and coming back to that step from a screen it led to opens it again, on
 * the tab it showed.
 */
function useBackClosesCanvas(
  /** the screen has an event (and so a canvas) */
  on: boolean,
  { canvasOpen: open, tab, showCanvas: show, closeCanvas: close }: ReturnType<typeof useAgent>,
) {
  const pushed = useRef(false);
  useEffect(() => {
    if (on && open && !window.matchMedia(WIDE).matches) {
      // (the same address: the step is only this screen's; Next.js keeps its own state in it as well)
      if (!pushed.current) window.history.pushState({ agentCanvas: tab }, '');
      else window.history.replaceState({ ...window.history.state, agentCanvas: tab }, '');
      pushed.current = true;
    } else if (!open && pushed.current) {
      // closed by its button: the step goes (the Back that this sets off finds it closed)
      pushed.current = false;
      window.history.back();
    }
  }, [on, open, tab]);
  useEffect(() => {
    const kept: unknown = window.history.state?.agentCanvas;
    if (on && CANVAS_TABS.includes(kept as CanvasTab) && !window.matchMedia(WIDE).matches) {
      pushed.current = true;
      show(kept as CanvasTab);
    }
    const onPop = () => {
      if (!pushed.current) return;
      pushed.current = false;
      close();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [on, show, close]);
}

function Screen({ persist }: { persist: boolean }) {
  const agent = useAgent();
  const { t } = useUi();
  const A = t.agent;
  const root = useRef<HTMLDivElement>(null);
  const composer = useRef<ComposerHandle>(null);
  // (the split itself is CSS: a phone never draws the wide layout, not even before this is known)
  const wide = useMedia(WIDE, false);
  const [hint, setHint] = useState<string | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const ev = agent.event;
  useVisibleHeight(root);
  useBackClosesCanvas(!!ev, agent);

  // the first chips: what fits where the event stands
  const guests = ev && Array.isArray(ev.guests) ? ev.guests : null;
  const tables = ev && typeof ev.seating === 'object' && ev.seating ? ev.seating.plan.tables.length : null;
  const starters = useMemo(() => {
    const S = A.starters;
    if (!ev) return S.types;
    const out: string[] = [];
    if (guests && !guests.length) out.push(S.paste);
    if (ev.status !== 'published') out.push(S.missing);
    out.push(S.wording);
    if (guests?.length) out.push(guests.some((g) => wasSent(g)) ? S.noAnswer : S.howSend);
    if (tables === 0 && guests?.length) out.push(S.tables);
    if (tables && ev.features.seatingAuto) out.push(S.seatAll);
    return out.slice(0, 4);
  }, [A, ev, guests, tables]);

  const onChip = (chip: string) => {
    // "paste a list" is something the host does, not something to ask for
    if (chip === A.starters.paste || chip === A.next.create[0]) {
      setHint(A.composer.pasteHint);
      composer.current?.focus();
      return;
    }
    setHint(null);
    agent.send(chip, { plain: true });
  };

  const empty = !agent.items.length;
  const statusLabel = ev
    ? ev.status === 'published'
      ? ev.unpublished
        ? A.status.changes
        : A.status.live
      : A.status.draft
    : null;
  const showCanvas = !!ev && (wide || agent.canvasOpen);

  return (
    <div
      ref={root}
      className="agent-screen flex h-dvh flex-col overflow-hidden bg-canvas text-ink"
      data-testid="agent-screen"
      data-ready={agent.ready ? 'true' : undefined}
    >
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-2 sm:px-4">
        <Link
          href={ev ? `/app/invitations/${ev.id}` : '/app/invitations'}
          aria-label={ev ? A.top.back : A.top.backToEvents}
          data-testid="agent-back"
          className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
        >
          <ArrowLeft aria-hidden className="icon-dir size-5" />
        </Link>
        <AgentMark size={30} live={agent.busy} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[15px] leading-tight font-bold">{A.name}</h1>
          {ev ? (
            <p className="flex min-w-0 items-center gap-1.5 text-[12px] leading-tight text-muted">
              <bdi className="min-w-0 truncate">{ev.name}</bdi>
              <span
                data-testid="agent-status"
                className={cn(
                  'shrink-0 rounded-full px-1.5 py-px text-[11px] font-semibold',
                  ev.status === 'published'
                    ? ev.unpublished
                      ? 'bg-warning-bg text-warning'
                      : 'bg-success-bg text-success'
                    : 'bg-subtle text-muted',
                )}
              >
                {statusLabel}
              </span>
            </p>
          ) : null}
        </div>
        {ev ? (
          <Button
            variant="secondary"
            size="sm"
            icon={<Eye />}
            className="pointer-coarse:min-h-11 lg:hidden"
            aria-label={A.top.canvas}
            onClick={() => agent.showCanvas(agent.tab)}
            data-testid="agent-open-canvas"
          >
            <span className="max-[420px]:sr-only">{A.top.canvas}</span>
          </Button>
        ) : null}
        {!empty ? (
          <IconButton
            label={A.top.newChat}
            tooltip
            className="pointer-coarse:size-11"
            onClick={() => setConfirmNew(true)}
            data-testid="agent-new-chat"
          >
            <MessageSquarePlus />
          </IconButton>
        ) : null}
        <IconButton label={A.top.help} tooltip className="pointer-coarse:size-11" onClick={() => openHelp()}>
          <CircleHelp />
        </IconButton>
      </header>
      {!persist ? (
        <p className="shrink-0 bg-warning-bg px-4 py-1.5 text-center text-[12.5px] text-warning">
          {A.status.actingAs}
        </p>
      ) : null}

      <div className="flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col">
          {empty && !agent.busy ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="agent-hello mx-auto flex min-h-full w-full max-w-[640px] flex-col items-center justify-center gap-4 px-5 py-8 text-center">
                <AgentMark size={56} />
                <h2 className="font-display text-[30px] leading-tight font-bold sm:text-[36px]">
                  {ev ? A.greeting.eventTitle : A.greeting.startTitle}
                </h2>
                <p className="max-w-[46ch] text-[15.5px] leading-relaxed text-muted">
                  {ev ? A.greeting.eventBody : A.greeting.startBody}
                </p>
                <div className="mt-2 flex flex-wrap justify-center gap-2" data-testid="agent-starters">
                  {starters.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => onChip(chip)}
                      className="agent-chip min-h-11 rounded-full border border-line bg-surface px-4 py-2 text-[14px] font-medium shadow-xs transition-colors hover:border-brand-line hover:bg-brand-soft/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <Thread onChip={onChip} />
          )}
          <Composer ref={composer} hint={hint} onSent={() => setHint(null)} />
        </main>
        {ev ? (
          <div
            className={cn(
              'min-h-0 flex-col border-line bg-canvas lg:static lg:z-auto lg:flex lg:w-[clamp(400px,42%,600px)] lg:shrink-0 lg:border-s',
              agent.canvasOpen ? 'fixed inset-0 z-40 flex' : 'hidden',
            )}
            data-testid="agent-canvas"
          >
            <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-3 lg:hidden">
              <span className="text-[15px] font-bold">{A.canvas.label}</span>
              <Button
                variant="secondary"
                size="sm"
                icon={<X />}
                className="pointer-coarse:min-h-11"
                onClick={agent.closeCanvas}
                data-testid="agent-close-canvas"
              >
                {A.top.closeCanvas}
              </Button>
            </div>
            <Canvas ev={ev} visible={showCanvas} className="min-h-0 flex-1" />
          </div>
        ) : null}
      </div>

      {confirmNew ? (
        <Dialog
          open
          onOpenChange={(o) => !o && setConfirmNew(false)}
          title={A.top.newChatTitle}
          description={A.top.newChatBody}
          closeLabel={t.common.close}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmNew(false)}>
                {t.common.cancel}
              </Button>
              <Button
                onClick={() => {
                  agent.reset();
                  setConfirmNew(false);
                  setHint(null);
                }}
                data-testid="agent-new-chat-confirm"
              >
                {A.top.newChatConfirm}
              </Button>
            </>
          }
        />
      ) : null}
    </div>
  );
}
