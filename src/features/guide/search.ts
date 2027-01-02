import type { UiLocale } from '@/lib/i18n/app';
import type { NavKey } from '@/features/invitations/app/workspace/stages';
import { STOP, stem } from '@/features/guide/words';
import { guideHref } from './paths';
import type { GuideArticle, GuideFaq } from './types';

/** Comparable text: lower case, no Hebrew points, no punctuation, single spaces. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[֑-ׇ]/g, '')
    .replace(/[״׳"'`’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export interface GuideHit {
  article: GuideArticle;
  score: number;
}

/**
 * The words hosts use for one thing, and the words the guide writes it with: "להושיב", "מסדר", "שולחן"
 * are all the seating — an article that says "סידור שולחנות" or "הושבה" answers them. A small list, for
 * the places hosts lose their way: the seating, sending, and the replies.
 */
const SYNONYMS: { words: string; anchors: string[] }[] = [
  {
    words:
      'להושיב הושיב הושבה מושיב מושיבים מושיבה מסדר מסדרת מסדרים לסדר סידור סידורי שולחן שולחנות ישיבה ' +
      'seating seat seats table tables arrange',
    anchors: ['סידור שולחנות', 'הושבה', 'seating'],
  },
  {
    words:
      'לשלוח שלח שולח שולחת שולחים שליחה שליחת נשלח נשלחה וואטסאפ ווטסאפ ואטסאפ ווצאפ whatsapp send sending sent',
    anchors: ['וואטסאפ', 'שליחה', 'whatsapp'],
  },
  {
    words:
      'אישור אישורי אישורים אישר אישרו מאשרים הגעה תשובה תשובות ענו rsvp rsvps reply replies confirm confirmed',
    anchors: ['אישורי הגעה', 'אישור הגעה', 'rsvp'],
  },
  // one verb, in the forms hosts type it in
  { words: 'למחוק מוחק מוחקת מוחקים מחיקה מחיקת delete remove', anchors: ['למחוק', 'מחיקה', 'delete'] },
  { words: 'להדפיס מדפיס מדפיסה מדפיסים הדפסה print printing', anchors: ['להדפיס', 'הדפסה', 'print'] },
  { words: 'לבטל מבטל מבטלת מבטלים ביטול cancel', anchors: ['לבטל', 'ביטול', 'cancel'] },
  { words: 'להעלות מעלה מעלים העלאה העלאת upload import', anchors: ['להעלות', 'מעלים', 'upload'] },
];

/** Words in nearly every question here: they help, but never outweigh what the question is about. */
const GENERIC = new Set(
  (
    'להוסיף מוסיף מוסיפה מוסיפים הוספה הוספת לשנות משנה משנים שינוי להזמנה ההזמנה הזמנה עובד עובדת עושים לעשות ' +
    'add change make invitation work works working'
  ).split(' '),
);
const SYNONYM_OF = new Map<string, string[]>(
  SYNONYMS.flatMap((g) => g.words.split(' ').map((w) => [w, g.anchors.map(normalize)] as const)),
);

/** One word of a query: what to look for in a text — its stem, or any of its subject's own words. */
interface Term {
  stem: string;
  anchors: readonly string[];
  /** how much it counts (GENERIC: a third) */
  weight: number;
}

/**
 * A query as hosts type it ("איך אני מסדר שולחנות") → what it is about: without the words that say
 * nothing ("how", "I" — words.ts; kept when the query has nothing else), each word without its
 * Hebrew prefix ("בשולחנות" finds "שולחנות"), with its subject's words when it has one (SYNONYMS).
 */
function termsOf(query: string): Term[] {
  const all = normalize(query).split(' ').filter(Boolean);
  const meaningful = all.filter((w) => !STOP.has(w) && !STOP.has(stem(w)));
  return (meaningful.length ? meaningful : all).map((w) => ({
    stem: stem(w),
    anchors: SYNONYM_OF.get(w) ?? SYNONYM_OF.get(stem(w)) ?? [],
    weight: GENERIC.has(w) ? 0.33 : 1,
  }));
}

/** How a term is found in a text: 1 as written, a little less through its subject's words, 0 not at all. */
function found(text: string, term: Term): number {
  if (text.includes(term.stem)) return 1;
  return term.anchors.some((a) => text.includes(a)) ? 0.9 : 0;
}

/**
 * An article (or a question) as the search reads it: its texts, comparable (normalize), by how much a
 * word found in each is worth — the title most, then the keywords, then what it is, then its steps.
 */
export type SearchFields = readonly [title: string, keywords: string, about: string, steps: string];
const WEIGHTS = [6, 4, 2, 1] as const;

const both = (...texts: { he: string; en: string }[]) =>
  normalize(texts.map((t) => `${t.he} ${t.en}`).join(' '));

