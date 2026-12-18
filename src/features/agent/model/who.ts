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

/**
 * id → reference: "g" and the record id's first six hex digits; guests whose ids open alike each get as
 * many more as tell them apart. It depends on the ids alone, never on the list's order.
 */
export function guestRefs(guests: readonly { id: string }[]): Map<string, string> {
  const hex = (id: string) => id.replace(/[^0-9a-f]/gi, '').toLowerCase();
  const out = new Map<string, string>();
  const place = (items: { id: string; h: string }[], len: number) => {
    const by = new Map<string, { id: string; h: string }[]>();
    for (const item of items) {
      const key = item.h.slice(0, len);
      const group = by.get(key);
      if (group) group.push(item);
      else by.set(key, [item]);
    }
    for (const [key, group] of by) {
      if (group.length === 1 || group.every((item) => item.h.length <= len))
        for (const item of group) out.set(item.id, `g${key}`);
      else place(group, len + 2);
    }
  };
  const seen = new Set<string>();
  place(
    guests.filter((g) => !seen.has(g.id) && seen.add(g.id)).map((g) => ({ id: g.id, h: hex(g.id) })),
    6,
  );
  return out;
}

/** Comparable form of a name: no niqqud or punctuation, single spaces, lower case. */
export const nameKey = (name: string) =>
  name
    .toLowerCase()
    // the Hebrew hyphen sits inside the niqqud's range: it separates words like any hyphen
    .replace(/\u05BE/g, ' ')
    .replace(/[\u0591-\u05C7]/g, '')
    // a geresh or an apostrophe is a part of its word ("ז'אן", "O'Neil", "ג׳ו"), not a break in it
    .replace(/['’‘`׳״"]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** A Hebrew word without one attached particle ("לדנה", "ומשה", "שהכהנים" → one letter off). */
const PREFIX = /^[ובלמשכה](?=[א-ת]{2,})/;
const variants = (token: string): string[] => {
  const bare = token.replace(PREFIX, '');
  return bare === token ? [token] : [token, bare];
};

const FAMILY_WORDS = new Set(['משפחת', 'משפחה', 'family']);
const WORDS_TO_SKIP = new Set([...FAMILY_WORDS, 'את', 'של', 'the', 'mr', 'mrs', 'גב', 'מר']);

/** The words of a name worth matching on (a digit and an initial are words too: "אורח 3", "ד. כהן"). */
export const nameTokens = (name: string): string[] =>
  nameKey(name)
    .split(' ')
    .filter((t) => t && !WORDS_TO_SKIP.has(t));

/**
 * The guests a name means, best first: the same name; then every word of it found whole in the guest's
 * name; then every word of it opening a word of the guest's name ("דני" for "דניאל", words of three
 * letters and more). A word is taken as it is written: its first letter is never dropped as a particle
 * ("שגיא" is not "גיא", "לוי" is not "ויקי") — a name that is not on the list is said not to be.
 * Empty when nothing fits.
 */
export function matchName<G extends { name: string }>(name: string, guests: readonly G[]): G[] {
  const sure = matchSure(name, guests);
  return sure.length ? sure : matchNear(name, guests);
}

/** The first two ways of matchName: the same name, or every word of it whole in the guest's name. */
function matchSure<G extends { name: string }>(name: string, guests: readonly G[]): G[] {
  const key = nameKey(name);
  if (!key) return [];
  const exact = guests.filter((g) => nameKey(g.name) === key);
  if (exact.length) return exact;
  const tokens = nameTokens(name);
  if (!tokens.length) return [];
  return guests.filter((g) => {
    const words = nameKey(g.name).split(' ');
    return tokens.every((t) => words.includes(t));
  });
}

/** The third way: words that only open a word of the guest's name ("אבי" for "אביטל"). */
function matchNear<G extends { name: string }>(name: string, guests: readonly G[]): G[] {
  const tokens = nameTokens(name);
  if (!tokens.length) return [];
  const listed = guests.map((g) => ({ g, words: nameKey(g.name).split(' ') }));
  return listed
    .filter(({ words }) =>
      tokens.every((t) => words.includes(t) || (t.length >= 3 && words.some((w) => w.startsWith(t)))),
    )
    .map(({ g }) => g);
}

/**
 * A group's name against the one asked for, word by word: every word asked for is a word of the group's
 * name, as it is or with one attached particle off either of them ("כלה" is "צד הכלה", "מהעבודה" is
 * "העבודה") — never a part of a word ("הורים" is not "מורים", "כלה" is not "קהילה").
 */
const groupFits = (group: string | null, wanted: string) => {
  const a = nameKey(group ?? '');
  const b = nameKey(wanted);
  if (!a || !b) return false;
  if (a === b) return true;
  const have = a.split(' ');
  // a word and what is left of it without one particle, or two ("מהצבא" → "הצבא" → "צבא")
  const forms = (w: string) => {
    const one = w.replace(PREFIX, '');
    return [w, one, one.replace(PREFIX, '')];
  };
  return b
    .split(' ')
    .every((w) => have.some((h) => forms(w).includes(h) || (w.length >= 3 && forms(h).includes(w))));
};

/**
 * Who is in the group asked for, on this list: a group called exactly that is the one meant ("חברים" is
 * not also "חברים מהצבא"); when there is none, the groups whose names hold its words.
 */
export function groupMatcher(
  guests: readonly { group: string | null }[],
  wanted: string,
): (g: { group: string | null }) => boolean {
  const key = nameKey(wanted);
  if (!key) return () => false;
  // as asked for, and without the particle it may carry ("החברים", "מהחברים" are "חברים")
  const one = key.replace(PREFIX, '');
  const keys = new Set([key, one, one.replace(PREFIX, '')]);
  const exact = guests.some((g) => keys.has(nameKey(g.group ?? '')));
  return (g) => (exact ? keys.has(nameKey(g.group ?? '')) : groupFits(g.group, wanted));
}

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
  const group = who.group.trim();
  const narrowing = !!group || who.status !== 'any';
  const inGroup = groupMatcher(guests, group);
  const fits = (g: G) => (!group || inGroup(g)) && statusFits(g, who.status);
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
    // a change is made to the guest named, never to one whose name only begins like it ("אבי" is not
    // "אביטל") or who shares a family's name ("משפחת כהן" is not "דנה כהן"): those are asked about
    const sure = strict ? matchSure(item, guests) : matchName(item, guests);
    const family = nameKey(item)
      .split(' ')
      .some((w) => FAMILY_WORDS.has(w));
    const found =
      strict && family && !sure.some((g) => nameKey(g.name) === nameKey(item))
        ? sure.filter((g) =>
            nameKey(g.name)
              .split(' ')
              .some((w) => FAMILY_WORDS.has(w)),
          )
        : sure;
    if (!found.length) {
      const near = strict ? [...sure, ...matchNear(item, guests).filter((g) => !sure.includes(g))] : [];
      return near.length
        ? {
            ok: false,
            reason: 'ambiguous_guest',
            name: item.slice(0, 60),
            candidates: near.slice(0, 5).map((g) => g.name),
          }
        : { ok: false, reason: 'unknown_guest', name: item.slice(0, 60) };
    }
    if (strict && found.length > 1) {
      // the group or the answer given with the name may tell which of them is meant
      const one = narrowing ? found.filter(fits) : [];
      if (one.length === 1) {
        named.set(one[0]!.id, one[0]!);
        continue;
      }
      return {
        ok: false,
        reason: 'ambiguous_guest',
        name: item.slice(0, 60),
        candidates: (one.length ? one : found).slice(0, 5).map((g) => g.name),
      };
    }
    for (const g of found) named.set(g.id, g);
  }
  if (!wanted.length && !narrowing)
    return allowAll ? { ok: true, guests: [...guests] } : { ok: false, reason: 'empty' };
  const pool = wanted.length ? [...named.values()] : [...guests];
  const out = pool.filter(fits);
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
