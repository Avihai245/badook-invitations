/**
 * The agent chat (features/agent): what the server sends the chat and what the chat shows. Isomorphic —
 * the turn route writes these as NDJSON lines, the panel reads them.
 *
 * Risk levels (docs/chat-agent/ANALYSIS.md §4): R0 reads, R1 reversible writes (done at once, with
 * undo), R2 significant or hard to reverse (one confirmation card), R3 money, outside people or legal
 * (a card the host clicks themself). Human-only steps (R4) are never tools.
 */
export const RISKS = ['R0', 'R1', 'R2', 'R3'] as const;
export type Risk = (typeof RISKS)[number];

/** One line of a card: a label and its value. */
export interface CardLine {
  label: string;
  value: string;
}

/** What the chat draws for a tool's result or a proposal. */
export interface Card {
  title: string;
  lines?: CardLine[];
  /** a short list (guests, templates, tables…) */
  items?: string[];
  /** a page of the app where the host can see it (relative path) */
  link?: { href: string; label: string };
  /** a picture to show (a template's poster) */
  image?: string;
  /** colours to show as small swatches (a palette that was applied or is offered), #rrggbb */
  swatches?: string[];
  /**
   * Options the host picks with one tap (offer_choices): the chat sends the choice's reply as the host's
   * next message, so the conversation goes on in the chat instead of in a screen.
   */
  choices?: Choice[];
}

/** One option the host can tap: what the button says, what it sends, and its colours if it is a palette. */
export interface Choice {
  label: string;
  reply: string;
  swatches?: string[];
  /** a row of designs' last tile: the next page of designs (list_templates) */
  more?: boolean;
  /** the design this option is (a template id): the choices show as a row of its posters */
  template?: string;
  /** that design's preview picture, when it has one (else its poster draws the scenery) */
  image?: string;
  /** that design is premium (a crown on its poster) */
  premium?: boolean;
}

/** A pending action that waits for the host's click. */
export interface Proposal {
  actionId: string;
  risk: Risk;
  tool: string;
  card: Card;
  /** when it stops being valid (ISO) */
  expiresAt: string;
}

export type AgentEvent =
  /** the thread this turn belongs to (first line of every turn) */
  | { type: 'thread'; threadId: string; invitationId: string | null }
  /** text the assistant wrote */
  | { type: 'text'; text: string }
  /** a tool started (for the "working…" line) */
  | { type: 'tool'; name: string; label: string }
  /** a tool's visible result */
  | { type: 'card'; card: Card; undo?: { actionId: string; label: string } }
  /** an action waiting for the host's confirmation */
  | { type: 'proposal'; proposal: Proposal }
  /**
   * The chat moves to a studio page once this turn ends, with the same conversation: `carryOn` (open_studio)
   * — there it asks the server to go on with the host's request (a turn input `handoff`: the host's own
   * words, never text the model wrote); a new event's own studio (create_invitation) only moves.
   */
  | { type: 'open'; href: string; carryOn: boolean }
  /** something the chat should reload (the editor's draft, the guest list…) */
  | { type: 'changed'; what: 'draft' | 'guests' | 'seating' | 'messages' | 'planning' | 'events' }
  /** the turn stopped at its time budget: the chat posts { continue: true } to go on */
  | { type: 'continue' }
  /** a failure the host should see */
  | { type: 'error'; code: string; message: string }
  /** the end of the turn */
  | { type: 'done' };

/** A thread's past, as the panel redraws it after a reload. */
export interface ThreadView {
  threadId: string;
  invitationId: string | null;
  items: Array<
    | { kind: 'user'; text: string }
    | { kind: 'assistant'; text: string }
    | { kind: 'card'; card: Card }
    | { kind: 'proposal'; proposal: Proposal; status: string }
  >;
}

/** The longest message the host can type. */
export const MAX_USER_TEXT = 4000;
