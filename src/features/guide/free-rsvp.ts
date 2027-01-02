import { GUIDE_ARTICLES, GUIDE_FAQ } from './articles';
import type { GuideArticle, GuideFaq, L2 } from './types';

/**
 * What the guide says of the plans where the free one has the guests' replies too (INVITES_FREE_RSVP):
 * [what articles.ts says, what is said instead], in each language. A test checks each is still found.
 */
export const FREE_RSVP_WORDS: readonly [L2, L2][] = [
  [
    { he: 'וטופס אישור ההגעה (בחבילת Pro) כבר ממולא', en: 'and the RSVP form (on Pro) is already filled' },
    { he: 'וטופס אישור ההגעה כבר ממולא', en: 'and the RSVP form is already filled' },
  ],
  [
    {
      he: 'אישורי הגעה כלולים בחבילות Pro ו-Business. בחינם ההזמנה מוצגת בלי הטופס, ואחרי שדרוג הוא מופיע בה מעצמו.',
      en: 'RSVPs come with Pro and Business. On the free plan the invitation shows without the form, and after an upgrade it appears by itself.',
    },
    {
      he: 'אישורי הגעה כלולים בכל החבילות, גם בחינם, עם עד 150 מוזמנים ברשימה. לאירוע גדול יותר משדרגים.',
      en: 'RSVPs come with every plan, the free one too, with up to 150 guests on the list. For a bigger event, upgrade.',
    },
  ],
  [
    { he: 'או כלים כמו אישורי הגעה, תכנון,', en: 'or tools like RSVPs, planning,' },
    { he: 'או כלים כמו תכנון,', en: 'or tools like planning,' },
  ],
  [
    {
      he: 'הזמנה דיגיטלית אחת פעילה, עד 150 מוזמנים, קישור',
      en: 'one active digital invitation, up to 150 guests, a personal link',
    },
    {
      he: 'הזמנה דיגיטלית אחת פעילה, עד 150 מוזמנים, אישורי הגעה, קישור',
      en: 'one active digital invitation, up to 150 guests, RSVPs, a personal link',
    },
  ],
  [
    {
      he: 'אישורי הגעה, סידור שולחנות, תכנון וגלריה חיה כלולים',
      en: 'RSVPs, seating, planning and the live gallery come',
    },
    { he: 'סידור שולחנות, תכנון וגלריה חיה כלולים', en: 'Seating, planning and the live gallery come' },
  ],
  [
    { he: ' אישורי הגעה כלולים בחבילת Pro.', en: ' RSVPs come with Pro.' },
    { he: ' אישורי הגעה כלולים גם בחינם.', en: ' RSVPs come with the free plan too.' },
  ],
  [
    {
      he: 'אישורי הגעה כלולים בחבילת Pro. בלעדיה ההזמנה נפתחת רגיל, רק בלי הטופס.',
      en: 'RSVPs come with Pro. Without it the invitation opens as usual, just without the form.',
    },
    {
      he: 'אישורי הגעה כלולים גם בחינם, עם עד 150 מוזמנים ברשימה.',
      en: 'RSVPs come with the free plan too, with up to 150 guests on the list.',
    },
  ],
];

/** The articles about the replies themselves: no longer a paid plan's. */
const RSVP_ARTICLES = ['rsvp-and-notifications', 'rsvp-form'];

const said = <T extends L2>(text: T): T =>
  FREE_RSVP_WORDS.reduce(
    (t, [from, to]) => ({ ...t, he: t.he.replace(from.he, to.he), en: t.en.replace(from.en, to.en) }),
    text,
  );

export interface Guide {
  articles: GuideArticle[];
  faq: GuideFaq[];
}

const GUIDE: Guide = { articles: GUIDE_ARTICLES, faq: GUIDE_FAQ };
let withFreeRsvp: Guide | null = null;

/** The guide as this deployment's plans are. */
export function guideFor(freeRsvp: boolean): Guide {
  if (!freeRsvp) return GUIDE;
  return (withFreeRsvp ??= {
    articles: GUIDE_ARTICLES.map((a) => ({
      ...a,
      plan: RSVP_ARTICLES.includes(a.slug) ? undefined : a.plan,
      what: said(a.what),
      why: said(a.why),
      ...(a.tips ? { tips: a.tips.map((tip) => said(tip)) } : {}),
    })),
    faq: GUIDE_FAQ.map((f) => ({ ...f, a: said(f.a) })),
  });
}
