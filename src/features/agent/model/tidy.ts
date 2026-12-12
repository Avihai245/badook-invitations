import type { EventType } from '@/features/invitations/contracts/types';
import {
  AGENT,
  GUEST_STATUSES,
  SCREENS,
  WRITE_KINDS,
  missingDetails,
  mergeDetails,
  sanitizeDetails,
  type AgentAnswer,
  type AgentCard,
  type CardKind,
  type Dropped,
  type GuestAnswer,
  type GuestChange,
  type GuestStatusFilter,
  type NewGuestRow,
  type Screen,
  type StartDetails,
  type TemplateChoice,
} from './protocol';
import { START_SCREENS } from './schema';
import { resolveOne, resolveWho, type WhoGuest, type WhoSelector } from './who';

/**
 * The model's answer held to what the product takes. Nothing here trusts the model: every guest is
 * looked up in the real list, every number is capped, a proposal the plan doesn't have becomes an
 * upgrade card, and a reply that says something was done — or that speaks of a card that didn't
 * survive — is dropped for the device's own words. Pure (tests/unit/agent-tidy.test.ts).
 */

// ─── small readers ────────────────────────────────────────────────────────────────────────────────

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, max: number): string => {
  if (typeof v !== 'string') return '';
  const text = v
    // control characters (a line break is the reply's own)
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
  return [...text].slice(0, max).join('').trim();
};
const oneLine = (v: unknown, max: number) =>
  str(v, max * 2)
    .replace(/\s+/g, ' ')
    .slice(0, max)
    .trim();
const int = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) ? v : 0);

/** A phone the host typed never reaches the model: the device sends a placeholder and puts it back. */
export const PHONE_PLACEHOLDER = /\[\[tel(\d{1,3})\]\]/g;
const isPlaceholder = (v: string) => /^\[\[tel\d{1,3}\]\]$/.test(v);

const URL_RE = /(https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|org|io|co|il|me|app|link|ly|biz|info|xyz)\b/i;
const digitsOf = (text: string) =>
  text
    .replace(/\D+/g, ' ')
    .split(' ')
    .filter((d) => d.length >= 7);

