import { EVENT_TYPES, type EventType } from '../../contracts/types';
import { readTools, type ToolKey } from '../../lib/tools';

/** The hour an event starts with until the host changes it (on the screen, with the date). */
export const USUAL_TIME = '19:00';

/**
 * What the host answered in the start wizard, kept for the next screen in this tab (the gallery's
 * create wizard reads it to prefill the date and names, and to set the plan up with the budget and the
 * guests). Session storage: it may be empty (a private window, another tab) — then nothing is prefilled.
 */
export interface StartAnswers {
  eventType: EventType;
  date: string | null;
  /** when it starts, HH:MM (none: answers kept from before it was asked) */
  time?: string | null;
  guests: number | null;
  budget: number | null;
  /** what the host needs for the event (lib/tools) */
  tools: ToolKey[];
  names: { primary: string; secondary: string; parents: string };
}

const KEY = 'badook:start';

export function saveAnswers(a: StartAnswers): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(a));
  } catch {
    /* nothing to prefill later */
  }
}

export function readAnswers(): StartAnswers | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const a = JSON.parse(raw) as StartAnswers;
    return { ...a, tools: readTools(a.tools) ?? ['invite'] };
  } catch {
    return null;
  }
}

export function clearAnswers(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    /* gone with the tab anyway */
  }
}

/**
 * The wizard's answers as typed so far, kept in this tab while the host is in it: a screen of the
 * wizard opened afresh on a later step's address (Forward after leaving it, a reload, Back from the
 * gallery) comes back with them instead of empty.
 */
export interface StartDraft {
  eventType: EventType;
  tools: ToolKey[];
  names: { primary: string; secondary: string; parents: string };
  date: string;
  /** HH:MM; empty: not typed */
  time?: string;
  guests: string;
  budget: string;
}

const DRAFT_KEY = 'badook:start-draft';

export function saveDraft(d: StartDraft): void {
  try {
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
    /* a fresh screen starts empty */
  }
}

export function readDraft(): StartDraft | null {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<Record<keyof StartDraft, unknown>> | null;
    if (!d || !(EVENT_TYPES as readonly unknown[]).includes(d.eventType)) return null;
    const text = (v: unknown) => (typeof v === 'string' ? v : '');
    const names = (d.names ?? {}) as Record<string, unknown>;
    return {
      eventType: d.eventType as EventType,
      tools: readTools(d.tools) ?? [],
      names: { primary: text(names.primary), secondary: text(names.secondary), parents: text(names.parents) },
      date: text(d.date),
      time: text(d.time),
      guests: text(d.guests),
      budget: text(d.budget),
    };
  } catch {
    return null;
  }
}

export function clearDraft(): void {
  try {
    window.sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* gone with the tab anyway */
  }
}

/** A whole, non-negative number typed by the host ("1,200" too); null when empty, undefined when not a number. */
export function parseWhole(text: string, max: number): number | null | undefined {
  const clean = text.replace(/[,\s₪]/g, '');
  if (!clean) return null;
  if (!/^\d+$/.test(clean)) return undefined;
  const n = Number(clean);
  return n <= max ? n : undefined;
}

/**
 * The plan a new event starts with from these answers: the planning template for its type, the budget
 * split in whole shekels, the expected guests as the budget's head-count (until there is a list).
 */
export function planInit(a: Pick<StartAnswers, 'budget' | 'guests'>, template: string) {
  return {
    op: 'init' as const,
    template,
    totalBudget: a.budget,
    guestBasis: 'manual' as const,
    ...(a.guests ? { manualAdults: a.guests, manualChildren: 0 } : {}),
    integrationsMode: 'recommended' as const,
  };
}
