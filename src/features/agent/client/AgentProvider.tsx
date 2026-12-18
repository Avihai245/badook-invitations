'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { hostApi, loginUrl } from '@/features/invitations/app/api';
import type { EditContext } from '@/features/invitations/assist/edits';
import { validateDocument } from '@/features/invitations/contracts/validate';
import type { InvitationDocument } from '@/features/invitations/contracts/types';
import { browserTimezone, DEFAULT_TIMEZONE } from '@/features/invitations/lib/timezones';
import type { GuestRecord } from '@/features/invitations/server/guests';
import type { InvitationStatus } from '@/features/invitations/server/host-db';
import { getTemplate } from '@/features/invitations/templates/registry';
import type { SeatingState } from '@/features/seating/model';
import type { AgentDict } from '@/lib/i18n/agent.he';
import { useUi } from '@/lib/i18n/client';
import { hidePhones, newPhoneBook, readPastedGuests, type PhoneBook } from '../model/paste';
import {
  AGENT,
  EMPTY_DETAILS,
  type AgentAnswer,
  type AgentCard,
  type AgentFailure,
  type CardKind,
  missingDetails,
  type StartDetails,
} from '../model/protocol';
import { fetchDraft, fetchGuests, fetchSeating } from './actions';
import {
  AREA,
  buildTurns,
  clearThread,
  markHandoff,
  loadThread,
  newItemId,
  purgeThreads,
  saveThread,
  takeAsk,
  takeHandoff,
  threadKey,
  writes,
  type CardEntry,
  type ThreadItem,
} from './store';

/**
 * The agent screen's state: the thread, the request on its way, each card's standing, and the event as
 * the canvas shows it. The host's device is the loop — a message is one request; a card approved is a
 * write through the ordinary endpoints (actions.ts), and what happened to it travels with the next
 * message.
 */

/** A pasted list longer than this is taken a part at a time (the card says so). */
const PASTE_MAX = 300;

export interface AgentEvent {
  id: string;
  name: string;
  slug: string;
  status: InvitationStatus;
  draft: InvitationDocument;
  updatedAt: string;
  unpublished: boolean;
  publicBaseUrl: string;
  features: { seating: boolean; seatingAuto: boolean; cinematic: boolean; liveGallery: boolean };
}

/** The event as it is now, kept up with every approved card. */
export interface EventData {
  id: string;
  name: string;
  slug: string;
  status: InvitationStatus;
  publicBaseUrl: string;
  features: AgentEvent['features'];
  doc: InvitationDocument;
  updatedAt: string;
  unpublished: boolean;
  /** null: still loading; 'failed': could not be loaded */
  guests: GuestRecord[] | null | 'failed';
  /** 'off': the event has no seating */
  seating: SeatingState | null | 'failed' | 'off';
  /** the design's manifest and defaults, for showing and making changes to the invitation */
  edit: EditContext | null;
  setDraft(doc: InvitationDocument, updatedAt: string): void;
  published(slug: string): void;
  reloadGuests(): Promise<void>;
  reloadSeating(): Promise<void>;
}

/** What a card's approval came to. `final`: the offer is over (it can't be tried again as it is). */
export type RunOutcome =
  | { ok: true; result?: Record<string, number | string>; count?: number; label?: string }
  | { ok: false; error: string; code?: string; final?: boolean };

export interface AgentError {
  message: string;
  /** the message can be sent again as it is */
  retry: boolean;
  /** not a failure: the host stopped the answer */
  quiet?: boolean;
}

