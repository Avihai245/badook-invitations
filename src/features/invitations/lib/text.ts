/** Text helpers shared by seeding, validation and rendering. */

const segmenter = (locale?: string) => new Intl.Segmenter(locale, { granularity: 'grapheme' });

export function graphemes(text: string, locale?: string): string[] {
  return [...segmenter(locale).segment(text)].map((s) => s.segment);
}

export function firstGrapheme(text: string, locale?: string): string {
  return graphemes(text.trim(), locale)[0] ?? '';
}

/** Visible glyph count for monograms: grapheme clusters, spaces ignored (§3 validation rules). */
export function visibleGlyphCount(text: string, locale?: string): number {
  return graphemes(text, locale).filter((g) => g.trim() !== '').length;
}

/**
 * The most visible glyphs a host may give the cover's monogram, whatever the design suggests: a
 * design's own number (`maxGlyphs`: initials "N&I", "DANA 30") is what it was drawn for, and a name
 * with an age ("איתן חוגג 13") still fits — on two lines, smaller (monogramLines).
 */
export const MONOGRAM_MAX_GLYPHS = 12;

/** The monogram's limit on a design. */
export const monogramCap = (designMax: number) => Math.max(designMax, MONOGRAM_MAX_GLYPHS);

/**
 * A monogram's lines: up to `oneLine` visible glyphs, or no space, on one line; longer text on two,
 * split at the space that keeps the longer line shortest ("איתן חוגג 13" → "איתן" / "חוגג 13").
 */
export function monogramLines(text: string, locale?: string, oneLine = 6): string[] {
  const t = text.trim().replace(/\s+/g, ' ');
  if (visibleGlyphCount(t, locale) <= oneLine || !t.includes(' ')) return [t];
  let best: string[] = [t];
  let longest = Infinity;
  for (let i = t.indexOf(' '); i > 0; i = t.indexOf(' ', i + 1)) {
    const lines = [t.slice(0, i), t.slice(i + 1)];
    const length = Math.max(...lines.map((l) => graphemes(l, locale).length));
    if (length < longest) [best, longest] = [lines, length];
  }
  return best;
}

/** Grapheme count of the longest word — what must fit on one line when a name wraps at spaces. */
export function longestWordLength(text: string, locale?: string): number {
  return Math.max(1, ...text.split(/\s+/).map((w) => graphemes(w, locale).length));
}

// Rough Hebrew → Latin transliteration, only used to *suggest* a slug the host can edit.
const HE: Record<string, string> = {
  א: 'a',
  ב: 'b',
  ג: 'g',
  ד: 'd',
  ה: 'h',
  ו: 'v',
  ז: 'z',
  ח: 'ch',
  ט: 't',
  י: 'y',
  כ: 'k',
  ך: 'ch',
  ל: 'l',
  מ: 'm',
  ם: 'm',
  נ: 'n',
  ן: 'n',
  ס: 's',
  ע: 'a',
  פ: 'p',
  ף: 'f',
  צ: 'tz',
  ץ: 'tz',
  ק: 'k',
  ר: 'r',
  ש: 'sh',
  ת: 't',
};

function transliterateHebrew(word: string): string {
  const chars = [...word];
  return chars
    .map((c, i) => {
      const isFirst = i === 0;
      const isLast = i === chars.length - 1;
      if (c === 'ו') return isFirst ? 'v' : 'o';
      if (c === 'י') return isFirst ? 'y' : isLast ? 'i' : 'i';
      if (c === 'ה' && isLast) return 'a';
      if ((c === 'א' || c === 'ע') && !isFirst && !isLast) return '';
      return HE[c] ?? c;
    })
    .join('');
}

// Russian → Latin (the common passport-style spelling), only to suggest a slug.
const RU: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'e',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'shch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
};

const transliterateCyrillic = (word: string) => [...word.toLowerCase()].map((c) => RU[c] ?? c).join('');

/**
 * "Noa", "Itay" → "noa-and-itay"; Hebrew and Russian names are transliterated; always matches the
 * slug rule (names in other scripts leave a short one, which the caller replaces).
 */
export function suggestSlug(names: readonly string[]): string {
  const parts = names
    .map((n) =>
      n
        .trim()
        .split(/\s+/)
        .map((w) =>
          /[֐-׿]/.test(w) ? transliterateHebrew(w) : /[Ѐ-ӿ]/.test(w) ? transliterateCyrillic(w) : w,
        )
        .join('-'),
    )
    .map((n) =>
      n
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, ''),
    )
    .filter(Boolean);
  let slug = parts.join('-and-').slice(0, 60).replace(/-+$/g, '');
  if (slug.length < 3) slug = `invitation-${slug || 'new'}`;
  return slug;
}

/** "נועה & איתי" / "Dana": the hosts' names in one locale (host-app cards, titles). */
export function hostsLine(
  hosts: {
    primary: Partial<Record<string, string>>;
    secondary: Partial<Record<string, string>> | null;
    joiner: Partial<Record<string, string>> | null;
  },
  locale: string,
): string {
  const primary = hosts.primary[locale]?.trim() ?? '';
  const secondary = hosts.secondary?.[locale]?.trim();
  if (!secondary) return primary;
  const joiner = hosts.joiner?.[locale]?.trim() || '&';
  // the Hebrew "and" is a prefix: "נועה ואיתי", never "נועה ו איתי"
  return joiner === 'ו' ? `${primary} ו${secondary}` : `${primary} ${joiner} ${secondary}`;
}
