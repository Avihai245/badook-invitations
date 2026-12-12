import type { UiLocale } from '@/lib/i18n/app';
import type { NavKey } from '@/features/invitations/app/workspace/stages';
import { STOP, stem } from '@/features/support/words';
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
];
const SYNONYM_OF = new Map<string, string[]>(
  SYNONYMS.flatMap((g) => g.words.split(' ').map((w) => [w, g.anchors.map(normalize)] as const)),
);

/** One word of a query: what to look for in a text — its stem, or any of its subject's own words. */
interface Term {
  stem: string;
  anchors: readonly string[];
}

/**
 * A query as hosts type it ("איך אני מסדר שולחנות") → what it is about: without the words that say
 * nothing ("how", "I" — support/words.ts; kept when the query has nothing else), each word without its
 * Hebrew prefix ("בשולחנות" finds "שולחנות"), with its subject's words when it has one (SYNONYMS).
 */
function termsOf(query: string): Term[] {
  const all = normalize(query).split(' ').filter(Boolean);
  const meaningful = all.filter((w) => !STOP.has(w) && !STOP.has(stem(w)));
  return (meaningful.length ? meaningful : all).map((w) => ({
    stem: stem(w),
    anchors: SYNONYM_OF.get(w) ?? SYNONYM_OF.get(stem(w)) ?? [],
  }));
}

/** How a term is found in a text: 1 as written, a little less through its subject's words, 0 not at all. */
function found(text: string, term: Term): number {
  if (text.includes(term.stem)) return 1;
  return term.anchors.some((a) => text.includes(a)) ? 0.9 : 0;
}

/**
 * The guide's search: every meaningful word of the query has to be found in the article (either
 * language — hosts type in both; termsOf), as written or through its subject's words; the title counts
 * most, then the keywords, then what it is and its steps. Best first.
 */
export function searchGuide(articles: readonly GuideArticle[], query: string, locale: UiLocale): GuideHit[] {
  const terms = termsOf(query);
  if (!terms.length) return [];
  const hits: GuideHit[] = [];
  for (const a of articles) {
    const fields: [string, number][] = [
      [normalize(`${a.title[locale]} ${a.title.he} ${a.title.en}`), 6],
      [normalize(`${a.keywords.he} ${a.keywords.en}`), 4],
      [normalize(`${a.what[locale]} ${a.why[locale]}`), 2],
      [normalize([...a.steps, ...(a.tips ?? [])].map((s) => `${s.he} ${s.en}`).join(' ')), 1],
    ];
    let score = 0;
    let all = true;
    for (const term of terms) {
      let best = 0;
      for (const [text, weight] of fields) best = Math.max(best, weight * found(text, term));
      if (!best) {
        all = false;
        break;
      }
      score += best;
    }
    if (all) hits.push({ article: a, score });
  }
  return hits.sort((x, y) => y.score - x.score);
}

export function searchFaq(faq: readonly GuideFaq[], query: string): GuideFaq[] {
  const terms = termsOf(query);
  if (!terms.length) return [];
  return faq.filter((f) => {
    const text = normalize(`${f.q.he} ${f.q.en} ${f.a.he} ${f.a.en}`);
    return terms.every((term) => found(text, term) > 0);
  });
}

/** The articles that explain a screen of the event (the "?" there, the help panel's "for this screen"). */
export function articlesFor(articles: readonly GuideArticle[], key: NavKey | null): GuideArticle[] {
  if (!key) return [];
  return articles.filter((a) => a.screens?.includes(key));
}

/** The guide's articles as plain text, for the assistant's knowledge (the same words the guide shows). */
export function guideAsText(
  articles: readonly GuideArticle[],
  faq: readonly GuideFaq[],
  locale: UiLocale,
): string {
  const parts = articles.map((a) =>
    [
      `### ${a.title[locale]} (/app/guide/${a.slug})`,
      a.what[locale],
      a.why[locale],
      ...a.steps.map((s, i) => `${i + 1}. ${s[locale]}`),
      ...(a.tips ?? []).map((s) => `- ${s[locale]}`),
    ].join('\n'),
  );
  const qa = faq.map((f) => `- ${f.q[locale]} — ${f.a[locale]}`).join('\n');
  return `${parts.join('\n\n')}\n\n### FAQ\n${qa}`;
}