interface AgentApi {
  userId: string;
  event: EventData | null;
  items: ThreadItem[];
  /** the browser's copy of the conversation was read (what is on the screen is all there is) */
  ready: boolean;
  /** a thread from an earlier visit is on the screen */
  restored: boolean;
  /** how many of the lines on the screen came from an earlier visit */
  restoredCount: number;
  busy: boolean;
  /** a card is writing: nothing else starts meanwhile */
  working: boolean;
  error: AgentError | null;
  chips: string[];
  details: StartDetails;
  phones: PhoneBook;
  trimmed: boolean;
  /** true: taken (the composer clears) */
  send(text: string, opts?: { plain?: boolean; pasted?: boolean }): boolean;
  stop(): void;
  retry(): void;
  reset(): void;
  run(entryId: string, action: () => Promise<RunOutcome>): Promise<void>;
  undo(entryId: string, action: () => Promise<RunOutcome>): Promise<void>;
  decline(entryId: string): void;
  /** an invitation a card proposes, shown on the canvas instead of the draft */
  /** `focus`: the section the change is in (the canvas scrolls to it) */
  proposal: { entryId: string; doc: InvitationDocument; focus: string | null } | null;
  propose(entryId: string, doc: InvitationDocument | null, focus?: string | null): void;
  /** the canvas's tab, and whether it is open over the chat (a phone has no room for both) */
  tab: CanvasTab;
  canvasOpen: boolean;
  /** the tab alone (the canvas stays as it is) */
  setTab(tab: CanvasTab): void;
  showCanvas(tab: CanvasTab): void;
  closeCanvas(): void;
  /** the event exists now: the thread moves to it */
  created(eventId: string): void;
}

export type CanvasTab = 'invitation' | 'guests' | 'tables';

const Ctx = createContext<AgentApi | null>(null);

export function useAgent(): AgentApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAgent() outside <AgentProvider>');
  return v;
}

/** The device's words for an answer whose reply could not be used (model/tidy.ts `scripted`). */
export function scriptedReply(
  answer: Pick<AgentAnswer, 'dropped' | 'cards' | 'details'>,
  A: AgentDict,
  fill: (template: string, vars?: Record<string, string | number>) => string,
): string {
  const S = A.scripted;
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const d of answer.dropped) {
    if (d.reason === 'later') continue;
    const line =
      d.reason === 'unknown_guest' && d.name
        ? fill(S.unknown_guest, { name: d.name })
        : d.reason === 'ambiguous_guest' && d.name
          ? d.candidates?.length === 1
            ? fill(S.near_guest, { name: d.name, candidate: d.candidates[0]! })
            : d.candidates?.length
              ? fill(S.ambiguous_guest, { name: d.name, candidates: d.candidates.slice(0, 5).join(', ') })
              : fill(S.ambiguous_guest_plain, { name: d.name })
          : d.reason === 'nobody' || d.reason === 'unknown_guest' || d.reason === 'ambiguous_guest'
            ? S.nobody
            : // tables past a cap: the card has the most there may be, and says how many that is
              d.kind === 'add_tables' && d.reason === 'too_many'
              ? fill(S.tablesMany, { max: AGENT.newTables })
              : d.kind === 'add_tables' && d.reason === 'too_large'
                ? fill(S.tableSeats, { max: AGENT.tableSeats })
                : d.reason === 'too_many' || d.reason === 'too_large'
                  ? S.too_many
                  : d.reason === 'bad_phone'
                    ? S.bad_phone
                    : d.reason === 'unavailable'
                      ? S.unavailable
                      : S.invalid;
    if (!seen.has(line)) {
      seen.add(line);
      lines.push(line);
    }
  }
  if (answer.details) {
    // the start chat: the card, or the first thing still missing
    const missing = missingDetails(answer.details)[0];
    if (answer.cards.some((c) => c.kind === 'create')) lines.push(S.startReady);
    else if (answer.cards.some((c) => c.kind === 'upgrade')) lines.push(S.notice);
    else if (missing) lines.push(S.ask[missing]);
    else if (!answer.cards.length) lines.push(S.nothing);
    return lines.join(' ').slice(0, AGENT.agentMax);
  }
  if (answer.cards.some((c) => writes(c.kind))) lines.push(S.withCards);
  else if (answer.cards.some((c) => c.kind === 'upgrade')) lines.push(S.notice);
  else if (answer.cards.length) {
    if (!lines.length) lines.push(S.seeBelow);
  } else if (!lines.length) lines.push(S.nothing);
  if (answer.dropped.some((d) => d.reason === 'later')) lines.push(S.later);
  return lines.join(' ').slice(0, AGENT.agentMax);
}

