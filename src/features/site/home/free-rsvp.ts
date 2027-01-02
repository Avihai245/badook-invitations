import type { AppDict, UiLocale } from '@/lib/i18n/app';
import { dictFor } from '@/lib/i18n/dict';

/** The home page's sentences on the replies where the free plan has them too (INVITES_FREE_RSVP). */
const WORDS = {
  he: {
    subtitle:
      'בחינם: הזמנה מעוצבת עם פתיחה מונפשת ומוזיקה, ואישורי הגעה, עד 150 מוזמנים. שולחים מהוואטסאפ שלכם.',
    send: 'קישור לוואטסאפ עם תצוגה מקדימה יפה, ואישורי ההגעה מגיעים ישר אליכם.',
    point: 'אישור הגעה בכמה שניות, ישר לרשימה שלכם',
    more: 'לא רק הזמנה יפה: גם רשימת מוזמנים, שליחה ואישורי הגעה בחינם.',
    feature: 'מי מגיע, כמה ילדים, העדפות תזונה, וייצוא לאקסל בלחיצה.',
    statuses: 'רואים מי פתח את ההזמנה ומי מגיע, והכל מתעדכן לבד. בחבילת Pro גם מי קיבל.',
    coming: ['בחבילות Pro ו־Business, בלוח אישורי ההגעה:', 'בלוח אישורי ההגעה:'],
  },
  en: {
    subtitle:
      'Free: a designed invitation with an animated opening and music, and RSVPs, up to 150 guests. Sent from your own WhatsApp.',
    send: 'A WhatsApp link with a beautiful preview, and the RSVPs come straight to you.',
    point: 'RSVP in a few seconds, straight into your list',
    more: 'Not just a beautiful invitation: a guest list, sending and RSVPs for free too.',
    feature: 'Who is coming, how many children, dietary needs, and an Excel export in one click.',
    statuses:
      'See who opened the invitation and who is coming, updated by itself. With Pro, also who got it.',
    coming: ['On Pro and Business, in the RSVP dashboard:', 'In the RSVP dashboard:'],
  },
} as const;

/** The dictionary as the home page shows it: what it says of the plans follows the deployment. */
export function homeDict(locale: UiLocale, freeRsvp: boolean): AppDict {
  const t = dictFor(locale);
  if (!freeRsvp) return t;
  const w = WORDS[locale];
  const last = <T>(list: readonly T[], change: (item: T) => T): T[] =>
    list.map((item, i) => (i === list.length - 1 ? change(item) : item));
  return {
    ...t,
    home: {
      ...t.home,
      subtitle: w.subtitle,
      features: { ...t.home.features, rsvp: { ...t.home.features.rsvp, body: w.feature } },
      how: { ...t.home.how, steps: last(t.home.how.steps, (step) => ({ ...step, body: w.send })) },
    },
    site: {
      ...t.site,
      showcase: {
        ...t.site.showcase,
        points: { ...t.site.showcase.points, classic: last(t.site.showcase.points.classic, () => w.point) },
      },
      more: {
        ...t.site.more,
        subtitle: w.more,
        items: { ...t.site.more.items, statuses: { ...t.site.more.items.statuses, body: w.statuses } },
      },
      faq: {
        ...t.site.faq,
        items: t.site.faq.items.map((item, i) => ({
          ...item,
          a: i === 0 ? t.site.faq.priceWithFreeRsvp : item.a.replace(w.coming[0], w.coming[1]),
        })),
      },
    },
  };
}
