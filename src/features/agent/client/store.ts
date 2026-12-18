import {
  AGENT,
  SCREENS,
  WRITE_KINDS,
  type AgentCard,
  type CardEvent,
  type CardKind,
  type StartDetails,
  type Turn,
} from '../model/protocol';

/**
 * The agent's thread on the host's device: what is on the screen, what of it is sent to the model, and
 * what is kept in the browser between visits. Only words are kept — never a card's contents (a guest's
 * name, a phone): a card of an earlier visit comes back as one line ("adding guests · done"), and an
 * offer that was not approved has to be asked for again.
 */

/** Where a card stands. Cards that only show or lead somewhere stay `ready`. */
export type CardPhase = 'ready' | 'working' | 'done' | 'failed' | 'declined' | 'expired' | 'undone';

export interface CardEntry {
  id: string;
  card: AgentCard;
  phase: CardPhase;
  /** the done line's numbers (each card reads its own) */
  result?: Record<string, number | string>;
  /** why it failed, in the screen's words */
  error?: string | null;
  /** the API's code for the failure, told to the model */
  code?: string;
  /** a few words of the card's own for the model (a design's name) */
  label?: string;
  /** how many things it changed, told to the model */
  count?: number;
  /** a pasted list: the lines that were not read */
  skipped?: number;
}

export type ThreadItem =
  | {
      id: string;
      role: 'user';
      /** as the host wrote it */
      text: string;
      /** as it is sent: phones as placeholders, a pasted list as a note */
      sent: string;
      /** not answered (an error, or stopped): not part of the conversation until tried again */
      failed?: boolean;
    }
  | {
      id: string;
      role: 'agent';
      text: string;
      cards: CardEntry[];
      /** cards of an earlier visit, as lines */
      past?: CardEvent[];
      options: string[];
      suggestions: string[];
      /** the answer held a second change back (one change at a time) */
      later?: boolean;
    };

let seq = 0;
export const newItemId = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;

/** The part of the event a card writes to: a write there makes the other offers about it stale. */
export type Area = 'start' | 'invitation' | 'guests' | 'seating';
export const AREA: Partial<Record<CardKind, Area>> = {
  create: 'start',
  edit: 'invitation',
  publish: 'invitation',
  add_guests: 'guests',
  update_guests: 'guests',
  remove_guests: 'guests',
  set_answers: 'guests',
  add_tables: 'seating',
  arrange: 'seating',
  auto_seat: 'seating',
};

export const writes = (kind: CardKind) => WRITE_KINDS.includes(kind);

/** What the model is told about a card. */
export function cardEvent(entry: CardEntry): CardEvent {
  const state =
    entry.phase === 'ready' || entry.phase === 'working'
      ? 'proposed'
      : (entry.phase as Exclude<CardPhase, 'ready' | 'working'>);
  return {
    kind: entry.card.kind,
    state,
    ...(entry.count !== undefined && { count: Math.min(Math.max(0, Math.round(entry.count)), 100_000) }),
    ...(entry.code && /^[a-z_]{1,40}$/.test(entry.code) && { code: entry.code }),
    ...(entry.label && { label: entry.label.slice(0, AGENT.labelMax) }),
  };
}

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text);

/**
 * The conversation as it is sent: the last turns that fit (the count, and the total length), ending
 * with the host's message. `trimmed`: older messages were left out.
 */
export function buildTurns(items: readonly ThreadItem[]): { turns: Turn[]; trimmed: boolean } {
  const all: Turn[] = [];
  for (const item of items) {
    if (item.role === 'user') {
      if (item.failed) continue;
      const text = clip(item.sent.trim(), AGENT.userMax);
      if (!text) continue;
      const last = all[all.length - 1];
      // two of the host's messages in a row (an answer that never came): one turn
      if (last?.role === 'user') last.text = clip(`${last.text}\n${text}`, AGENT.userMax);
      else all.push({ role: 'user', text });
    } else {
      const events = [...(item.past ?? []), ...item.cards.filter((c) => writes(c.card.kind)).map(cardEvent)];
      all.push({
        role: 'agent',
        text: clip(item.text, AGENT.agentMax),
        events: events.slice(-AGENT.eventsPerTurn),
      });
    }
  }
  let turns = all.slice(-AGENT.maxTurns);
  const size = () => turns.reduce((n, t) => n + t.text.length, 0);
  while (turns.length > 1 && (size() > AGENT.totalMax || turns[0]!.role !== 'user')) turns = turns.slice(1);
  return { turns, trimmed: turns.length < all.length };
}