export function AgentProvider({
  userId,
  persist,
  event: initial,
  children,
}: {
  userId: string;
  /** false: nothing is kept in the browser (staff looking at a customer's account) */
  persist: boolean;
  event: AgentEvent | null;
  children: ReactNode;
}) {
  const { t, fmt, locale: ui, plural } = useUi();
  const A = t.agent;
  const router = useRouter();
  const eventId = initial?.id ?? null;
  const key = threadKey(userId, eventId);

  const [items, setItems] = useState<ThreadItem[]>([]);
  const [restored, setRestored] = useState(false);
  const [restoredCount, setRestoredCount] = useState(0);
  const [chips, setChips] = useState<string[]>([]);
  const [details, setDetails] = useState<StartDetails>(EMPTY_DETAILS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AgentError | null>(null);
  const [trimmed, setTrimmed] = useState(false);
  const [proposal, setProposal] = useState<AgentApi['proposal']>(null);
  const [tab, setTab] = useState<CanvasTab>('invitation');
  const [canvasOpen, setCanvasOpen] = useState(false);
  const showCanvas = useCallback((next: CanvasTab) => {
    setTab(next);
    setCanvasOpen(true);
  }, []);
  const closeCanvas = useCallback(() => setCanvasOpen(false), []);
  const [loaded, setLoaded] = useState(false);
  const phones = useRef<PhoneBook>(newPhoneBook()).current;
  const request = useRef<AbortController | null>(null);
  const lastPaste = useRef<{ text: string; ids: string[] } | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const detailsRef = useRef(details);
  detailsRef.current = details;
  const seatingOffRef = useRef(false);
  const eventRef = useRef<EventData | null>(null);
  const moved = useRef(false);

  // ── the browser's copy ──
  useEffect(() => {
    purgeThreads(persist ? userId : null);
    const stored = persist ? loadThread(key) : null;
    if (stored) {
      setItems(stored.items);
      setChips(stored.chips.filter((c) => c !== A.scripted.notList));
      if (stored.details) setDetails(stored.details);
      // the thread that came along from the start chat a moment ago is not "an earlier conversation"
      const earlier = !takeHandoff(eventId);
      setRestored(earlier);
      setRestoredCount(earlier ? stored.items.length : 0);
    }
    setLoaded(true);
    // once per screen: the key is this screen's
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!loaded || !persist || moved.current) return;
    saveThread(key, items, chips, eventId ? null : details);
  }, [loaded, persist, key, items, chips, details, eventId]);
  // a request on its way when the screen goes is nobody's
  useEffect(() => () => request.current?.abort(), []);

  // ── the event, as the canvas and the cards see it ──
  const [doc, setDoc] = useState(initial?.draft ?? null);
  const [updatedAt, setUpdatedAt] = useState(initial?.updatedAt ?? '');
  const [status, setStatus] = useState<InvitationStatus>(initial?.status ?? 'draft');
  const [slug, setSlug] = useState(initial?.slug ?? '');
  const [unpublished, setUnpublished] = useState(initial?.unpublished ?? false);
  const [guests, setGuests] = useState<EventData['guests']>(null);
  const [seating, setSeating] = useState<EventData['seating']>(initial?.features.seating ? null : 'off');

  const reloadGuests = useCallback(async () => {
    if (!eventId) return;
    const res = await fetchGuests(eventId);
    setGuests(res.ok ? res.result : 'failed');
  }, [eventId]);
  const seatingOn = !!initial?.features.seating;
  const reloadSeating = useCallback(async () => {
    if (!eventId || !seatingOn) return;
    const res = await fetchSeating(eventId);
    setSeating(res.ok ? res.result : res.code === 'feature_off' ? 'off' : 'failed');
  }, [eventId, seatingOn]);
  useEffect(() => {
    void reloadGuests();
    void reloadSeating();
  }, [reloadGuests, reloadSeating]);
  seatingOffRef.current = seating === 'off';

  // back on this screen (from the editor, from another tab): the event may have changed meanwhile —
  // the cards and the canvas read it again, so nothing is approved against an old picture
  const updatedAtRef = useRef(updatedAt);
  updatedAtRef.current = updatedAt;
  useEffect(() => {
    if (!eventId) return;
    let at = Date.now();
    const refresh = () => {
      if (document.visibilityState !== 'visible' || Date.now() - at < 4000 || workingRef.current) return;
      at = Date.now();
      void reloadGuests();
      void reloadSeating();
      void fetchDraft(eventId).then((res) => {
        if (!res.ok || workingRef.current) return;
        if (Date.parse(res.result.updatedAt) === Date.parse(updatedAtRef.current)) return;
        setDoc(res.result.draft);
        setUpdatedAt(res.result.updatedAt);
        setUnpublished(true);
      });
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [eventId, reloadGuests, reloadSeating]);

  const templateId = doc?.templateId;
  const edit: EditContext | null = useMemo(() => {
    const entry = templateId ? getTemplate(templateId) : null;
    return entry && initial
      ? {
          template: entry.manifest,
          defaults: entry.defaults,
          liveGallery: initial.features.liveGallery,
          cinematic: initial.features.cinematic,
        }
      : null;
  }, [templateId, initial]);

  const event: EventData | null = useMemo(
    () =>
      initial && doc
        ? {
            id: initial.id,
            name: initial.name,
            slug,
            status,
            publicBaseUrl: initial.publicBaseUrl,
            features: initial.features,
            doc,
            updatedAt,
            unpublished,
            guests,
            seating,
            edit,
            setDraft: (next, at) => {
              setDoc(next);
              setUpdatedAt(at);
              setUnpublished(true);
            },
            published: (s) => {
              setStatus('published');
              setSlug(s);
              setUnpublished(false);
            },
            reloadGuests,
            reloadSeating,
          }
        : null,
    [initial, doc, slug, status, updatedAt, unpublished, guests, seating, edit, reloadGuests, reloadSeating],
  );
  eventRef.current = event;

  // ── cards ──
  const patchEntry = useCallback((entryId: string, patch: Partial<CardEntry>) => {
    setItems((list) =>
      list.map((item) =>
        item.role === 'agent' && item.cards.some((c) => c.id === entryId)
          ? { ...item, cards: item.cards.map((c) => (c.id === entryId ? { ...c, ...patch } : c)) }
          : item,
      ),
    );
  }, []);
  const entryOf = (entryId: string): CardEntry | undefined => {
    for (const item of itemsRef.current)
      if (item.role === 'agent') {
        const found = item.cards.find((c) => c.id === entryId);
        if (found) return found;
      }
    return undefined;
  };
  /** The other offers about the part of the event that was just written are stale. */
  const expireArea = useCallback((kind: CardKind, but: string) => {
    const area = AREA[kind];
    setItems((list) =>
      list.map((item) =>
        item.role === 'agent' &&
        item.cards.some(
          (c) =>
            c.id !== but &&
            c.phase === 'ready' &&
            writes(c.card.kind) &&
            (AREA[c.card.kind] === area || (area === 'guests' && AREA[c.card.kind] === 'seating')),
        )
          ? {
              ...item,
              cards: item.cards.map((c) =>
                c.id !== but &&
                c.phase === 'ready' &&
                writes(c.card.kind) &&
                (AREA[c.card.kind] === area || (area === 'guests' && AREA[c.card.kind] === 'seating'))
                  ? { ...c, phase: 'expired' as const }
                  : c,
              ),
            }
          : item,
      ),
    );
  }, []);

  const working = items.some((i) => i.role === 'agent' && i.cards.some((c) => c.phase === 'working'));
  const workingRef = useRef(working);
  workingRef.current = working;

  /** The canvas shows the part of the event a card is about (its tab only: a phone's chat stays on top). */
  const follow = useCallback((kind: CardKind) => {
    const area = kind === 'show_guests' ? 'guests' : AREA[kind];
    if (area === 'guests') setTab('guests');
    else if (area === 'seating') setTab('tables');
    else if (area === 'invitation') setTab('invitation');
  }, []);

  const run = useCallback(
    async (entryId: string, action: () => Promise<RunOutcome>) => {
      const entry = entryOf(entryId);
      if (!entry || entry.phase !== 'ready' || workingRef.current) return;
      workingRef.current = true;
      patchEntry(entryId, { phase: 'working', error: null });
      let outcome: RunOutcome;
      try {
        outcome = await action();
      } catch {
        outcome = { ok: false, error: A.card.failed };
      }
      if (outcome.ok) {
        patchEntry(entryId, {
          phase: 'done',
          result: outcome.result,
          count: outcome.count,
          label: outcome.label,
          code: undefined,
        });
        expireArea(entry.card.kind, entryId);
        setProposal((p) => (p?.entryId === entryId ? null : p));
        follow(entry.card.kind);
        const next = (A.next as Partial<Record<CardKind, string[]>>)[entry.card.kind];
        const seatingOff = seatingOffRef.current;
        const held = itemsRef.current.some(
          (i) => i.role === 'agent' && i.later && i.cards.some((c) => c.id === entryId),
        );
        if (next || held)
          setChips([
            // the answer held a second change back: one tap goes on to it
            ...(held ? [A.next.goOn] : []),
            ...(next ?? []).filter(
              (c) =>
                (!seatingOff || !A.next.needsSeating.includes(c)) &&
                (eventRef.current?.features.seatingAuto || !A.next.needsSeatingAuto.includes(c)),
            ),
          ]);
      } else {
        patchEntry(entryId, {
          phase: outcome.final ? 'failed' : 'ready',
          error: outcome.error,
          code: outcome.code,
        });
        if (outcome.final) setProposal((p) => (p?.entryId === entryId ? null : p));
      }
    },
    [A, expireArea, follow, patchEntry],
  );

  const undo = useCallback(
    async (entryId: string, action: () => Promise<RunOutcome>) => {
      const entry = entryOf(entryId);
      if (!entry || entry.phase !== 'done' || workingRef.current) return;
      workingRef.current = true;
      patchEntry(entryId, { phase: 'working', error: null });
      let outcome: RunOutcome;
      try {
        outcome = await action();
      } catch {
        outcome = { ok: false, error: A.card.failed };
      }
      if (outcome.ok) patchEntry(entryId, { phase: 'undone' });
      else patchEntry(entryId, { phase: 'done', error: outcome.error });
    },
    [A, patchEntry],
  );

  const decline = useCallback(
    (entryId: string) => {
      const entry = entryOf(entryId);
      if (!entry || entry.phase !== 'ready') return;
      patchEntry(entryId, { phase: 'declined', error: null });
      setProposal((p) => (p?.entryId === entryId ? null : p));
    },
    [patchEntry],
  );

  const propose = useCallback(
    (entryId: string, next: InvitationDocument | null, focus: string | null = null) => {
      setProposal((p) => (next ? { entryId, doc: next, focus } : p?.entryId === entryId ? null : p));
    },
    [],
  );

  // ── the conversation ──
  const failLast = (itemId: string) =>
    setItems((list) => list.map((i) => (i.id === itemId && i.role === 'user' ? { ...i, failed: true } : i)));

  const ask = useCallback(
    async (thread: ThreadItem[], itemId: string) => {
      const control = new AbortController();
      request.current = control;
      setBusy(true);
      setError(null);
      try {
        const { turns, trimmed: cut } = buildTurns(thread);
        setTrimmed(cut);
        const res = await hostApi<
          Partial<AgentAnswer> & { ok?: boolean; code?: AgentFailure; answer?: AgentAnswer }
        >('/api/agent', {
          method: 'POST',
          body: {
            eventId,
            ui,
            tz: ui === 'he' ? DEFAULT_TIMEZONE : browserTimezone(),
            turns,
            ...(eventId ? {} : { details: detailsRef.current }),
          },
          signal: control.signal,
        });
        if (control.signal.aborted) return;
        if (res.status === 401) {
          window.location.assign(loginUrl());
          return;
        }
        const answer = res.ok ? res.body?.answer : undefined;
        if (!answer) {
          const code = res.status === 0 ? 'network' : (res.body?.code ?? 'ai_failed');
          const E = A.errors as Record<string, string | undefined>;
          failLast(itemId);
          setError({
            message: E[code] ?? A.errors.ai_failed,
            retry: ![
              'invalid',
              'refused',
              'archived',
              'not_found',
              'rate_limited',
              'ai_unavailable',
            ].includes(code),
          });
          return;
        }
        // the model's words, and under them what it could not know: a second change was held back
        let text =
          answer.scripted || !answer.reply.trim()
            ? scriptedReply(answer, A, fmt)
            : answer.dropped.some((d) => d.reason === 'later')
              ? `${answer.reply.trim()}\n\n${A.scripted.later}`
              : answer.unchanged
                ? // it reads as if something happened: nothing did, and the device says so
                  `${answer.reply.trim()}\n\n${A.scripted.unchanged}`
                : answer.reply.trim();
        // a publish card that cannot be approved (something is missing, or nothing new to publish): the
        // words above it are the card's own state, not a "yes" the card then takes back
        const now = eventRef.current;
        if (
          now &&
          answer.cards.some((c) => c.kind === 'publish') &&
          !answer.dropped.some((d) => d.reason !== 'later')
        ) {
          if (now.status === 'published' && !now.unpublished) text = A.scripted.publishUpToDate;
          else if (
            now.edit &&
            validateDocument(now.doc, now.edit.template, { mode: 'publish' }).errors.length
          )
            text = A.scripted.publishBlocked;
        }
        const cards: CardEntry[] = answer.cards.map((card: AgentCard) => ({
          id: newItemId(),
          card,
          phase: 'ready',
        }));
        const fresh = new Set(cards.filter((c) => writes(c.card.kind)).map((c) => c.card.kind));
        setItems((list) => [
          // an older offer of the same kind gives way to the new one
          ...list.map((item) =>
            item.role === 'agent' && item.cards.some((c) => c.phase === 'ready' && fresh.has(c.card.kind))
              ? {
                  ...item,
                  cards: item.cards.map((c) =>
                    c.phase === 'ready' && fresh.has(c.card.kind) ? { ...c, phase: 'expired' as const } : c,
                  ),
                }
              : item,
          ),
          {
            id: newItemId(),
            role: 'agent',
            text,
            cards,
            ...(answer.dropped.some((d) => d.reason === 'later' && writes(d.kind)) && { later: true }),
            options: answer.options ?? [],
            suggestions: answer.suggestions ?? [],
          },
        ]);
        if (cards[0]) follow(cards[0].card.kind);
        setChips([...(answer.options ?? []), ...(answer.suggestions ?? [])].slice(0, 6));
        if (answer.details) setDetails(answer.details);
      } catch (err) {
        // stopped by the host
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          failLast(itemId);
          setError({ message: A.errors.ai_failed, retry: true });
        }
      } finally {
        if (request.current === control) {
          request.current = null;
          setBusy(false);
        }
      }
    },
    [A, eventId, fmt, follow, ui],
  );

  const send = useCallback(
    (raw: string, opts: { plain?: boolean; pasted?: boolean } = {}): boolean => {
      const text = raw.trim();
      if (!text || request.current || workingRef.current) return false;
      setError(null);
      setRestored(false);
      // only words that were pasted are read as a list: on a phone Enter is a new line, and a message
      // of a few short lines is still a message
      const pasted = eventId && opts.pasted && !opts.plain ? readPastedGuests(text) : null;
      if (pasted) {
        const rows = pasted.rows.slice(0, PASTE_MAX);
        const userId_ = newItemId();
        const agentId = newItemId();
        const more = pasted.rows.length > rows.length;
        lastPaste.current = { text, ids: [userId_, agentId] };
        setItems((list) => [
          ...list,
          { id: userId_, role: 'user', text, sent: fmt(A.scripted.pastedNote, { n: rows.length }) },
          {
            id: agentId,
            role: 'agent',
            text:
              plural(A.scripted.pasted, rows.length) +
              (more ? ` ${fmt(A.scripted.pastedMore, { n: rows.length })}` : ''),
            cards: [
              {
                id: newItemId(),
                card: { kind: 'add_guests', rows },
                phase: 'ready',
                skipped: pasted.skipped,
              },
            ],
            options: [],
            suggestions: [],
          },
        ]);
        setChips([A.scripted.notList]);
        return true;
      }
      if (text.length > AGENT.userMax) {
        setError({ message: A.composer.tooLong, retry: false });
        return false;
      }
      const item: ThreadItem = { id: newItemId(), role: 'user', text, sent: hidePhones(text, phones) };
      const thread = [...itemsRef.current, item];
      setItems(thread);
      setChips([]);
      void ask(thread, item.id);
      return true;
    },
    [A, ask, eventId, fmt, phones, plural],
  );

  /** "This is not a list": the pasted words go to the agent as an ordinary message. */
  const notList = useCallback(() => {
    const paste = lastPaste.current;
    if (!paste) return;
    // (too long to send as one message: the card stays, and the composer says why)
    if (paste.text.length > AGENT.userMax) {
      setError({ message: A.composer.tooLong, retry: false });
      return;
    }
    lastPaste.current = null;
    const ids = new Set(paste.ids);
    const rest = itemsRef.current.filter((i) => !ids.has(i.id));
    itemsRef.current = rest;
    setItems(rest);
    send(paste.text, { plain: true });
  }, [A, send]);

  const sendOrChip = useCallback(
    (text: string, opts?: { plain?: boolean; pasted?: boolean }) => {
      if (text === A.scripted.notList && lastPaste.current) {
        notList();
        return true;
      }
      return send(text, opts);
    },
    [A, notList, send],
  );

  // a question typed on the event's home: asked here once (it comes in this tab's own storage, never
  // in the address — a link cannot ask in the host's name)
  useEffect(() => {
    if (!loaded) return;
    const q = takeAsk(eventId);
    if (q.trim()) sendOrChip(q.slice(0, AGENT.userMax));
    // once, when the stored thread is in
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  const stop = useCallback(() => {
    const control = request.current;
    if (!control) return;
    request.current = null;
    control.abort();
    setBusy(false);
    const last = [...itemsRef.current].reverse().find((i) => i.role === 'user');
    if (last) failLast(last.id);
    setError({ message: A.thinking.stopped, retry: true, quiet: true });
  }, [A]);

  const retry = useCallback(() => {
    if (request.current || workingRef.current) return;
    const list = itemsRef.current;
    const last = list[list.length - 1];
    if (!last || last.role !== 'user' || !last.failed) return;
    const thread = list.map((i) => (i.id === last.id ? { ...i, failed: false } : i));
    setItems(thread);
    void ask(thread, last.id);
  }, [ask]);

  const reset = useCallback(() => {
    request.current?.abort();
    request.current = null;
    setBusy(false);
    setItems([]);
    setChips([]);
    setDetails(EMPTY_DETAILS);
    setError(null);
    setRestored(false);
    setProposal(null);
    lastPaste.current = null;
    clearThread(key);
  }, [key]);

  const created = useCallback(
    (id: string) => {
      // the thread goes on at the event: what was said, and what to do first
      moved.current = true;
      if (persist) {
        saveThread(
          threadKey(userId, id),
          [
            ...itemsRef.current.map((item) =>
              item.role === 'agent'
                ? {
                    ...item,
                    cards: item.cards.map((c) =>
                      c.card.kind === 'create' && c.phase === 'working'
                        ? { ...c, phase: 'done' as const }
                        : c,
                    ),
                  }
                : item,
            ),
            {
              id: newItemId(),
              role: 'agent',
              text: A.scripted.created,
              cards: [],
              options: [],
              suggestions: [],
            },
          ],
          A.next.create,
          null,
        );
        clearThread(key);
        markHandoff(id);
      }
      router.replace(`/app/invitations/${id}/agent`);
    },
    [A, key, persist, router, userId],
  );

  const value: AgentApi = {
    userId,
    event,
    items,
    ready: loaded,
    restored,
    restoredCount,
    busy,
    working,
    error,
    chips,
    details,
    phones,
    trimmed,
    send: sendOrChip,
    stop,
    retry,
    reset,
    run,
    undo,
    decline,
    proposal,
    propose,
    tab,
    setTab,
    canvasOpen,
    showCanvas,
    closeCanvas,
    created,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
