import type { GuestStatusFilter } from './protocol';

/**
 * Which guests an answer means. The model never sees a guest's id, phone or link: it gets a short
 * reference per guest (made from the record, so it stays the same guest from turn to turn) and may also
 * name people in words, or by their group or their answer. Everything is resolved here, on the server,
 * against the whole list as it is now — a reference that isn't in the list, or a name several guests
 * share, is never guessed.
 */

export interface WhoGuest {
  id: string;
  name: string;
  group: string | null;
  status: 'coming' | 'declined' | 'no_answer';
  /** the invitation reached them (sent, opened or answered through it) */
  sent: boolean;
}

/** As the model fills it: '' and [] mean "not given". */
export interface WhoSelector {
  refs: readonly string[];
  names: readonly string[];
  group: string;
  status: GuestStatusFilter;
}

const REF_RE = /^g[0-9a-f]{6,32}$/;
export const isRef = (v: string) => REF_RE.test(v.trim().toLowerCase());

/** id → reference: "g" and the record id's first six hex digits (more when two guests share them). */
export function guestRefs(guests: readonly { id: string }[]): Map<string, string> {
  const hex = (id: string) => id.replace(/[^0-9a-f]/gi, '').toLowerCase();
  const out = new Map<string, string>();
  const taken = new Map<string, string>();
  for (const g of guests) {
    const h = hex(g.id);
    let len = 6;
    let ref = `g${h.slice(0, len)}`;
    while (taken.has(ref) && taken.get(ref) !== g.id && len < h.length) {
      len += 2;
      ref = `g${h.slice(0, len)}`;
    }
    taken.set(ref, g.id);
    out.set(g.id, ref);
  }
  return out;
}

/** Comparable form of a name: no niqqud or punctuation, single spaces, lower case. */
export const nameKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[֑-ׇ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** A Hebrew word without one attached particle ("לדנה", "ומשה", "שהכהנים" → one letter off). */
const PREFIX = /^[ובלמשכה](?=[א-ת]{2,})/;
const variants = (token: string): string[] => {
  const bare = token.replace(PREFIX, '');
  return bare === token ? [token] : [token, bare];
};

const WORDS_TO_SKIP = new Set(['משפחת', 'משפחה', 'את', 'של', 'the', 'family', 'mr', 'mrs', 'גב', 'מר']);

/** The words of a name worth matching on. */
export const nameTokens = (name: string): string[] =>
  nameKey(name)
    .split(' ')
    .filter((t) => t.length > 1 && !WORDS_TO_SKIP.has(t));

/**
 * The guests a name means, best first: the same name, then every word of it found in the guest's name
 * (a word may carry an attached particle). Empty when nothing fits.
 */
export function matchName<G extends { name: string }>(name: string, guests: readonly G[]): G[] {
  const key = nameKey(name);
  if (!key) return [];
  const exact = guests.filter((g) => nameKey(g.name) === key);
  if (exact.length) return exact;
  const tokens = nameTokens(name);
  if (!tokens.length) return [];
  return guests.filter((g) => {
    const words = nameKey(g.name).split(' ');
    return tokens.every((t) => variants(t).some((v) => words.some((w) => w === v || w.startsWith(v))));
  });
}

const groupFits = (group: string | null, wanted: string) => {
  const a = nameKey(group ?? '');
  const b = nameKey(wanted);
  if (!a || !b) return false;
  return a === b || a.includes(b) || variants(b).some((v) => a === v || a.includes(v));
};

const statusFits = (g: WhoGuest, status: GuestStatusFilter) => {
  switch (status) {
    case 'any':
      return true;
    case 'not_sent':
      return !g.sent;
    default:
      return g.status === status;
  }
};

export type WhoResult<G> =
  | { ok: true; guests: G[] }
  | {
      ok: false;
      reason: 'empty' | 'unknown_guest' | 'ambiguous_guest' | 'nobody';
      name?: string;
      candidates?: string[];
    };

/**
 * A selector read against the list. The references and names together name people; the group and the
 * answer narrow them (or, with no one named, choose by themselves). A selector with nothing in it
 * means nothing — never "everyone" — unless `allowAll` (a list to look at). `strict`: each name must be
 * exactly one guest (a write); otherwise a name may bring every guest it fits (a list to look at).
 */
export function resolveWho<G extends WhoGuest>(
  who: WhoSelector,
  guests: readonly G[],
  refs: ReadonlyMap<string, string>,
  { strict, allowAll = false }: { strict: boolean; allowAll?: boolean },
): WhoResult<G> {
  const byRef = new Map<string, G>();
  for (const g of guests) {
    const ref = refs.get(g.id);
    if (ref) byRef.set(ref, g);
  }
  const named = new Map<string, G>();
  const wanted = [...who.refs, ...who.names].map((v) => v.trim()).filter(Boolean);
  for (const item of wanted) {
    const direct = byRef.get(item.toLowerCase());
    if (direct) {
      named.set(direct.id, direct);
      continue;
    }
    // a reference that is no guest's: not a name to search for
    if (isRef(item)) return { ok: false, reason: 'unknown_guest' };
    const found = matchName(item, guests);
    if (!found.length) return { ok: false, reason: 'unknown_guest', name: item.slice(0, 60) };
    if (strict && found.length > 1)
      return {
        ok: false,
        reason: 'ambiguous_guest',
        name: item.slice(0, 60),
        candidates: found.slice(0, 5).map((g) => g.name),
      };
    for (const g of found) named.set(g.id, g);
  }
  const group = who.group.trim();
  const narrowing = !!group || who.status !== 'any';
  if (!wanted.length && !narrowing)
    return allowAll ? { ok: true, guests: [...guests] } : { ok: false, reason: 'empty' };
  const pool = wanted.length ? [...named.values()] : [...guests];
  const out = pool.filter((g) => (!group || groupFits(g.group, group)) && statusFits(g, who.status));
  return out.length ? { ok: true, guests: out } : { ok: false, reason: 'nobody' };
}

/** One guest by a reference or a name (an update of one record). */
export function resolveOne<G extends WhoGuest>(
  value: string,
  guests: readonly G[],
  refs: ReadonlyMap<string, string>,
): WhoResult<G> {
  return resolveWho({ refs: [], names: [value], group: '', status: 'any' }, guests, refs, { strict: true });
}

/**
 * The guests worth naming to the model when the list is longer than it is shown: the ones whose names
 * share a word with what the host wrote lately.
 */
export function mentioned<G extends { name: string }>(
  texts: readonly string[],
  guests: readonly G[],
  max: number,
): G[] {
  const words = new Set<string>();
  for (const text of texts) for (const t of nameTokens(text)) for (const v of variants(t)) words.add(v);
  if (!words.size) return [];
  const out: G[] = [];
  for (const g of guests) {
    if (out.length >= max) break;
    if (
      nameKey(g.name)
        .split(' ')
        .some((w) => w.length > 1 && words.has(w))
    )
      out.push(g);
  }
  return out;
}
