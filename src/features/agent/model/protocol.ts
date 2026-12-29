import { z } from 'zod';
import { EVENT_TYPES, type EventType } from '@/features/invitations/contracts/types';
import { HHmmSchema, ISODateSchema } from '@/features/invitations/contracts/schemas';
import { CAPS } from '@/features/invitations/contracts/validate';
import { COUPLE_EVENTS } from '@/features/invitations/templates/seed-copy';

/**
 * The smart agent ("Agent Mode"): one chat through which a host runs the whole event — the invitation,
 * the guests, the tables — and approves every result on the same screen.
 *
 * How it is built (docs: this file is the contract between the three sides):
 * - The HOST'S DEVICE is the loop. Each message is one request to POST /api/agent; the answer is a short
 *   reply plus CARDS. A card is a proposal: nothing is written until the host approves it, and the write
 *   then goes through the product's ordinary endpoints from the host's own browser.
 * - The SERVER only reads and asks the model. It builds the event's snapshot (never a phone, an email or
 *   a personal link), asks once, and holds the answer to this file's shapes (tidy.ts): guests are
 *   resolved to real records, limits and plan gates are applied, and a reply that promises something no
 *   card carries is replaced.
 * - The MODEL answers one JSON object (schema.ts) — what to say and which cards to show.
 *
 * Isomorphic: no server-only imports here.
 */

export const AGENT = {
  /** the conversation as it is sent: turns, and the length of each */
  maxTurns: 24,
  userMax: 1500,
  agentMax: 1200,
  totalMax: 16_000,
  eventsPerTurn: 8,
  labelMax: 80,
  /** the model's answer: how long a request may wait for it (the host cuts a request at ~30 s) */
  budgetMs: 22_000,
  /** an attempt (or a second one) starts only with this much time left */
  minAttemptMs: 9_000,
  maxTokens: 4096,
  /** a burst of messages (a script, a stuck key) */
  perMinute: 12,
  /** guests listed to the model by name; past it: the totals, the groups and the names the host mentioned */
  guestRows: 250,
  /** what one card may carry */
  addGuests: 40,
  updateGuests: 40,
  removeGuests: 100,
  setAnswers: 100,
  newTables: 40,
  tableSeats: 40,
  templates: 3,
  options: 5,
  suggestions: 3,
  chipMax: 40,
  replyMax: 700,
  editMax: 1200,
  arrangeMax: 800,
  nameMax: 120,
  groupMax: 60,
} as const;

// ─── the screens a card may send the host to (the address is built on the device, never by the model) ───

export const SCREENS = [
  'guests',
  'guests_import',
  'guests_send',
  'whatsapp',
  'responses',
  'share',
  'editor',
  'publish',
  'seating',
  'planning',
  'gallery',
  'event_day',
  'insights',
  'settings',
  'billing',
  'events',
  'new_event',
  'support',
] as const;
export type Screen = (typeof SCREENS)[number];

/** Each screen's address (`:id` is the event's). Screens without an event work from the start chat too. */
export const SCREEN_PATHS: Record<Screen, string> = {
  guests: '/app/invitations/:id/guests',
  guests_import: '/app/invitations/:id/guests?import=1',
  guests_send: '/app/invitations/:id/guests?send=1',
  whatsapp: '/app/invitations/:id/guests/whatsapp',
  responses: '/app/invitations/:id/responses',
  share: '/app/invitations/:id/share',
  editor: '/app/invitations/:id/edit',
  publish: '/app/invitations/:id/edit?publish=1',
  seating: '/app/invitations/:id/seating',
  planning: '/app/invitations/:id/plan',
  gallery: '/app/invitations/:id/gallery',
  event_day: '/app/invitations/:id/live',
  insights: '/app/invitations/:id/insights',
  settings: '/app/invitations/:id/settings',
  billing: '/app/billing',
  events: '/app/invitations',
  new_event: '/app/invitations/new',
  support: '/app/support/new',
};

export const screenHref = (screen: Screen, eventId: string | null): string | null => {
  const path = SCREEN_PATHS[screen];
  if (!path.includes(':id')) return path;
  return eventId ? path.replace(':id', eventId) : null;
};

// ─── guests in an answer ───────────────────────────────────────────────────────────────────────────

export const GUEST_STATUSES = ['any', 'coming', 'declined', 'no_answer', 'not_sent'] as const;
export type GuestStatusFilter = (typeof GUEST_STATUSES)[number];

/** A guest as a card names them: the record's id and the name as it is in the list now. */
export interface CardGuest {
  id: string;
  name: string;
}

// ─── cards ────────────────────────────────────────────────────────────────────────────────────────

export const CARD_KINDS = [
  'create',
  'edit',
  'publish',
  'add_guests',
  'update_guests',
  'remove_guests',
  'set_answers',
  'add_tables',
  'arrange',
  'auto_seat',
  'show_guests',
  'link',
  'upgrade',
] as const;
export type CardKind = (typeof CARD_KINDS)[number];

