import { GUIDE_SLUGS, type GuideSlug } from './catalog';
import { CORE_ARTICLES } from './content/core';
import { DESIGN_ARTICLES } from './content/design';
import { MORE_ARTICLES } from './content/more';
import type { GuideArticle } from './types';

export { GUIDE_FAQ } from './content/faq';

const bySlug = new Map([...CORE_ARTICLES, ...DESIGN_ARTICLES, ...MORE_ARTICLES].map((a) => [a.slug, a]));

/**
 * The written guide, in its reading order (catalog.ts): the public /guides pages, the help panel's
 * "Guide" tab and the assistant's knowledge all read this one list, so they always say the same.
 */
export const GUIDE_ARTICLES: GuideArticle[] = GUIDE_SLUGS.map((slug) => {
  const article = bySlug.get(slug);
  if (!article) throw new Error(`The guide has no article "${slug}"`);
  return article;
});

export const guideArticle = (slug: string): GuideArticle | undefined => bySlug.get(slug as GuideSlug);
