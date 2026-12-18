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
const INNER =
  /^(?:[ \u00a0]?[-./\u05be\u2010-\u2015][ \u00a0]?|[ \u00a0]{1,2}|\)[ \u00a0]?-?[ \u00a0]?|[ \u00a0]?\()$/;

/** Whether these digits, written in these groups, are a phone number (and not a date, a time or a count). */
function phoneDigits(digits: string, groups: readonly string[], plus: boolean): boolean {
  // "00972…" is "+972…"
  if (digits.startsWith('00972')) return phoneDigits(digits.slice(2), groups, true);
  const n = digits.length;
  // ("+972 (0)52…" and "9720521234567" keep the zero that goes)
  const israeli = digits.startsWith('9720') ? n === 12 || n === 13 : n === 11 || n === 12;
  if (plus) return digits.startsWith('972') ? israeli : n >= 9 && n <= 15;
  if (digits.startsWith('972')) return israeli;
  // Israel: a mobile or 07x number (10 digits), a landline (9)
  if (/^0[57]/.test(digits)) return n === 10;
  if (/^0[23489]/.test(digits)) return n === 9;
  // a business line ("1-700-123-456")
  if (/^1(?:599|[5-9]00)/.test(digits)) return n === 10;
  // digits in one piece, long enough to be nothing else
  if (groups.length === 1) return n >= 9 && n <= 15;
  // 3-3-4, as North American numbers are written
  return groups.length === 3 && groups[0]!.length === 3 && groups[1]!.length === 3 && groups[2]!.length === 4;
}

/**
 * Whether these digits are an Israeli number with a digit too few or too many ("050-123456",
 * "052-76543210"): meant as a phone, though it is none.
 */
function nearPhoneDigits(digits: string, groups: readonly string[], plus: boolean): boolean {
  if (digits.startsWith('00972')) return nearPhoneDigits(digits.slice(2), groups, true);
  // a count written after it ("050-12345 2") is the count, not the phone's last digits
  const last = groups.at(-1)!;
  if (
    groups.length > 1 &&
    last.length <= 2 &&
    nearPhoneDigits(digits.slice(0, -last.length), groups.slice(0, -1), plus)
  )
    return false;
  const n = digits.length;
  if (digits.startsWith('972')) return n >= 10 && n <= 14;
  if (plus) return false;
  if (/^0[57]/.test(digits)) return n >= 7 && n <= 12;
  if (/^0[23489]/.test(digits)) return n >= 7 && n <= 10;
  return false;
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
export const findPhones = (text: string): FoundPhone[] => scan(text, phoneDigits);

/**
 * Every number in the text meant as an Israeli phone but with a digit too few or too many (run it on
 * text whose phones are already out): a pasted list's row keeps it as its phone, which the card marks
 * as invalid, and not as a part of the name.
 */
export const findNearPhones = (text: string): FoundPhone[] => scan(text, nearPhoneDigits);

function scan(
  text: string,
  accept: (digits: string, groups: readonly string[], plus: boolean) => boolean,
): FoundPhone[] {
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
          accept(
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
  const text = seen(raw);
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
  const text = seen(raw);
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
/** A cell in quotes, as a CSV writes one with a comma in it ("Cohen, Avi"): its commas are the name's. */
const QUOTED_CELL = /(^|[\t,;|]\s*)"((?:[^"]|"")*)"(?=\s*(?:[\t,;|]|$))/g;
/** The separators inside a quoted cell, kept apart until the line is split (and put back after). */
const SHIELD: Record<string, string> = { ',': '\ue000', ';': '\ue001', '|': '\ue002', '\t': '\ue003' };
const unshield = (s: string) =>
  s.replace(/[\ue000-\ue003]/g, (c) => [',', ';', '|', ' '][c.charCodeAt(0) - 0xe000]!);

interface PastedRow extends NewGuestRow {
  /** the line had a phone */
  hadPhone: boolean;
}