/** The cards that write (each needs the host's approval); the rest only show or lead somewhere. */
export const WRITE_KINDS: readonly CardKind[] = [
  'create',
  'edit',
  'publish',
  'add_guests',
  'update_guests',
  'remove_guests',
  'set_answers',
  'add_tables',
  'arrange',
  'auto_seat',
];

export interface NewGuestRow {
  name: string;
  /** as the host typed it (a placeholder is put back on the device); '' when none */
  phone: string;
  partySize: number | null;
  group: string | null;
}

export interface GuestChange extends CardGuest {
  set: { name?: string; phone?: string; partySize?: number; group?: string };
}

export interface GuestAnswer extends CardGuest {
  /** null: back to "no answer" */
  attending: boolean | null;
  /** how many are coming (null: as invited) */
  count: number | null;
}

export interface TemplateChoice {
  id: string;
  name: string;
  premium: boolean;
  animated: boolean;
}

/** What gating a card ran into, for the upgrade card's words. */
/** (`seating_switched_off`: the plan has the seating; this event's own switch is off — no package changes that) */
export type UpgradeReason = 'seating_auto' | 'seating_off' | 'seating_switched_off' | 'events_limit';

export type AgentCard =
  | { kind: 'create'; details: StartDetails; templates: TemplateChoice[] }
  | { kind: 'edit'; instruction: string }
  | { kind: 'publish' }
  | { kind: 'add_guests'; rows: NewGuestRow[] }
  | { kind: 'update_guests'; changes: GuestChange[] }
  | { kind: 'remove_guests'; guests: CardGuest[] }
  | { kind: 'set_answers'; answers: GuestAnswer[] }
  | { kind: 'add_tables'; count: number; seats: number }
  | { kind: 'arrange'; instruction: string }
  | { kind: 'auto_seat'; includePending: boolean }
  | { kind: 'show_guests'; ids: string[] | null; status: GuestStatusFilter; group: string | null }
  | { kind: 'link'; screen: Screen }
  | { kind: 'upgrade'; reason: UpgradeReason };

/** Why a proposal of the model's was left out (the device words it; the next turn tells the model). */
export type DropReason =
  | 'unknown_guest'
  | 'ambiguous_guest'
  | 'nobody'
  /** more than one card may carry: the card carries the most it may (for tables: AGENT.newTables) */
  | 'too_many'
  /** a size past what the product takes (a table of more than AGENT.tableSeats seats): the card has the largest */
  | 'too_large'
  | 'empty'
  | 'invalid'
  | 'bad_phone'
  | 'unavailable'
  /** a second change in one answer: one step at a time (it is offered again after the first) */
  | 'later';

export interface Dropped {
  kind: CardKind;
  reason: DropReason;
  /** the name the model gave, when a guest wasn't found or several fit */
  name?: string;
  /** the guests a name could mean (their names as they are in the list) */
  candidates?: string[];
}

// ─── the start chat: the few details an event needs before it exists ───────────────────────────────

export interface StartDetails {
  eventType: EventType | null;
  primary: string | null;
  secondary: string | null;
  parents: string | null;
  age: number | null;
  date: string | null;
  startTime: string | null;
  venueName: string | null;
  venueAddress: string | null;
}

export const EMPTY_DETAILS: StartDetails = {
  eventType: null,
  primary: null,
  secondary: null,
  parents: null,
  age: null,
  date: null,
  startTime: null,
  venueName: null,
  venueAddress: null,
};

export const RawDetailsSchema = z
  .object({
    eventType: z.unknown(),
    primary: z.unknown(),
    secondary: z.unknown(),
    parents: z.unknown(),
    age: z.unknown(),
    date: z.unknown(),
    startTime: z.unknown(),
    venueName: z.unknown(),
    venueAddress: z.unknown(),
  })
  .partial();

export const PARENTS_MAX = 40;
export const VENUE_MAX = 80;

const line = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim();
  return s ? [...s].slice(0, max).join('').trim() : null;
};

/** Every detail held to what an invitation takes; anything else is dropped (unknown). */
export function sanitizeDetails(raw: unknown): StartDetails {
  const r = RawDetailsSchema.safeParse(raw);
  const d = r.success ? r.data : {};
  const eventType =
    typeof d.eventType === 'string' && (EVENT_TYPES as readonly string[]).includes(d.eventType)
      ? (d.eventType as EventType)
      : null;
  const age = typeof d.age === 'number' ? d.age : typeof d.age === 'string' ? Number(d.age) : NaN;
  const date = ISODateSchema.safeParse(typeof d.date === 'string' ? d.date.trim() : d.date);
  const time = HHmmSchema.safeParse(typeof d.startTime === 'string' ? d.startTime.trim() : d.startTime);
  return {
    eventType,
    primary: line(d.primary, CAPS.hostName),
    secondary: eventType && COUPLE_EVENTS.includes(eventType) ? line(d.secondary, CAPS.hostName) : null,
    parents: eventType === 'bar_mitzvah' || eventType === 'bat_mitzvah' ? line(d.parents, PARENTS_MAX) : null,
    age: eventType === 'birthday' && Number.isInteger(age) && age >= 1 && age <= 120 ? age : null,
    date: date.success ? date.data : null,
    startTime: time.success ? time.data : null,
    venueName: line(d.venueName, VENUE_MAX),
    venueAddress: line(d.venueAddress, VENUE_MAX),
  };
}

