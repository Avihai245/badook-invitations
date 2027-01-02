import type { NavKey } from '@/features/invitations/app/workspace/stages';
import type { GoKey } from './go';
import type { ShotId } from './shots';

/** A text in the host app's two languages. */
export interface L2 {
  he: string;
  en: string;
}

/** Where an article sits in the guide, in the order a host meets things; the FAQ last. */
export const GUIDE_SECTIONS = [
  'start',
  'design',
  'invite',
  'plan',
  'arrange',
  'celebrate',
  'account',
  'fix',
  'faq',
] as const;
export type GuideSection = (typeof GUIDE_SECTIONS)[number];

/** A step or a tip: its words, and what goes with them. */
export interface GuideStep extends L2 {
  /** the app's screen this step is done on (a link; go.ts) */
  go?: GoKey;
  /** a screenshot of it (shots.ts) */
  shot?: ShotId;
  /** the slug of an article that explains more */
  see?: string;
}

/**
 * One article of the written guide (the public /guides pages, the help panel, the assistant's
 * knowledge): what it is, why it matters, 3–6 numbered steps, tips, and where to go next. Plain data
 * (no markup): the guide's screens render it, its search reads it, and the assistant is given it word
 * for word.
 */
export interface GuideArticle {
  /** the URL's last part: /guides/<slug> */
  slug: string;
  section: GuideSection;
  title: L2;
  /** one or two sentences: what it is */
  what: L2;
  /** one or two sentences: why it helps */
  why: L2;
  /** 3–6 numbered steps, each one action in the app as it is now */
  steps: GuideStep[];
  /** optional short tips or things to know */
  tips?: GuideStep[];
  /** slugs of the articles to read next ("continue to…") */
  next: string[];
  /** extra words people search with (synonyms, English and Hebrew terms) */
  keywords: L2;
  /** the event's screens this article explains (the "?" on that screen opens it) */
  screens?: NavKey[];
  /** where "take me there" leads from the guide's page (default: the first of `screens`) */
  go?: GoKey;
  /** the screenshot under the article's title */
  shot?: ShotId;
  /** the plan it comes with, when it isn't in all of them — one quiet line, never a price */
  plan?: 'pro' | 'business';
}

/** A question and its short answer (the FAQ section). */
export interface GuideFaq {
  q: L2;
  a: L2;
  /** an article that explains it fully */
  more?: string;
}
