'use client';

import { ArrowUpRight, LoaderCircle, Search, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { PhoneFrame, cn } from '@/components/app';
import { usePreviewChannel } from '@/features/invitations/editor/preview/usePreviewChannel';
import { wasSent } from '@/features/invitations/lib/guest-status';
import { occupancy, unitsById } from '@/features/seating/plan';
import { useUi } from '@/lib/i18n/client';
import { useAgent, type CanvasTab, type EventData } from '../client/AgentProvider';

/**
 * The event beside the chat: the invitation as a guest's phone shows it (the draft — or, while a card
 * offers a change, the invitation as it would be), the guest list with everyone's answer, and the
 * tables with who has a seat. It only shows; every change is made through a card.
 */

function useFitScale(ref: RefObject<HTMLElement | null>, w: number, h: number): number {
  const [scale, setScale] = useState(0.6);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setScale(Math.max(0.25, Math.min(1, (height - 72) / h, (width - 32) / w)));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, w, h]);
  return scale;
}

function Invitation({ ev, shown }: { ev: EventData; shown: boolean }) {
  const { proposal } = useAgent();
  const { t } = useUi();
  const C = t.agent.canvas;
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const scale = useFitScale(box, 412, 866);
  const doc = proposal?.doc ?? ev.doc;
  const { reveal } = usePreviewChannel(frame, {
    doc,
    locale: doc.defaultLocale,
    cinematic: ev.features.cinematic,
    paused: !shown,
  });
  // a proposed change is shown where it is: the page scrolls to its section (after the document arrives)
  const focusAt = proposal?.focus ? doc.sections.findIndex((s) => s.id === proposal.focus) : -1;
  const proposedBy = proposal?.entryId;
  useEffect(() => {
    if (focusAt < 0 || !shown) return;
    const timer = window.setTimeout(() => reveal(`sections.${focusAt}`), 500);
    return () => window.clearTimeout(timer);
  }, [focusAt, proposedBy, shown, reveal]);
  return (
    <div
      ref={box}
      className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden bg-canvas-editor bg-[radial-gradient(var(--color-line-strong)_1px,transparent_1px)] [background-size:16px_16px]"
    >
      <span
        data-testid="agent-preview-state"
        data-proposed={proposal ? 'true' : 'false'}
        className={cn(
          'absolute top-3 z-10 flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-semibold shadow-sm',
          proposal
            ? 'border-brand-line bg-brand-soft text-brand-strong'
            : 'border-line bg-surface text-muted',
        )}
      >
        {proposal ? <Sparkles aria-hidden className="size-3.5" /> : null}
        {proposal ? C.proposed : C.current}
      </span>
      <PhoneFrame
        src={`/app/preview-frame/${doc.templateId}`}
        title={C.phone}
        iframeRef={frame}
        scale={scale}
        // a mirror of the invitation: changes are made in the chat, so Tab goes from the chat to the tabs
        tabIndex={-1}
      />
    </div>
  );
}

const Stat = ({ label, value, tone }: { label: string; value: number; tone?: 'good' | 'bad' }) => (
  <div className="rounded-[14px] border border-line bg-surface px-3 py-2.5">
    <div
      className={cn(
        'text-[22px] leading-none font-bold tabular-nums',
        tone === 'good' && 'text-success',
        tone === 'bad' && 'text-danger',
      )}
    >
      {value}
    </div>
    <div className="mt-1 text-[12px] text-muted">{label}</div>
  </div>
);

function Waiting({ failed, onReload }: { failed: boolean; onReload(): void }) {
  const { t } = useUi();
  const C = t.agent.canvas;
  return failed ? (
    <p className="p-5 text-[13.5px] text-muted">
      {C.failed}
      <button type="button" onClick={onReload} className="font-semibold text-brand-strong underline">
        {C.reload}
      </button>
    </p>
  ) : (
    <p role="status" className="flex items-center gap-2 p-5 text-[13.5px] text-muted">
      <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
      {C.loading}
    </p>
  );
}