/** Both languages in every field: hosts type in both, whatever the page's language. */
export const articleFields = (a: GuideArticle): SearchFields => [
  both(a.title),
  both(a.keywords),
  both(a.what, a.why),
  both(...a.steps, ...(a.tips ?? [])),
];
export const faqFields = (f: GuideFaq): SearchFields => ['', both(f.q), both(f.a), ''];

export interface Ranked<T> {
  item: T;
  score: number;
}

/**
 * The guide's search over anything with search fields: every meaningful word of the query has to be
 * found (termsOf), as written or through its subject's words. Best first. `loose`: most of the words
 * are enough — for "nothing matched exactly, but this is close".
 */
export function rank<T>(
  items: readonly T[],
  fieldsOf: (item: T) => SearchFields,
  query: string,
  loose = false,
): Ranked<T>[] {
  const terms = termsOf(query);
  if (!terms.length) return [];
  // a generic word is never what's missing (unless the query has nothing else)
  const required = terms.some((term) => term.weight === 1)
    ? terms.filter((term) => term.weight === 1)
    : terms;
  const needed = loose ? Math.ceil(required.length / 2) : required.length;
  const texts = items.map(fieldsOf);
  // a word that is everywhere ("invitation") says less about what is asked than a rare one ("music")
  const rarity = terms.map((term) => {
    const having = texts.filter((fields) => fields.some((text) => found(text, term))).length;
    return (term.weight * Math.log(1 + items.length / Math.max(having, 1))) / Math.log(1 + items.length);
  });
  const hits: Ranked<T>[] = [];
  items.forEach((item, n) => {
    let score = 0;
    let matched = 0;
    terms.forEach((term, k) => {
      let best = 0;
      let sum = 0;
      texts[n]!.forEach((text, i) => {
        const worth = WEIGHTS[i]! * found(text, term);
        best = Math.max(best, worth);
        sum += worth;
      });
      if (best && required.includes(term)) matched++;
      // where it counts most, and a little for everywhere else the article speaks of it
      score += (best + (sum - best) * 0.1) * rarity[k]!;
    });
    if (matched >= needed) hits.push({ item, score });
  });
  return hits.sort((x, y) => y.score - x.score);
}

/** The articles that answer a query, best first (either language, every meaningful word of it). */
export const searchGuide = (articles: readonly GuideArticle[], query: string): GuideHit[] =>
  rank(articles, articleFields, query).map(({ item, score }) => ({ article: item, score }));

/**
 * The articles closest to a whole question ("why didn't my guests get the message?"), for the
 * assistant: matched exactly or nearly, and only when a word of it is in the article's title or
 * keywords — what the question is about, not a word in passing.
 */
export function guidesFor(articles: readonly GuideArticle[], question: string, max = 3): GuideArticle[] {
  const terms = termsOf(question);
  const about = articles.filter((a) => {
    const [title, keywords] = articleFields(a);
    return terms.some((term) => found(title, term) || found(keywords, term));
  });
  const exact = rank(about, articleFields, question);
  return (exact.length ? exact : rank(about, articleFields, question, true)).slice(0, max).map((h) => h.item);
}

export const searchFaq = (faq: readonly GuideFaq[], query: string): GuideFaq[] =>
  rank(faq, faqFields, query).map((h) => h.item);

/** The articles that explain a screen of the event (the "?" there, the help panel's "for this screen"). */
export function articlesFor(articles: readonly GuideArticle[], key: NavKey | null): GuideArticle[] {
  if (!key) return [];
  return articles.filter((a) => a.screens?.includes(key));
}

/** Articles as plain text, for the assistant (the same words the guide shows). */
export const guideAsText = (articles: readonly GuideArticle[], locale: UiLocale): string =>
  articles
    .map((a) =>
      [
        `### ${a.title[locale]} (${guideHref(locale, a.slug)})`,
        a.what[locale],
        a.why[locale],
        ...a.steps.map((s, i) => `${i + 1}. ${s[locale]}`),
        ...(a.tips ?? []).map((s) => `- ${s[locale]}`),
      ].join('\n'),
    )
    .join('\n\n');

/** The whole guide's table of contents and its questions, for the assistant: what exists and its link. */
export const guideContents = (
  articles: readonly GuideArticle[],
  faq: readonly GuideFaq[],
  locale: UiLocale,
): string =>
  [
    ...articles.map((a) => `- [${a.title[locale]}](${guideHref(locale, a.slug)}): ${a.what[locale]}`),
    '',
    '### FAQ',
    ...faq.map((f) => `- ${f.q[locale]} ${f.a[locale]}${f.more ? ` (${guideHref(locale, f.more)})` : ''}`),
  ].join('\n');