/** The model's details over the ones known: what it leaves empty stays as it was. */
export function mergeDetails(known: StartDetails, found: StartDetails): StartDetails {
  const out: StartDetails = { ...known };
  for (const key of Object.keys(found) as (keyof StartDetails)[]) {
    const v = found[key];
    if (v !== null && v !== undefined) (out as unknown as Record<string, unknown>)[key] = v;
  }
  // the event changed: what belongs to the old kind goes
  return sanitizeDetails(out);
}

export type RequiredDetail = 'eventType' | 'primary' | 'secondary' | 'date' | 'startTime';

/** What is still missing before the event can be created, in the order it is asked. */
export function missingDetails(d: StartDetails): RequiredDetail[] {
  const out: RequiredDetail[] = [];
  if (!d.eventType) out.push('eventType');
  if (!d.primary) out.push('primary');
  if (d.eventType && COUPLE_EVENTS.includes(d.eventType) && !d.secondary) out.push('secondary');
  if (!d.date) out.push('date');
  if (!d.startTime) out.push('startTime');
  return out;
}

// ─── the request ──────────────────────────────────────────────────────────────────────────────────

export const EVENT_STATES = ['proposed', 'done', 'declined', 'failed', 'undone', 'expired'] as const;
export type EventState = (typeof EVENT_STATES)[number];

/** What happened to a card, as the device reports it (rendered for the model by the server). */
export const CardEventSchema = z.strictObject({
  kind: z.enum(CARD_KINDS),
  state: z.enum(EVENT_STATES),
  count: z.number().int().min(0).max(100_000).optional(),
  /** an API code ("guest_limit") — letters and underscores only */
  code: z
    .string()
    .regex(/^[a-z_]{1,40}$/)
    .optional(),
  /** a few words of the card's own (a template's name, the event's) */
  label: z.string().trim().max(AGENT.labelMax).optional(),
});
export type CardEvent = z.infer<typeof CardEventSchema>;

export const TurnSchema = z.discriminatedUnion('role', [
  z.strictObject({ role: z.literal('user'), text: z.string().trim().min(1).max(AGENT.userMax) }),
  z.strictObject({
    role: z.literal('agent'),
    text: z.string().max(AGENT.agentMax),
    events: z.array(CardEventSchema).max(AGENT.eventsPerTurn).default([]),
  }),
]);
export type Turn = z.infer<typeof TurnSchema>;

const Timezone = z
  .string()
  .min(1)
  .max(64)
  // a zone this server does not know ("Etc/Unknown", as some browsers say) is no reason to refuse the
  // host: the product's own zone is used
  .transform((tz) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return tz;
    } catch {
      return 'Asia/Jerusalem';
    }
  });

export const AgentRequestSchema = z
  .strictObject({
    /** null: the start chat (no event yet) */
    eventId: z.uuid().nullable(),
    ui: z.enum(['he', 'en']),
    tz: Timezone,
    turns: z.array(TurnSchema).min(1).max(AGENT.maxTurns),
    /** the start chat: the details gathered so far */
    details: RawDetailsSchema.optional(),
  })
  .refine((r) => r.turns[r.turns.length - 1]?.role === 'user', { path: ['turns'] })
  .refine((r) => r.turns.reduce((n, t) => n + t.text.length, 0) <= AGENT.totalMax, { path: ['turns'] });
export type AgentRequest = z.infer<typeof AgentRequestSchema>;

// ─── the answer ───────────────────────────────────────────────────────────────────────────────────

export interface AgentAnswer {
  reply: string;
  cards: AgentCard[];
  /** answers to the reply's question, to tap */
  options: string[];
  /** what the host might do next */
  suggestions: string[];
  dropped: Dropped[];
  /** the start chat: the details as they are now */
  details?: StartDetails;
  /** the reply is the device's own words for what was left out (it has none from the model) */
  scripted?: boolean;
  /** the reply reads as if something happened, and nothing in this answer changes the event */
  unchanged?: boolean;
}

export type AgentFailure =
  | 'unauthorized'
  | 'plan'
  | 'not_found'
  | 'invalid'
  | 'ai_unavailable'
  | 'rate_limited'
  | 'busy'
  | 'ai_slow'
  | 'ai_failed'
  | 'refused'
  | 'not_understood'
  | 'archived';
