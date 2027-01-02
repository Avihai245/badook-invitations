import type { UiLocale } from '@/lib/i18n/app';
import { guideFor } from './free-rsvp';
import { guideHref } from './paths';
import { articleFields, faqFields, type SearchFields } from './search';

/** One thing the public search can find: a guide, or a question with its answer. */
export interface SearchEntry {
  title: string;
  /** the guide's one-line summary, or the question's answer */
  text: string;
  href: string;
  faq?: true;
  fields: SearchFields;
}

/** The public search's index in one language: loaded by the page only when someone searches. */
export const searchEntries = (locale: UiLocale, freeRsvp = false): SearchEntry[] => [
  ...guideFor(freeRsvp).articles.map((a) => ({
    title: a.title[locale],
    text: a.what[locale],
    href: guideHref(locale, a.slug),
    fields: articleFields(a),
  })),
  ...guideFor(freeRsvp).faq.map((f, i) => ({
    title: f.q[locale],
    text: f.a[locale],
    href: f.more ? guideHref(locale, f.more) : `${guideHref(locale)}#q${i + 1}`,
    faq: true as const,
    fields: faqFields(f),
  })),
];
