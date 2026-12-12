import { AGENT, type NewGuestRow } from './protocol';

/**
 * What the device does with phone numbers and pasted lists, before anything is sent.
 *
 * - A list of guests pasted into the chat (a name per line, maybe a phone and how many are invited) is
 *   read here, on the device, into the "add guests" card: it never goes through the model, so no guest's
 *   phone leaves the browser and a long list costs no waiting.
 * - A phone number typed in an ordinary message is swapped for a placeholder ([[tel1]]) before the
 *   message is sent; the model copies the placeholder where the phone belongs and the device puts the
 *   number back.
 *
 * Pure and light (no phone library here: the card checks each number properly when it shows).
 */

/**
 * Digits with the marks phones are written with, on ONE line (a line break or a tab never joins two
 * numbers): a candidate, read group by group below.
 */
// (no lookbehind: older iPhones don't read one — the character before is captured and kept)
// (a letter right before or after is no shield: "tel0521234567" holds a phone all the same)
const DIGIT_RUN = /(^|[^\d+])(\+?\(?\d[\d ()./\-\u00a0\u05be\u2010-\u2015]*\d|\d)(?!\d)/g;
const GROUP = /\d+/g;
/** The most groups one phone is written in ("+972 50 123 45 67" is five). */
const MAX_GROUPS = 8;
/** Between two groups of one phone: a space, a dash, a dot or a slash (or a bracket closing the prefix). */
const INNER = /^(?:[ \u00a0]?[-./\u05be\u2010-\u2015][ \u00a0]?|[ \u00a0]|\)[ \u00a0]?|[ \u00a0]?\()$/;

/** Whether these digits, written in these groups, are a phone number (and not a date, a time or a count). */
function phoneDigits(digits: string, groups: readonly string[], plus: boolean): boolean {
  const n = digits.length;
  if (plus) return digits.startsWith('972') ? n === 11 || n === 12 : n >= 9 && n <= 15;
  if (digits.startsWith('972')) return n === 11 || n === 12;
  // Israel: a mobile or 07x number (10 digits), a landline (9)
  if (/^0[57]/.test(digits)) return n === 10;
  if (/^0[23489]/.test(digits)) return n === 9;
  // a business line ("1-700-123-456")
  if (/^1[5-9]00/.test(digits)) return n === 10;
  // digits in one piece, long enough to be nothing else
  if (groups.length === 1) return n >= 9 && n <= 15;
  // 3-3-4, as North American numbers are written
  return groups.length === 3 && groups[0]!.length === 3 && groups[1]!.length === 3 && groups[2]!.length === 4;
}

export interface FoundPhone {
  start: number;
  end: number;
  /** the phone as written */
  text: string;
}

/**
 * Every phone number written in the text: with a plus, an Israeli number in any of its spellings, or
 * nine digits and more in one piece. A date ("17.06.2027 19:30"), a count next to a phone
 * ("כהן 4 0521234567") and two phones side by side are told apart.
 */
export function findPhones(text: string): FoundPhone[] {
  const out: FoundPhone[] = [];
  for (const m of text.matchAll(DIGIT_RUN)) {
    const run = m[2]!;
    const base = m.index + m[1]!.length;
    const groups = [...run.matchAll(GROUP)].map((g) => ({ at: g.index, text: g[0] }));
    let i = 0;
    while (i < groups.length) {
      const first = groups[i]!;
      const lead = run.slice(Math.max(0, first.at - 2), first.at);
      const plus = /\+\(?$/.test(lead);
      let found = -1;
      // (a phone is written in a handful of groups: looking no further keeps a long line of numbers cheap)
      for (let j = Math.min(groups.length - 1, i + MAX_GROUPS - 1); j >= i && found < 0; j--) {
        const part = groups.slice(i, j + 1);
        // every mark between the groups is one a phone is written with
        if (
          part.some(
            (g, k) => k > 0 && !INNER.test(run.slice(part[k - 1]!.at + part[k - 1]!.text.length, g.at)),
          )
        )
          continue;
        // a date: two short groups and a year ("17.06.2027", "3/6/27")
        const dated =
          !plus &&
          part.length >= 3 &&
          part[0]!.text.length <= 2 &&
          part[1]!.text.length <= 2 &&
          (part[2]!.text.length === 2 || part[2]!.text.length === 4) &&
          /^[./-]$/.test(run.slice(part[0]!.at + part[0]!.text.length, part[1]!.at));
        if (dated) continue;
        const digits = part.map((g) => g.text).join('');
        if (
          phoneDigits(
            digits,
            part.map((g) => g.text),
            plus,
          )
        )
          found = j;
      }
      if (found < 0) {
        i++;
        continue;
      }
      const last = groups[found]!;
      const from = first.at - (/\+\($/.test(lead) ? 2 : /[+(]$/.test(lead) ? 1 : 0);
      out.push({
        start: base + from,
        end: base + last.at + last.text.length,
        text: run.slice(from, last.at + last.text.length),
      });
      i = found + 1;
    }
  }
  return out;
}

export interface PhoneBook {
  /** placeholder number → the phone as typed */
  byToken: Map<number, string>;
  /** the phone's digits → its placeholder number (the same phone keeps one placeholder) */
  byDigits: Map<string, number>;
}
export const newPhoneBook = (): PhoneBook => ({ byToken: new Map(), byDigits: new Map() });

/** The most phones one conversation keeps placeholders for (a placeholder's number has three digits). */
const BOOK_MAX = 999;

/** The text with every phone swapped for its placeholder (the book remembers which is which). */
export function hidePhones(raw: string, book: PhoneBook): string {
  // (a mark no one sees, inside a number, would keep it from being found)
  const text = raw.replace(UNSEEN, '');
  let out = '';
  let at = 0;
  for (const phone of findPhones(text)) {
    const digits = phone.text.replace(/\D/g, '');
    let n = book.byDigits.get(digits);
    if (!n && book.byToken.size < BOOK_MAX) {
      n = book.byToken.size + 1;
      book.byDigits.set(digits, n);
      book.byToken.set(n, phone.text);
    }
    // (a book that is full: the number is left out rather than sent)
    out += `${text.slice(at, phone.start)}${n ? `[[tel${n}]]` : '[tel]'}`;
    at = phone.end;
  }
  return out + text.slice(at);
}

/** Every phone in the text replaced by a mark (the server's own net: nothing is kept to put back). */
export function scrubPhones(raw: string): string {
  const text = raw.replace(UNSEEN, '');
  let out = '';
  let at = 0;
  for (const phone of findPhones(text)) {
    out += `${text.slice(at, phone.start)}[tel]`;
    at = phone.end;
  }
  return out + text.slice(at);
}

/** Placeholders put back (one the book doesn't know becomes nothing). */
export const showPhones = (text: string, book: PhoneBook): string =>
  text.replace(/\[\[tel(\d{1,3})\]\]/g, (_, n: string) => book.byToken.get(Number(n)) ?? '').trim();

/**
 * Placeholders put back in every string of a value: what a second reader (the editor's, the seating's)
 * wrote from words that carried one. One the book doesn't know becomes nothing.
 */
export function showPhonesDeep<T>(value: T, book: PhoneBook): T {
  if (typeof value === 'string')
    return value.replace(/\[\[tel(\d{1,3})\]\]/g, (_, n: string) => book.byToken.get(Number(n)) ?? '') as T;
  if (Array.isArray(value)) return value.map((v) => showPhonesDeep(v, book)) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, showPhonesDeep(v, book)]),
    ) as T;
  return value;
}

// ─── a pasted list ────────────────────────────────────────────────────────────────────────────────

const BULLET = /^\s*(?:[-–—*•·▪◦]+|\d{1,3}[.)]|\(\d{1,3}\))\s*/;
const SEPARATORS = /[\t,;|]+|\s[-–—]\s/g;