function Guests({ ev }: { ev: EventData }) {
  const { t, fmt } = useUi();
  const C = t.agent.canvas;
  const G = C.guests;
  const [query, setQuery] = useState('');
  const guests = Array.isArray(ev.guests) ? ev.guests : null;
  const stats = useMemo(() => {
    const list = guests ?? [];
    return {
      total: list.length,
      // families, like the other three (together they are the whole list)
      coming: list.filter((g) => g.response?.attending).length,
      declined: list.filter((g) => g.response && !g.response.attending).length,
      waiting: list.filter((g) => !g.response).length,
    };
  }, [guests]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = guests ?? [];
    return (q ? list.filter((g) => `${g.name} ${g.group ?? ''}`.toLowerCase().includes(q)) : list).slice(
      0,
      400,
    );
  }, [guests, query]);
  if (!guests) return <Waiting failed={ev.guests === 'failed'} onReload={() => void ev.reloadGuests()} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
      <div className="grid grid-cols-4 gap-2" data-testid="agent-canvas-guest-stats">
        <Stat label={G.total} value={stats.total} />
        <Stat label={G.coming} value={stats.coming} tone="good" />
        <Stat label={G.declined} value={stats.declined} tone="bad" />
        <Stat label={G.waiting} value={stats.waiting} />
      </div>
      {guests.length ? (
        <>
          <label className="relative block">
            <span className="sr-only">{G.search}</span>
            <Search
              aria-hidden
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-faint"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={G.search}
              className="h-10 w-full rounded-input border border-line bg-surface ps-9 pe-3 text-[16px] outline-none focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/30 sm:text-[14px]"
            />
          </label>
          <ul className="min-h-0 flex-1 divide-y divide-line/60 overflow-y-auto rounded-[14px] border border-line bg-surface">
            {shown.length ? (
              shown.map((g) => (
                <li key={g.id} className="flex items-baseline justify-between gap-3 px-3 py-2 text-[13.5px]">
                  <span className="min-w-0">
                    <bdi className="font-semibold">{g.name}</bdi>
                    {g.group ? (
                      <span className="ms-2 text-[12px] text-muted">
                        <bdi>{g.group}</bdi>
                      </span>
                    ) : null}
                  </span>
                  <span
                    className={cn(
                      'shrink-0 text-[12.5px]',
                      g.response?.attending
                        ? 'font-semibold text-success'
                        : g.response
                          ? 'text-danger'
                          : 'text-muted',
                    )}
                  >
                    {g.response
                      ? g.response.attending
                        ? fmt(G.states.coming, { n: g.response.adults + g.response.children })
                        : G.states.declined
                      : wasSent(g)
                        ? G.states.waiting
                        : G.states.not_sent}
                  </span>
                </li>
              ))
            ) : (
              <li className="px-3 py-4 text-[13.5px] text-muted">{G.none}</li>
            )}
          </ul>
        </>
      ) : (
        <p className="rounded-[14px] border border-dashed border-line-strong p-5 text-[13.5px] text-muted">
          {G.empty}
        </p>
      )}
      <FullScreenLink href={`/app/invitations/${ev.id}/guests`}>{C.openGuests}</FullScreenLink>
    </div>
  );
}

