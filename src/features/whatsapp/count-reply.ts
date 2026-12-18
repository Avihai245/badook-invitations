/**
 * How many are coming, from what a guest wrote back in WhatsApp after being asked ("3", "נגיע 2",
 * "2 מבוגרים ו-1 ילד", "שניים", "לא נגיע"). Temporary: only for guests asked in WhatsApp (the old
 * invitation with buttons, sent to guests invited with more than one person). null when the text
 * doesn't plainly say a number, so a question or a long message gets the usual answer.
 */

const WORDS: Record<string, number> = {
  אפס: 0,
  אחד: 1,
  אחת: 1,
  לבד: 1,
  שניים: 2,
  שנים: 2,
  שתיים: 2,
  שתים: 2,
  שנינו: 2,
  זוג: 2,
  שלושה: 3,
  שלוש: 3,
  שלושתנו: 3,
  ארבעה: 4,
  ארבע: 4,
  ארבעתנו: 4,
  חמישה: 5,
  חמש: 5,
  חמשתנו: 5,
  שישה: 6,
  שש: 6,
  שבעה: 7,
  שבע: 7,
  שמונה: 8,
  תשעה: 9,
  תשע: 9,
  עשרה: 10,
  עשר: 10,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

const CHILD = /^(?:ו|ה)?(?:ילד|ילדה|ילדים|ילדות|טף|kid|kids|child|children)$/i;
const ADULT = /^(?:ו|ה)?(?:מבוגר|מבוגרת|מבוגרים|מבוגרות|adult|adults)$/i;
const NOT_COMING =
  /(?:^|\s)(?:לא\s+(?:נגיע|אגיע|נוכל|אוכל|מגיע|מגיעים|מגיעה)|can'?t\s+come|not\s+coming)(?=[\s.,!]|$)/i;

export interface CountReply {
  adults: number;
  children: number;
}

function numberOf(word: string): number | null {
  if (/^ו?\d{1,2}$/.test(word)) return Number(word.replace(/^ו/, ''));
  return WORDS[word.replace(/^ו/, '')] ?? WORDS[word.toLowerCase()] ?? null;
}

export function parseCountReply(text: string | null | undefined): CountReply | null {
  if (!text) return null;
  const s = text.trim();
  if (!s || s.length > 60 || s.includes('?')) return null;
  if (NOT_COMING.test(s)) return { adults: 0, children: 0 };
  // a date, an hour or a phone number isn't a count
  if (/\d[./:]\d|\d{3,}/.test(s)) return null;
  const words = s
    .replace(/[-–—,.!+()]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const found: { n: number; kind: 'adult' | 'child' | null }[] = [];
  for (let i = 0; i < words.length; i++) {
    const n = numberOf(words[i] ?? '');
    if (n === null) continue;
    const next = words[i + 1] ?? '';
    const prev = words[i - 1] ?? '';
    // the word after the number says what it counts ("2 מבוגרים"), else the one before ("ילד אחד")
    const kind = CHILD.test(next)
      ? 'child'
      : ADULT.test(next)
        ? 'adult'
        : CHILD.test(prev)
          ? 'child'
          : ADULT.test(prev)
            ? 'adult'
            : null;
    found.push({ n, kind });
  }
  if (!found.length || found.length > 2) return null;
  if (found.some((f) => f.n > 20)) return null;
  if (found.length === 1) {
    const f = found[0]!;
    return f.kind === 'child' ? { adults: 0, children: f.n } : { adults: f.n, children: 0 };
  }
  // two numbers: say which is children, else it's unclear
  const child = found.filter((f) => f.kind === 'child');
  if (child.length !== 1) return null;
  const adult = found.find((f) => f.kind !== 'child')!;
  return { adults: adult.n, children: child[0]!.n };
}