/** A chip's words: short, plain, nothing that could carry an address or a number. */
function chips(v: unknown, max: number): string[] {
  const out: string[] = [];
  for (const item of arr(v)) {
    const text = oneLine(item, AGENT.chipMax).replace(/[*_`#<>[\]]/g, '');
    if (!text || URL_RE.test(text) || /\d{5,}/.test(text)) continue;
    if (!out.includes(text)) out.push(text);
    if (out.length >= max) break;
  }
  return out;
}

/** Something already done, said in the first person: only a card does things, and only once approved. */
const DONE_CLAIM =
  /(?:^|[\s,.!:(])(?:שלחתי|פרסמתי|הוספתי|מחקתי|הסרתי|עדכנתי|שמרתי|שיניתי|יצרתי|סידרתי|הושבתי|סימנתי|ביטלתי|העברתי)(?=[\s,.!:)]|$)|\bI(?:'ve| have)? (?:sent|published|added|removed|deleted|updated|saved|changed|created|seated|marked|moved)\b/i;

function tidyReply(v: unknown, refNames: ReadonlyMap<string, string>): string {
  let reply = str(v, AGENT.replyMax * 2)
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\n{3,}/g, '\n\n');
  // a guest's reference is the model's handle, never a word for the host
  reply = reply.replace(/\bg[0-9a-f]{6,32}\b/gi, (ref) => refNames.get(ref.toLowerCase()) ?? '');
  reply = reply.replace(PHONE_PLACEHOLDER, '').replace(/ {2,}/g, ' ');
  return [...reply].slice(0, AGENT.replyMax).join('').trim();
}

const statusOf = (v: unknown): GuestStatusFilter =>
  (GUEST_STATUSES as readonly string[]).includes(v as string) ? (v as GuestStatusFilter) : 'any';

function selector(v: unknown): WhoSelector {
  const r = rec(v);
  return {
    refs: arr(r.refs)
      .map((x) => oneLine(x, 40))
      .filter(Boolean)
      .slice(0, 200),
    names: arr(r.names)
      .map((x) => oneLine(x, AGENT.nameMax))
      .filter(Boolean)
      .slice(0, 200),
    group: oneLine(r.group, AGENT.groupMax),
    status: statusOf(r.status),
  };
}
const emptySelector = (w: WhoSelector) => !w.refs.length && !w.names.length && !w.group && w.status === 'any';

// ─── an event's chat ──────────────────────────────────────────────────────────────────────────────

export interface EventContext {
  guests: readonly WhoGuest[];
  /** id → the model's reference (who.ts) */
  refs: ReadonlyMap<string, string>;
  /** the seating screen is part of this event (its tool is on and the feature is there) */
  seating: boolean;
  /** changing the tables in words and the automatic seating (the Premium package) */
  seatingAuto: boolean;
  /** everything the host typed in this conversation (a link or a long number must come from them) */
  hostText: string;
}

const MAX_CARDS = 3;

/** An instruction for one of the two specialists: complete words, nothing the host didn't write. */
function instruction(v: unknown, max: number, hostText: string): { text: string; bad: boolean } {
  const text = str(v, max);
  if (!text) return { text: '', bad: false };
  if (text.length < 3) return { text: '', bad: true };
  const url = URL_RE.exec(text)?.[0];
  if (url && !hostText.toLowerCase().includes(url.toLowerCase())) return { text: '', bad: true };
  const known = hostText.replace(/\D+/g, ' ');
  if (digitsOf(text).some((d) => !known.includes(d))) return { text: '', bad: true };
  return { text, bad: false };
}

export function tidyEvent(raw: unknown, ctx: EventContext): AgentAnswer {
  const r = rec(raw);
  const cards: AgentCard[] = [];
  const dropped: Dropped[] = [];
  const drop = (kind: CardKind, reason: Dropped['reason'], more: Partial<Dropped> = {}) =>
    dropped.push({ kind, reason, ...more });
  const refNames = new Map<string, string>();
  for (const g of ctx.guests) {
    const ref = ctx.refs.get(g.id);
    if (ref) refNames.set(ref, g.name);
  }

  // the invitation, in words (the editor's own reader writes the changes)
  const edit = instruction(r.edit, AGENT.editMax, ctx.hostText);
  if (edit.text || edit.bad) {
    if (edit.bad) drop('edit', 'invalid');
    else cards.push({ kind: 'edit', instruction: edit.text });
  }

  // new guests
  const rows: NewGuestRow[] = [];
  const rawRows = arr(r.addGuests);
  let badPhone = false;
  for (const item of rawRows) {
    const g = rec(item);
    const name = oneLine(g.name, AGENT.nameMax);
    if (!name) continue;
    const phone = oneLine(g.phone, 40);
    if (phone && !isPlaceholder(phone)) badPhone = true;
    const party = int(g.partySize);
    rows.push({
      name,
      phone: isPlaceholder(phone) ? phone : '',
      partySize: party >= 1 && party <= 50 ? party : null,
      group: oneLine(g.group, AGENT.groupMax) || null,
    });
  }
  if (rawRows.length) {
    if (!rows.length) drop('add_guests', 'empty');
    else {
      if (rows.length > AGENT.addGuests) drop('add_guests', 'too_many');
      if (badPhone) drop('add_guests', 'bad_phone');
      cards.push({ kind: 'add_guests', rows: rows.slice(0, AGENT.addGuests) });
    }
  }

  // changes to guests on the list
  const changes: GuestChange[] = [];
  const rawChanges = arr(r.updateGuests);
  for (const item of rawChanges.slice(0, AGENT.updateGuests)) {
    const g = rec(item);
    const found = resolveOne(oneLine(g.guest, AGENT.nameMax), ctx.guests, ctx.refs);
    if (!found.ok) {
      drop('update_guests', found.reason === 'empty' ? 'invalid' : found.reason, {
        name: found.name,
        ...(found.candidates ? { candidates: found.candidates } : {}),
      });
      continue;
    }
    const guest = found.guests[0]!;
    const set: GuestChange['set'] = {};
    const name = oneLine(g.name, AGENT.nameMax);
    if (name && name !== guest.name) set.name = name;
    const phone = oneLine(g.phone, 40);
    if (isPlaceholder(phone)) set.phone = phone;
    else if (phone) drop('update_guests', 'bad_phone', { name: guest.name });
    const party = int(g.partySize);
    if (party >= 1 && party <= 50) set.partySize = party;
    const group = oneLine(g.group, AGENT.groupMax);
    if (group && group !== (guest.group ?? '')) set.group = group;
    if (!Object.keys(set).length) continue;
    if (changes.some((c) => c.id === guest.id)) continue;
    changes.push({ id: guest.id, name: guest.name, set });
  }
  if (rawChanges.length) {
    if (changes.length) cards.push({ kind: 'update_guests', changes });
    else if (!dropped.some((d) => d.kind === 'update_guests')) drop('update_guests', 'empty');
  }

  // answers the host sets for guests
  const answers: GuestAnswer[] = [];
  const rawAnswers = arr(r.setAnswers);
  for (const item of rawAnswers) {
    const a = rec(item);
    const who = selector(a.who);
    if (emptySelector(who)) continue;
    const found = resolveWho(who, ctx.guests, ctx.refs, { strict: true });
    if (!found.ok) {
      drop('set_answers', found.reason === 'empty' ? 'invalid' : found.reason, {
        name: found.name,
        ...(found.candidates ? { candidates: found.candidates } : {}),
      });
      continue;
    }
    const attending =
      a.answer === 'coming' ? true : a.answer === 'declined' ? false : a.answer === 'none' ? null : undefined;
    if (attending === undefined) continue;
    const count = int(a.count);
    for (const g of found.guests) {
      if (answers.some((x) => x.id === g.id)) continue;
      answers.push({
        id: g.id,
        name: g.name,
        attending,
        // a number only makes sense for one guest who is coming
        count: attending === true && found.guests.length === 1 && count >= 1 && count <= 50 ? count : null,
      });
    }
  }
  if (rawAnswers.length) {
    if (answers.length > AGENT.setAnswers) drop('set_answers', 'too_many');
    else if (answers.length) cards.push({ kind: 'set_answers', answers });
    else if (!dropped.some((d) => d.kind === 'set_answers')) drop('set_answers', 'empty');
  }

  // guests to remove
  const removing = selector(r.removeGuests);
  if (!emptySelector(removing)) {
    const found = resolveWho(removing, ctx.guests, ctx.refs, { strict: true });
    if (!found.ok)
      drop('remove_guests', found.reason === 'empty' ? 'invalid' : found.reason, {
        name: found.name,
        ...(found.candidates ? { candidates: found.candidates } : {}),
      });
    else if (found.guests.length > AGENT.removeGuests) drop('remove_guests', 'too_many');
    else cards.push({ kind: 'remove_guests', guests: found.guests.map((g) => ({ id: g.id, name: g.name })) });
  }

  // the tables
  const seating = rec(r.seating);
  const tables = int(seating.tables);
  const arrange = instruction(seating.instruction, AGENT.arrangeMax, ctx.hostText);
  const auto = seating.auto === 'confirmed' || seating.auto === 'everyone' ? seating.auto : 'no';
  const wantsSeating = tables > 0 || !!arrange.text || arrange.bad || auto !== 'no';
  if (wantsSeating) {
    if (!ctx.seating) cards.push({ kind: 'upgrade', reason: 'seating_off' });
    else {
      if (tables > 0) {
        const seats = int(seating.seats);
        cards.push({
          kind: 'add_tables',
          count: Math.min(tables, AGENT.newTables),
          seats: seats >= 1 && seats <= AGENT.tableSeats ? seats : 10,
        });
      }
      if (arrange.bad) drop('arrange', 'invalid');
      if (arrange.text || auto !== 'no') {
        if (!ctx.seatingAuto) cards.push({ kind: 'upgrade', reason: 'seating_auto' });
        else if (arrange.text) cards.push({ kind: 'arrange', instruction: arrange.text });
        else cards.push({ kind: 'auto_seat', includePending: auto === 'everyone' });
      }
    }
  }

  // publishing (the card itself checks the invitation as it is then)
  if (r.publish === true) {
    cards.push({ kind: 'publish' });
  }

  // a list to look at
  const show = rec(r.show);
  if (show.list === 'guests') {
    const who = selector(show.who);
    if (!who.refs.length && !who.names.length)
      cards.push({ kind: 'show_guests', ids: null, status: who.status, group: who.group || null });
    else {
      const found = resolveWho({ ...who, group: '', status: 'any' }, ctx.guests, ctx.refs, {
        strict: false,
        allowAll: true,
      });
      if (!found.ok)
        drop('show_guests', found.reason === 'empty' ? 'invalid' : found.reason, { name: found.name });
      else
        cards.push({
          kind: 'show_guests',
          ids: found.guests.slice(0, 500).map((g) => g.id),
          status: who.status,
          group: who.group || null,
        });
    }
  }

  // a screen to go to
  if (
    typeof r.screen === 'string' &&
    r.screen !== 'none' &&
    (SCREENS as readonly string[]).includes(r.screen)
  ) {
    cards.push({ kind: 'link', screen: r.screen as Screen });
  }

  // one change at a time: the first write stays, a later one is offered again once it is settled
  // (each proposal is then made on the event as it really is); a list or a link may come with it
  const kept: AgentCard[] = [];
  let wrote = false;
  for (const card of cards) {
    const writes = WRITE_KINDS.includes(card.kind);
    if (writes && wrote) drop(card.kind, 'later');
    else if (kept.length >= MAX_CARDS) drop(card.kind, 'later');
    else {
      kept.push(card);
      wrote ||= writes;
    }
  }

  let reply = tidyReply(r.reply, refNames);
  // the reply was written before anything was checked: when a proposal fell out, or it says something
  // was already done, the device says what is true instead
  const scripted = dropped.some((d) => d.reason !== 'later') || DONE_CLAIM.test(reply) || !reply;
  if (scripted) reply = '';
  return {
    reply,
    cards: kept,
    options: scripted ? [] : chips(r.options, AGENT.options),
    suggestions: chips(r.suggestions, AGENT.suggestions),
    dropped,
    ...(scripted ? { scripted: true } : {}),
  };
}

// ─── the start chat ───────────────────────────────────────────────────────────────────────────────

export interface CatalogTemplate {
  id: string;
  name: string;
  categories: readonly EventType[];
  premium: boolean;
  animated: boolean;
}

export interface StartContext {
  known: StartDetails;
  /** the designs a host may start from, in the gallery's order */
  catalog: readonly CatalogTemplate[];
  /** the host's plan publishes premium designs */
  paid: boolean;
  /** the plan has room for one more event */
  canCreate: boolean;
  /** the host's today ("YYYY-MM-DD"): an event cannot be on a day that passed */
  today: string;
}

/** Three designs for the event: the model's picks that fit it, then the gallery's first (free ones first on the free plan). */
export function pickTemplates(
  wanted: readonly string[],
  eventType: EventType,
  { catalog, paid }: Pick<StartContext, 'catalog' | 'paid'>,
): TemplateChoice[] {
  const fits = catalog.filter((t) => t.categories.includes(eventType));
  const byId = new Map(fits.map((t) => [t.id, t]));
  const out: CatalogTemplate[] = [];
  for (const id of wanted) {
    const t = byId.get(id);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= AGENT.templates) break;
  }
  const rest = paid ? fits : [...fits.filter((t) => !t.premium), ...fits.filter((t) => t.premium)];
  for (const t of rest) {
    if (out.length >= AGENT.templates) break;
    if (!out.includes(t)) out.push(t);
  }
  return out.map(({ id, name, premium, animated }) => ({ id, name, premium, animated }));
}

export function tidyStart(raw: unknown, ctx: StartContext): AgentAnswer {
  const r = rec(raw);
  const found = sanitizeDetails(
    Object.fromEntries(Object.entries(rec(r.details)).map(([k, v]) => [k, v === '' || v === 0 ? null : v])),
  );
  if (found.date && found.date < ctx.today) found.date = null;
  const details = mergeDetails(ctx.known, found);
  const cards: AgentCard[] = [];
  const missing = missingDetails(details);
  if (!missing.length && details.eventType) {
    if (!ctx.canCreate) cards.push({ kind: 'upgrade', reason: 'events_limit' });
    else {
      const wanted = arr(r.templates).map((x) => oneLine(x, 80));
      const templates = pickTemplates(wanted, details.eventType, ctx);
      if (templates.length) cards.push({ kind: 'create', details, templates });
    }
  }
  if (
    typeof r.screen === 'string' &&
    r.screen !== 'none' &&
    (START_SCREENS as readonly string[]).includes(r.screen) &&
    cards.length < MAX_CARDS
  )
    cards.push({ kind: 'link', screen: r.screen as Screen });
  let reply = tidyReply(r.reply, new Map());
  const scripted = DONE_CLAIM.test(reply) || !reply;
  if (scripted) reply = '';
  return {
    reply,
    cards,
    options: scripted ? [] : chips(r.options, AGENT.options),
    suggestions: chips(r.suggestions, AGENT.suggestions),
    dropped: [],
    details,
    ...(scripted ? { scripted: true } : {}),
  };
}