// ─── the browser's copy ──────────────────────────────────────────────────────────────────────────

/** The storage keys start with this (features/legal/cookies.ts names it). */
export const AGENT_STORAGE_PREFIX = 'badook.agent.v1:';
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const KEEP_ITEMS = 60;

interface StoredItem {
  role: 'user' | 'agent';
  text: string;
  events?: CardEvent[];
  /** the cards that hold nothing of the event's: a way to a screen, a notice */
  cards?: AgentCard[];
}
const UPGRADE_REASONS = ['seating_auto', 'seating_off', 'seating_switched_off', 'events_limit'];
/** A card that may be kept between visits, read back from the browser (null: not one). */
function plainCard(v: unknown): AgentCard | null {
  const c = v as { kind?: unknown; screen?: unknown; reason?: unknown } | null;
  if (!c || typeof c !== 'object') return null;
  if (c.kind === 'link' && (SCREENS as readonly unknown[]).includes(c.screen))
    return { kind: 'link', screen: c.screen } as AgentCard;
  if (c.kind === 'upgrade' && UPGRADE_REASONS.includes(c.reason as string))
    return { kind: 'upgrade', reason: c.reason } as AgentCard;
  return null;
}
interface Stored {
  at: number;
  items: StoredItem[];
  chips?: string[];
  details?: StartDetails;
}

export const threadKey = (userId: string, eventId: string | null) =>
  `${AGENT_STORAGE_PREFIX}${userId}:${eventId ?? 'new'}`;

const storage = (): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};

/** Threads of another account on this browser, and old ones, go. */
export function purgeThreads(keepUserId: string | null) {
  const s = storage();
  if (!s) return;
  try {
    const now = Date.now();
    for (let i = s.length - 1; i >= 0; i--) {
      const key = s.key(i);
      if (!key?.startsWith(AGENT_STORAGE_PREFIX)) continue;
      const mine = keepUserId !== null && key.startsWith(`${AGENT_STORAGE_PREFIX}${keepUserId}:`);
      let fresh = false;
      try {
        fresh = now - (JSON.parse(s.getItem(key) ?? '{}') as Stored).at < TTL_MS;
      } catch {
        fresh = false;
      }
      if (!mine || !fresh) s.removeItem(key);
    }
  } catch {
    // a browser that refuses storage: nothing is kept
  }
}

export interface LoadedThread {
  items: ThreadItem[];
  chips: string[];
  details: StartDetails | null;
}

export function loadThread(key: string): LoadedThread | null {
  const s = storage();
  if (!s) return null;
  try {
    const raw = s.getItem(key);
    if (!raw) return null;
    const stored = JSON.parse(raw) as Stored;
    if (!stored || typeof stored.at !== 'number' || Date.now() - stored.at > TTL_MS) {
      s.removeItem(key);
      return null;
    }
    const items: ThreadItem[] = [];
    for (const it of Array.isArray(stored.items) ? stored.items : []) {
      if (!it || typeof it.text !== 'string') continue;
      if (it.role === 'user') items.push({ id: newItemId(), role: 'user', text: it.text, sent: it.text });
      else if (it.role === 'agent')
        items.push({
          id: newItemId(),
          role: 'agent',
          text: it.text,
          cards: (Array.isArray(it.cards) ? it.cards : [])
            .map(plainCard)
            .filter((c): c is AgentCard => !!c)
            .slice(0, 3)
            .map((card) => ({ id: newItemId(), card, phase: 'ready' as const })),
          past: Array.isArray(it.events) ? it.events.slice(0, AGENT.eventsPerTurn) : [],
          options: [],
          suggestions: [],
        });
    }
    if (!items.length) return null;
    return {
      items,
      chips: Array.isArray(stored.chips) ? stored.chips.filter((c) => typeof c === 'string').slice(0, 6) : [],
      details: stored.details ?? null,
    };
  } catch {
    return null;
  }
}

