import type { UiLocale } from '@/lib/i18n/app';

/** The words of the venue's gift — its two pages and the event's line. Server components only. */
const he = {
  metaTitle: 'מתנה מהאולם',
  from: 'מתנה מ{venue}',
  title: 'ניהול האירוע שלכם, במתנה',
  body: 'סגרתם אירוע ב{venue}, והמערכת לניהול האירוע מחכה לכם. בלי תשלום ובלי כרטיס אשראי.',
  included: 'מה כלול',
  items: [
    'הזמנה דיגיטלית, מכל העיצובים',
    'אישורי הגעה לעד 300 מוזמנים',
    'סידור שולחנות',
    'משימות, תקציב וספקים במקום אחד',
  ],
  terms: 'המתנה היא לאירוע אחד, ופתוחה עד 30 יום אחרי האירוע.',
  cta: 'לקבלת המתנה',
  ctaNote: 'נרשמים או נכנסים לחשבון, והמתנה נפתחת.',
  mine: 'המתנה כבר אצלכם',
  mineBody: 'היא פתוחה בחשבון שלכם.',
  mineWaiting: 'היא תיפתח באירוע הבא שתיצרו.',
  toEvent: 'לאירוע שלי',
  taken: 'המתנה הזאת כבר נלקחה',
  takenBody: 'אם לקחתם אותה בחשבון אחר, היכנסו אליו. אם לא, דברו עם האולם.',
  login: 'כניסה לחשבון',
  ended: 'המתנה הזאת כבר לא פתוחה',
  endedBody: 'דברו עם האולם. בינתיים אפשר ליצור הזמנה דיגיטלית בחינם.',
  free: 'יצירת הזמנה בחינם',
  choose: 'לאיזה אירוע המתנה?',
  existing: 'לפתוח באירוע הזה',
  freshCta: 'יצירת אירוע עם המתנה',
  full: 'הגעתם למספר האירועים הפעילים בחבילה שלכם. כדי ליצור אירוע חדש, העבירו אירוע קיים לארכיון.',
  errors: {
    has_gift: 'באירוע הזה כבר יש מתנה. בחרו אירוע אחר.',
    bad_event: 'אי אפשר לפתוח את המתנה באירוע הזה. בחרו אירוע אחר.',
    other: 'משהו השתבש והמתנה לא נפתחה. נסו שוב.',
  },
  event: 'מתנה מ{venue}: אישורי הגעה, סידור שולחנות, תכנון האירוע, כל העיצובים ועד 300 מוזמנים. פתוח עד {date}.',
};
export type GiftText = typeof he;

const en: GiftText = {
  metaTitle: 'A gift from your venue',
  from: 'A gift from {venue}',
  title: 'Your event, managed. On the house',
  body: 'You booked your event at {venue}, and your event management tools are ready. No payment, no credit card.',
  included: 'What you get',
  items: [
    'A digital invitation, from every design',
    'RSVPs for up to 300 guests',
    'Table seating',
    'Tasks, budget and vendors in one place',
  ],
  terms: 'The gift is for one event, and stays open until 30 days after it.',
  cta: 'Get the gift',
  ctaNote: 'Sign up or sign in, and the gift opens.',
  mine: 'The gift is already yours',
  mineBody: 'It is open in your account.',
  mineWaiting: 'It opens in the next event you create.',
  toEvent: 'To my event',
  taken: 'This gift was already taken',
  takenBody: 'If you took it with another account, sign in to that one. If not, ask your venue.',
  login: 'Sign in',
  ended: 'This gift is no longer open',
  endedBody: 'Ask your venue. Meanwhile, you can create a digital invitation for free.',
  free: 'Create a free invitation',
  choose: 'Which event is the gift for?',
  existing: 'Open it in this event',
  freshCta: 'Create an event with the gift',
  full: 'You have reached your plan’s number of active events. To create a new one, archive an existing event.',
  errors: {
    has_gift: 'This event already has a gift. Choose another one.',
    bad_event: 'The gift can’t be opened in this event. Choose another one.',
    other: 'Something went wrong and the gift wasn’t opened. Try again.',
  },
  event:
    'A gift from {venue}: RSVPs, table seating, event planning, every design and up to 300 guests. Open until {date}.',
};

export const giftText = (locale: UiLocale): GiftText => (locale === 'en' ? en : he);