function Tables({ ev }: { ev: EventData }) {
  const { t, fmt, plural } = useUi();
  const C = t.agent.canvas;
  const T = C.tables;
  const state = typeof ev.seating === 'object' && ev.seating ? ev.seating : null;
  const view = useMemo(() => {
    if (!state) return null;
    const units = unitsById(state.units);
    const taken = occupancy(state.plan, units);
    const tables = [...state.plan.tables].sort((a, b) => a.number - b.number);
    const unseated = state.units.filter(
      (u) => u.status === 'confirmed' && u.seats > 0 && !state.plan.assignments[u.id],
    ).length;
    return {
      tables: tables.map((tb) => ({ ...tb, seated: taken.get(tb.id) ?? 0 })),
      seats: tables.reduce((n, tb) => n + tb.capacity, 0),
      unseated,
    };
  }, [state]);
  if (ev.seating === 'off') return <p className="p-5 text-[13.5px] text-muted">{T.off}</p>;
  if (!view) return <Waiting failed={ev.seating === 'failed'} onReload={() => void ev.reloadSeating()} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
      {view.tables.length ? (
        <>
          <p className="text-[13px] text-muted" data-testid="agent-canvas-tables-summary">
            {plural(T.summary, view.tables.length, { seats: view.seats })}
            {' · '}
            <span className={view.unseated ? 'font-semibold text-warning' : ''}>
              {view.unseated ? plural(T.unseated, view.unseated) : T.allSeated}
            </span>
          </p>
          <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-2 overflow-y-auto">
            {view.tables.map((tb) => {
              const fill = tb.capacity ? Math.min(1, tb.seated / tb.capacity) : 0;
              return (
                <li key={tb.id} className="rounded-[14px] border border-line bg-surface px-3 py-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate text-[13.5px] font-bold">
                      {fmt(T.table, { n: tb.number })}
                      {tb.label ? (
                        <span className="ms-1.5 font-normal text-muted">
                          <bdi>{tb.label}</bdi>
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-[12px] text-muted tabular-nums">
                      {fmt(T.seats, { seated: tb.seated, capacity: tb.capacity })}
                    </span>
                  </div>
                  <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-subtle">
                    <div
                      className={cn('h-full rounded-full', fill >= 1 ? 'bg-success' : 'bg-brand')}
                      style={{ width: `${Math.round(fill * 100)}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="rounded-[14px] border border-dashed border-line-strong p-5 text-[13.5px] text-muted">
          {T.empty}
        </p>
      )}
      <FullScreenLink href={`/app/invitations/${ev.id}/seating`}>{C.openSeating}</FullScreenLink>
    </div>
  );
}

const FullScreenLink = ({ href, children }: { href: string; children: string }) => (
  <Link
    href={href}
    className="flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-btn text-[13px] font-semibold text-brand-strong hover:bg-brand-soft/60 focus-visible:outline-2 focus-visible:outline-focus"
  >
    {children}
    <ArrowUpRight aria-hidden className="icon-dir size-4" />
  </Link>
);

export function Canvas({ ev, visible, className }: { ev: EventData; visible: boolean; className?: string }) {
  const agent = useAgent();
  const { t } = useUi();
  const C = t.agent.canvas;
  const tabs: CanvasTab[] = ['invitation', 'guests', 'tables'];
  const { tab } = agent;
  // an offer for the invitation brings the invitation forward
  const proposed = agent.proposal?.entryId;
  useEffect(() => {
    if (proposed) agent.setTab('invitation');
    // (only when a new offer arrives; on a phone the canvas stays closed until asked for)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposed]);
  return (
    <aside aria-label={C.label} className={cn('flex min-h-0 flex-col bg-canvas', className)}>
      <div
        role="tablist"
        aria-label={C.label}
        className="flex shrink-0 gap-1 border-b border-line bg-surface px-3 pt-2"
      >
        {tabs.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`agent-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`agent-panel-${id}`}
            data-testid={`agent-tab-${id}`}
            onClick={() => agent.setTab(id)}
            className={cn(
              'min-h-11 rounded-t-[10px] border-b-2 px-3.5 text-[13.5px] font-semibold transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
              tab === id ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink',
            )}
          >
            {C.tabs[id]}
          </button>
        ))}
      </div>
      {tabs.map((id) => (
        <div
          key={id}
          role="tabpanel"
          id={`agent-panel-${id}`}
          aria-labelledby={`agent-tab-${id}`}
          hidden={tab !== id}
          className={cn('min-h-0 flex-1 flex-col', tab === id && 'flex')}
        >
          {id === 'invitation' ? (
            <Invitation ev={ev} shown={visible && tab === 'invitation'} />
          ) : tab !== id ? null : id === 'guests' ? (
            <Guests ev={ev} />
          ) : (
            <Tables ev={ev} />
          )}
        </div>
      ))}
    </aside>
  );
}