export function saveThread(
  key: string,
  items: readonly ThreadItem[],
  chips: readonly string[],
  details: StartDetails | null,
) {
  const s = storage();
  if (!s) return;
  try {
    const kept = items.filter((i) => i.role === 'agent' || !i.failed).slice(-KEEP_ITEMS);
    if (!kept.length) {
      s.removeItem(key);
      return;
    }
    const stored: Stored = {
      at: Date.now(),
      items: kept.map((i) =>
        i.role === 'user'
          ? // a phone's placeholder means nothing on the next visit (the numbers stay in this page's memory)
            { role: 'user', text: i.sent.replace(/\[\[tel\d+\]\]/g, '[tel]') }
          : {
              role: 'agent',
              text: i.text,
              events: [
                ...(i.past ?? []),
                ...i.cards
                  .filter((c) => writes(c.card.kind))
                  .map((c): CardEvent => {
                    const e = cardEvent(c);
                    // a change that was running when the page went: nobody saw how it ended
                    if (c.phase === 'working') return { ...e, state: 'failed', code: 'interrupted' };
                    // a card still waiting is not on the screen of the next visit: the model must not
                    // send the host to a button that is gone
                    return e.state === 'proposed' ? { ...e, state: 'expired' } : e;
                  }),
              ].slice(-AGENT.eventsPerTurn),
              cards: i.cards.map((c) => plainCard(c.card)).filter((c): c is AgentCard => !!c),
            },
      ),
      chips: [...chips],
      ...(details && { details }),
    };
    s.setItem(key, JSON.stringify(stored));
  } catch {
    // full, or refused: the thread stays on the screen only
  }
}

export function clearThread(key: string) {
  try {
    storage()?.removeItem(key);
  } catch {
    // nothing kept
  }
}

const ASK_KEY = 'badook.agent.ask';

/**
 * Words written on the event's home, on their way to its chat. They travel in this tab's own storage,
 * never in the address: a link from somewhere else cannot put words in the host's mouth, and nothing
 * the host wrote lands in a history or a log.
 */
export function markAsk(eventId: string, text: string): boolean {
  try {
    window.sessionStorage.setItem(ASK_KEY, JSON.stringify({ eventId, text, at: Date.now() }));
    return true;
  } catch {
    return false;
  }
}

/** The words waiting for this event's chat (taken once; a minute old at most). */
export function takeAsk(eventId: string | null): string {
  try {
    const raw = window.sessionStorage.getItem(ASK_KEY);
    if (raw === null) return '';
    window.sessionStorage.removeItem(ASK_KEY);
    const v = JSON.parse(raw) as { eventId?: unknown; text?: unknown; at?: unknown };
    if (v.eventId !== eventId || typeof v.text !== 'string' || typeof v.at !== 'number') return '';
    return Date.now() - v.at < 60_000 ? v.text : '';
  } catch {
    return '';
  }
}

const HANDOFF_KEY = 'badook.agent.handoff';

/** The start chat just created this event: its thread opens there as the same conversation, going on. */
export function markHandoff(eventId: string) {
  try {
    window.sessionStorage.setItem(HANDOFF_KEY, eventId);
  } catch {
    // no storage: the thread opens as an earlier conversation
  }
}

/** Whether this event's thread came along from the start chat just now (asked once). */
export function takeHandoff(eventId: string | null): boolean {
  try {
    const id = window.sessionStorage.getItem(HANDOFF_KEY);
    if (id === null) return false;
    window.sessionStorage.removeItem(HANDOFF_KEY);
    return id === eventId;
  } catch {
    return false;
  }
}
