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

/** Something written like a phone: 9 to 15 digits, with the usual spaces, dashes, dots, brackets, a plus. */
// (no lookbehind: older iPhones don't read one — the character before is captured and kept)
const PHONE_RUN = /(^|[^\d\w+])(\+?\d[\d\s().\-]{7,20}\d)(?![\d\w])/g;
const digitCount = (s: string) => s.replace(/\D/g, '').length;
const isPhoneRun = (s: string) => {
  const n = digitCount(s);
  return n >= 9 && n <= 15;
};
/** A run that ends in a small number standing apart ("052-1234567 2"): the phone, and what follows it. */
function splitRun(run: string): [string, string] {
  const m = /^(.*\d)(\s+\d{1,2})$/.exec(run);
  return m && isPhoneRun(m[1]!) ? [m[1]!, m[2]!] : [run, ''];
}

export interface PhoneBook {
  /** placeholder number → the phone as typed */
  byToken: Map<number, string>;
  /** the phone's digits → its placeholder number (the same phone keeps one placeholder) */
  byDigits: Map<string, number>;
}
export const newPhoneBook = (): PhoneBook => ({ byToken: new Map(), byDigits: new Map() });

/** The text with every phone swapped for its placeholder (the book remembers which is which). */
export function hidePhones(text: string, book: PhoneBook): string {
  return text.replace(PHONE_RUN, (whole: string, before: string, found: string) => {
    if (!isPhoneRun(found)) return whole;
    const [run, tail] = splitRun(found);
    const digits = run.replace(/\D/g, '');
    let n = book.byDigits.get(digits);
    if (!n) {
      n = book.byToken.size + 1;
      book.byDigits.set(digits, n);
      book.byToken.set(n, run.trim());
    }
    return `${before}[[tel${n}]]${tail}`;
  });
}

/** Placeholders put back (one the book doesn't know becomes nothing). */
export const showPhones = (text: string, book: PhoneBook): string =>
  text.replace(/\[\[tel(\d{1,3})\]\]/g, (_, n: string) => book.byToken.get(Number(n)) ?? '').trim();

// ─── a pasted list ────────────────────────────────────────────────────────────────────────────────

const BULLET = /^\s*(?:[-–—*•·▪◦]+|\d{1,3}[.)]|\(\d{1,3}\))\s*/;
const SEPARATORS = /[\t,;|]+|\s[-–—]\s/g;

interface PastedRow extends NewGuestRow {
  /** the line had a phone */
  hadPhone: boolean;
}

/** One line of a list: the name, the phone as typed, how many are invited. null: not a guest's line. */
function readLine(line: string): PastedRow | null {
  let rest = line.replace(BULLET, '').trim();
  if (!rest) return null;
  let phone = '';
  rest = rest.replace(PHONE_RUN, (whole: string, before: string, found: string) => {
    if (phone || !isPhoneRun(found)) return whole;
    const [run, tail] = splitRun(found);
    phone = run.trim();
    return `${before} ${tail}`;
  });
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
  // what follows the name on the line, when it is words: the guest's group ("דנה כהן, חברים")
  const group = parts.slice(1).find((p) => /\p{L}/u.test(p)) ?? null;
  return { name, phone, partySize, group: group ? group.slice(0, AGENT.groupMax) : null, hadPhone: !!phone };
}

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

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
    if (rows.some((r) => wordCount(r.name) > 5 || /[.?!؟]/.test(r.name))) return null;
  }
  return {
    rows: rows.map(({ name, phone, partySize, group }) => ({ name, phone, partySize, group })),
    skipped,
  };
}