interface PastedRow extends NewGuestRow {
  /** the line had a phone */
  hadPhone: boolean;
}

/** Marks a copied line carries unseen (direction marks, a zero-width space, a byte-order mark). */
// (not the joiners, U+200C and U+200D: an emoji of a family is made with them)
const UNSEEN =
  /[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]|(?<=[\d+(])[\u200c\u200d\u2060]+(?=[\d(])/g;

/** A table's title row ("שם", "טלפון", "Name"): not a guest. */
const HEADING =
  /^(?:שם|שם מלא|שם פרטי|שם משפחה|שמות|טלפון|נייד|מספר|מספר טלפון|כמות|מוזמנים|קבוצה|צד|name|full name|first name|last name|phone|mobile|number|guests|group|party|side)$/i;

/** One line of a list: the name, the phone as typed, how many are invited. null: not a guest's line. */
function readLine(line: string): PastedRow | null {
  const clean = line.replace(UNSEEN, '');
  // the phones first (a line that opens with one is not a numbered item), then the bullet
  const phones = findPhones(clean);
  const phone = phones[0]?.text ?? '';
  let rest = clean;
  for (const found of [...phones].reverse()) rest = `${rest.slice(0, found.start)} ${rest.slice(found.end)}`;
  rest = rest.replace(BULLET, '').trim();
  if (!rest) return null;
  let partySize: number | null = null;
  // a small number standing alone: how many are invited ("משפחת כהן 4", "דנה לוי, 2", "x3", "+1")
  // ("+1" is the guest and one more)
  rest = rest.replace(
    /(?:^|[\s,;|(])(x|×|\+)?\s?(\d{1,2})(?=$|[\s,;|)])/i,
    (whole, sign: string | undefined, n: string) => {
      const count = Number(n) + (sign === '+' ? 1 : 0);
      if (partySize !== null || count < 1 || count > 50) return whole;
      partySize = count;
      return ' ';
    },
  );
  const parts = rest
    .split(SEPARATORS)
    .map((p) => p.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const name = (parts[0] ?? '').slice(0, AGENT.nameMax).trim();
  if (!name || !/\p{L}/u.test(name)) return null;
  // a title row of a copied table (every part of it is a column's title)
  if (!phone && partySize === null && parts.every((p) => HEADING.test(p))) return null;
  // what follows the name on the line, when it is words: the guest's group ("דנה כהן, חברים")
  const group = parts.slice(1).find((p) => /\p{L}/u.test(p)) ?? null;
  return { name, phone, partySize, group: group ? group.slice(0, AGENT.groupMax) : null, hadPhone: !!phone };
}

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;
/** A line that opens like talk, not like a name ("היי", "איך מוסיפים…", "thanks"). */
const TALK =
  /^(?:ו?(?:תוסיף|תוסיפי|תוסיפו|הוסף|הוסיפו|להוסיף|תמחק|תמחקי|תמחקו|מחק|מחקו|למחוק|תסיר|תסירו|הסר|הסירו|להסיר|תשנה|תשני|תשנו|שנה|שנו|לשנות|תעדכן|תעדכנו|עדכן|עדכנו|לעדכן|תכתוב|תכתבו|כתוב|כתבו|לכתוב|תסמן|סמן|סמנו|לסמן|תושיב|הושב|הושיבו|להושיב|תשלח|שלח|שלחו|לשלוח)|היי|הי|שלום|תודה|בבקשה|מה|איך|למה|מתי|כמה|האם|איפה|אפשר|רציתי|רוצה|רוצים|אני|אנחנו|צריך|צריכה|צריכים|תוכל|תוכלו|יש|אין|hi|hello|hey|thanks|thank|please|how|what|why|when|where|can|could|i|we)(?:\s|$)/i;

/**
 * A message that is a list of guests, read into rows — or null when it is an ordinary message. A list
 * is three lines or more of which nearly all read as a guest: with phones, that is enough; without
 * them, four lines or more of a few words each and no sentence among them. A first line that ends with
 * a colon ("להוסיף:") is a heading.
 */
export function readPastedGuests(text: string): { rows: NewGuestRow[]; skipped: number } | null {
  let lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length && /[:：]$/.test(lines[0]!) && !/\d{7,}/.test(lines[0]!.replace(/\D/g, '')))
    lines = lines.slice(1);
  // a copied table's title row is not one of the lines that must read as a guest
  if (
    lines.length &&
    lines[0]!
      .split(/[\t,;|]+/)
      .map((p) => p.trim())
      .filter(Boolean)
      .every((p) => HEADING.test(p))
  )
    lines = lines.slice(1);
  if (lines.length < 3) return null;
  const rows: PastedRow[] = [];
  let skipped = 0;
  for (const line of lines) {
    const row = readLine(line);
    if (row) rows.push(row);
    else skipped++;
  }
  if (rows.length < 3 || rows.length < lines.length * 0.8) return null;
  const withPhone = rows.filter((r) => r.hadPhone).length;
  if (withPhone < rows.length * 0.5) {
    // names only: every line must look like a name, not like talk
    if (rows.length < 4) return null;
    if (rows.some((r) => wordCount(r.name) > 5 || /[.?!؟]/.test(r.name) || TALK.test(r.name))) return null;
    // a schedule ("קבלת פנים 19:00") is not a list of guests
    if (lines.some((l) => /\b\d{1,2}:\d{2}\b/.test(l))) return null;
  } else {
    // with phones: lines that open like talk, or run long, make it a message and not a list (one such
    // name in a long list is a name)
    const talky = rows.filter((r) => TALK.test(r.name) || wordCount(r.name) > 7).length;
    if (talky >= Math.max(2, rows.length * 0.2)) return null;
  }
  return {
    rows: rows.map(({ name, phone, partySize, group }) => ({ name, phone, partySize, group })),
    skipped,
  };
}