/** Marks a copied line carries unseen (direction marks, a zero-width space, a byte-order mark). */
// (not the joiners, U+200C and U+200D: an emoji of a family is made with them)
const UNSEEN = /[\u00ad\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
/** Digits as other scripts write them (Arabic-Indic, Persian): a phone typed with them is a phone. */
const OTHER_DIGITS = /[\u0660-\u0669\u06f0-\u06f9]/g;
/**
 * The text as it is read: without the unseen marks, with every digit and space in its plain form
 * (full-width digits, thin spaces), and with nothing hidden inside a number.
 */
// (no lookbehind: older iPhones don't read one — the digit before a joiner is captured and kept)
function seen(raw: string): string {
  let text = raw.replace(UNSEEN, '');
  if (/[^\u0000-\u05ff]/.test(text)) {
    text = text
      // (compatibility forms only where there are any: a family's emoji keeps its joiners)
      .replace(/[\u2000-\u200a\u202f\u205f\u3000\uff01-\uff5e]/g, (c) => c.normalize('NFKC'))
      .replace(OTHER_DIGITS, (d) => String(d.charCodeAt(0) & 0xf));
  }
  return text.replace(/([\d+(])[\u200c\u200d\u2060]+(?=[\d(])/g, '$1');
}

/** A table's title row ("שם", "טלפון", "Name"): not a guest. */
const HEADING =
  /^(?:שם|שם מלא|שם פרטי|שם משפחה|שמות|טלפון|נייד|מספר|מספר טלפון|כמות|מוזמנים|קבוצה|צד|name|full name|first name|last name|phone|mobile|number|guests|group|party|side)$/i;
/** A word a column's title is made of ("שם האורח", "Phone Number", "Party size"). */
const HEADING_WORD =
  /(?:^|\s)(?:שם|טלפון|נייד|כמות|מספר|קבוצה|צד|מגיעים|סטטוס|מייל|אימייל|name|phone|mobile|number|group|size|party|side|email|status)(?:\s|$)/i;
/** A line that only names the list ("רשימת מוזמנים", "Guest list"). */
const LIST_TITLE =
  /^(?:רשימת\s+)?ה?(?:מוזמנים|אורחים)(?:\s+(?:שלנו|לחתונה|לאירוע))?$|^(?:the\s+)?guests?(?:\s+list)?$|^שם\s+ה?(?:אורח|מוזמן)$/i;
const cellsOf = (line: string) =>
  line
    .split(/[\t,;|]+/)
    .map((p) => p.replace(/^["'״]+|["'״]+$/g, '').trim())
    .filter(Boolean);
/** Whether a line is a copied table's title row (no guest is written like one). */
function isTitleRow(line: string): boolean {
  if (/\d/.test(line)) return false;
  const cells = cellsOf(line);
  if (!cells.length) return false;
  if (cells.every((c) => HEADING.test(c)) || (cells.length === 1 && LIST_TITLE.test(cells[0]!))) return true;
  // two columns and more, each a few words, at least two of them a title's words
  return (
    cells.length >= 2 &&
    cells.every((c) => c.split(/\s+/).length <= 3) &&
    cells.filter((c) => HEADING_WORD.test(c)).length >= 2
  );
}
/**
 * A row's number at the start of a line: a column of its own ("1\t", "1,"), before the name
 * ("1 - דנה", "1-דנה", "1 דנה"), or as a list's bullet ("1.", "2)", "(3)") — one list may mix them.
 * (A phone never starts with 1-9 and a name after it; "1.5" and a date are no row's number.)
 */
const ROW_NUMBER =
  /^(\d{1,3})\s*[\t,;|]+\s*|^([1-9]\d{0,2})(?:\s*[-–—]\s*|\s+)(?=[^\d\s])|^(?:(\d{1,3})[.)]|\((\d{1,3})\))(?:\s+|(?=[^\d\s]))/;
const FIRST_NAME = /^(?:שם פרטי|פרטי|first name|first)$/i;
const LAST_NAME = /^(?:שם משפחה|משפחה|last name|surname|last)$/i;

/** One line of a list: the name, the phone as typed, how many are invited. null: not a guest's line. */
function readLine(line: string, twoNames = false): PastedRow | null {
  const clean = seen(line).replace(
    QUOTED_CELL,
    (_, lead: string, cell: string) => `${lead}"${cell.replace(/[,;|\t]/g, (c) => SHIELD[c]!)}"`,
  );
  // the phones first (a line that opens with one is not a numbered item), then the bullet
  const phones = findPhones(clean);
  let rest = clean;
  for (const found of [...phones].reverse()) rest = `${rest.slice(0, found.start)} ${rest.slice(found.end)}`;
  // a phone with a digit too few or too many is the row's phone all the same (the card says it is
  // invalid): never a part of the name
  const near = findNearPhones(rest);
  for (const found of [...near].reverse()) rest = `${rest.slice(0, found.start)} ${rest.slice(found.end)}`;
  const phone = ((phones[0] ?? near[0])?.text ?? '').replace(/^\((?![^)]*\))/, '');
  // "נייד:", "tel:" before the number is a label, not a part of the name
  rest = rest
    .replace(/(?:^|[\s,;|(])(?:טלפון|טל|נייד|פלאפון|tel|phone|mobile|cell)\s*[:：]/gi, ' ')
    .replace(BULLET, '')
    .trim();
  if (!rest) return null;
  let partySize: number | null = null;
  // a small number standing alone: how many are invited ("משפחת כהן 4", "דנה לוי, 2", "x3", "+1",
  // "2 אנשים", "party of 4") — "+1" is the guest and one more
  rest = rest.replace(
    /(?:^|[\s,;|(])(?:(?:a\s+)?(?:party|family|group)\s+of\s+)?(x|×|\+)?\s?(\d{1,2})(?:\s?(?:אנשים|מוזמנים|אורחים|נפשות|people|guests|pax))?(?=$|[\s,;|)])/i,
    (whole, sign: string | undefined, n: string) => {
      const count = Number(n) + (sign === '+' ? 1 : 0);
      if (partySize !== null || count < 1 || count > 50) return whole;
      partySize = count;
      return ' ';
    },
  );
  const parts = rest
    .split(SEPARATORS)
    .map((p) =>
      p
        .replace(/[()"״]/g, ' ')
        .replace(/\s+/g, ' ')
        // (what is left of "דנה לוי - 052…" once the number is out)
        .replace(/^[\s\-–—:/]+|[\s\-–—:/]+$/g, ''),
    )
    .map(unshield)
    .filter(Boolean);
  // a table with a column for each of the two names: the name is both
  const joined = twoNames && parts.length >= 2 && !/[\d@]/.test(parts[1]!);
  const name = (joined ? `${parts[0]} ${parts[1]}` : (parts[0] ?? '')).slice(0, AGENT.nameMax).trim();
  if (!name || !/\p{L}/u.test(name)) return null;
  // a title row of a copied table (every part of it is a column's title)
  if (!phone && partySize === null && parts.every((p) => HEADING.test(p))) return null;
  // what follows the name on the line, when it is words: the guest's group ("דנה כהן, חברים")
  // (an e-mail address is no group)
  const group =
    parts.slice(joined ? 2 : 1).find((p) => /\p{L}/u.test(p) && !/@|https?:|www\./i.test(p)) ?? null;
  return { name, phone, partySize, group: group ? group.slice(0, AGENT.groupMax) : null, hadPhone: !!phone };
}

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;
/** A line that opens with something to do: never a name. */
const ASKS =
  /^(?:ו?(?:תוסיף|תוסיפי|תוסיפו|הוסף|הוסיפו|להוסיף|תמחק|תמחקי|תמחקו|מחק|מחקו|למחוק|תסיר|תסירו|הסר|הסירו|להסיר|תשנה|תשני|תשנו|שנה|שנו|לשנות|תעדכן|תעדכנו|עדכן|עדכנו|לעדכן|תכתוב|תכתבו|כתוב|כתבו|לכתוב|תסמן|סמן|סמנו|לסמן|תושיב|הושב|הושיבו|להושיב|תשלח|שלח|שלחו|לשלוח)|בבקשה|היי|הי|תודה|מה|כמה|יש|אין|איך|למה|האם|איפה|אפשר|רציתי|רוצה|רוצים|אני|אנחנו|צריך|צריכה|צריכים|תוכל|תוכלו|add|remove|delete|change|publish|send|seat|update|show|make|hi|hello|hey|thanks|thank|please|how|what|why|when|where|can|could|i|we)(?:\s|$)/i;
/** A line that opens like talk — or like a name ("שלום כהן", "מתי לוי"): talk when more words follow. */
const TALK_OR_NAME = /^(?:שלום|מתי)(?:\s|$)/i;
/** Words no name is made of. */
const NOT_A_NAME =
  /(?:^|\s)(?:את|של|עם|על|אל|כי|אם|או|גם|רק|זה|זאת|זו|לא|כן|הוא|היא|הם|שלי|שלנו|כל|עד|רחוב|רח['׳]|שדרות|קומה|דירה|שולחן|חשבון|בנק|סניף|מגיעה?|מגיעים|מגיעות|תפריט|מנה|the|and|of|to|is|are|with|for|it|this|that|not|street|floor|table|bank|account|menu|coming)(?:\s|$)/i;
/** A line of thanks or greeting alone: neither a guest nor a reason to doubt the list. */
const POLITE = /^(?:תודה(?:\s+רבה)?|בבקשה|thanks|thank you|please)[\s!.]*$/i;
/** A name as a sentence is not one: a mark of a question, or a full stop that is not an initial's ("א. כהן", "Dr. Cohen"). */
const SENTENCE = /[?!؟]|\p{L}{4,}\.(?:\s|$)/u;
const talks = (name: string) =>
  ASKS.test(name) || NOT_A_NAME.test(name) || (TALK_OR_NAME.test(name) && wordCount(name) >= 3);
/** A heading that says what to do with the names, and it is not "add" ("למחוק מהרשימה:", "אלה לא מגיעים:"). */
const NOT_ADDING =
  /מחו?ק|מחיק|להסיר|הסר|תסיר|להוריד|מגיע|ביטל|אישרו|לעדכן|עדכנ|לשנות|להושיב|שולחן|remove|delete|cancel|coming|declin|confirm|update|seat|table/i;

/**
 * A message that is a list of guests, read into rows — or null when it is an ordinary message. A list
 * is three lines or more of which nearly all read as a guest: with phones, that is enough; without
 * them, four lines or more of a few words each and no sentence among them. A first line that ends with
 * a colon ("להוסיף:") is a heading — one that asks for something else ("למחוק:") makes it a message.
 */
export function readPastedGuests(text: string): { rows: NewGuestRow[]; skipped: number } | null {
  let lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length && /[:：]$/.test(lines[0]!) && !/\d{7,}/.test(lines[0]!.replace(/\D/g, ''))) {
    if (NOT_ADDING.test(lines[0]!)) return null;
    lines = lines.slice(1);
  }
  // a copied table's title row is not one of the lines that must read as a guest
  let twoNames = false;
  if (lines.length && isTitleRow(lines[0]!)) {
    const titles = cellsOf(lines[0]!);
    twoNames = FIRST_NAME.test(titles[0] ?? '') && LAST_NAME.test(titles[1] ?? '');
    lines = lines.slice(1);
  }
  // row numbers (1, 2, 3…, one row taken out on the way included) are not how many are invited
  const numbered = lines.map((l) => {
    const m = ROW_NUMBER.exec(l);
    return m ? Number(m[1] ?? m[2] ?? m[3] ?? m[4]) : undefined;
  });
  const steps = numbered.slice(1).filter((n, i) => n === numbered[i]! + 1).length;
  if (
    lines.length >= 3 &&
    numbered.every((n, i) => n !== undefined && (i === 0 || n > numbered[i - 1]!)) &&
    steps * 2 >= lines.length - 1
  )
    lines = lines.map((l) => l.replace(ROW_NUMBER, ''));
  if (lines.length < 3) return null;
  const rows: PastedRow[] = [];
  let skipped = 0;
  let asked = 0;
  for (const line of lines) {
    const row = POLITE.test(line) ? null : readLine(line, twoNames);
    if (row) rows.push(row);
    else {
      skipped++;
      if (!POLITE.test(line)) asked++;
    }
  }
  if (rows.length < 3 || rows.length < (lines.length - (skipped - asked)) * 0.8) return null;
  const withPhone = rows.filter((r) => r.hadPhone).length;
  if (withPhone < rows.length * 0.5) {
    // names only: the lines must look like names, not like talk (in a long list one odd line is a name)
    if (rows.length < 4) return null;
    // ("שלום" alone on the first line is a greeting; further down it is Shalom)
    if (/^שלום[\s!,.]*$/.test(rows[0]!.name)) return null;
    const odd = rows.filter((r) => wordCount(r.name) > 5 || SENTENCE.test(r.name) || talks(r.name)).length;
    if (odd > (rows.length >= 20 ? rows.length * 0.05 : 0)) return null;
    // a schedule ("קבלת פנים 19:00") is not a list of guests
    if (lines.some((l) => /\b\d{1,2}:\d{2}\b/.test(l))) return null;
  } else {
    // with phones: lines that open like talk, or run long, make it a message and not a list (one such
    // name in a long list is a name)
    const talky = rows.filter((r) => talks(r.name) || wordCount(r.name) > 7).length;
    if (talky >= Math.max(2, rows.length * 0.2)) return null;
  }
  return {
    rows: rows.map(({ name, phone, partySize, group }) => ({ name, phone, partySize, group })),
    skipped,
  };
}
