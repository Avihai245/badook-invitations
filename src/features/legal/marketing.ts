import type { LegalBlock, LegalContext, LegalDoc, LegalDocKey } from './types';

/**
 * What the policies add while this deployment measures its campaigns (features/marketing/config.ts).
 * The versions' own files are frozen and say the site has no advertising cookies; with measurement on
 * that is no longer true, so the page of the version in force states what is used, and only then. The
 * archived copies at /legal/<doc>/<version> stay as they were. Kept in sync with features/marketing.
 */
export function withMarketing(key: LegalDocKey, doc: LegalDoc, c: Pick<LegalContext, 'locale'>): LegalDoc {
  const text = TEXT[c.locale === 'en' ? 'en' : 'he'];
  if (key === 'cookies')
    return {
      ...doc,
      intro: [text.intro],
      sections: [
        ...doc.sections,
        { id: 'marketing', heading: `${doc.sections.length + 1}. ${text.heading}`, body: text.section },
      ],
    };
  if (key === 'privacy')
    return {
      ...doc,
      sections: doc.sections.map((s) =>
        s.id === 'cookies' ? { ...s, body: [...s.body, ...text.privacy] } : s,
      ),
    };
  return doc;
}

const TEXT: Record<
  'he' | 'en',
  { intro: string; heading: string; section: readonly LegalBlock[]; privacy: readonly LegalBlock[] }
> = {
  en: {
    intro:
      'Cookies are small files a website keeps in your browser; browser storage does a similar job. We use what the site needs in order to work or to remember a choice you made. The site’s own pages show external content (videos and maps from other companies) that you can turn off at any time. Only if you allow it, we also use marketing cookies to measure our advertising; they are off until then.',
    heading: 'Measurement and advertising (only with your permission)',
    section: [
      'If you allow “Measurement and advertising” in the cookie notice, the site loads Google Tag Manager (Google) and the Meta pixel (Facebook and Instagram). They tell us which ads led to a visit, a sign-up, an invitation or a purchase, and let Meta show you ads of ours that are more relevant to you.',
      {
        list: [
          'What is sent: the address of the page, that a step happened (a page seen, prices viewed, the contact form sent, an account opened, an invitation created or published, a payment started or completed, with the product and the amount), and what any browser sends: IP address, browser type and the cookies below. We do not send your name, email or phone number, or anything about guests.',
          '“_fbp” and “_fbc” (Meta): tell browsers apart and remember which ad was clicked. Up to 90 days.',
          '“badook_signup”: that an account was just opened, so it is counted once. Up to 10 minutes. “badook:counted:<payment>” (browser storage): that a payment was already counted.',
        ],
      },
      'It never runs on invitation pages, galleries or any other page guests see. It also stays off when your browser sends Global Privacy Control or Do Not Track. Google and Meta process this information under their own privacy policies too, in other countries among them the United States.',
      'You can change your mind at any time with “Cookie settings” at the bottom of the site’s pages; from then on nothing more is sent. Cookies already saved can be deleted in your browser’s settings.',
    ],
    privacy: [
      'Only if you allow it in the cookie notice, Google (Tag Manager) and Meta (the pixel) also receive information about your use of the site’s own pages: the pages you saw, steps such as opening an account or paying, the amount, your IP address and an identifier of your browser. We use it to measure our advertising and make it more relevant. It does not include your name, email or phone number, or any information about guests. The cookie policy has the details and how to withdraw your permission.',
    ],
  },
  he: {
    intro:
      'עוגיות (Cookies) הן קבצים קטנים שאתר שומר בדפדפן שלכם; אחסון הדפדפן ממלא תפקיד דומה. אנחנו משתמשים במה שהאתר צריך כדי לעבוד או כדי לזכור בחירה שעשיתם. בעמודי האתר עצמו מוצג תוכן חיצוני (סרטונים ומפות של חברות אחרות) שאפשר לכבות בכל רגע. רק אם תאשרו, נשתמש גם בעוגיות שיווק כדי למדוד את הפרסום שלנו; עד אז הן כבויות.',
    heading: 'מדידה ופרסום (רק באישורכם)',
    section: [
      'אם תאשרו ״מדידה ופרסום״ בהודעה על העוגיות, האתר טוען את Google Tag Manager (של Google) ואת הפיקסל של Meta (פייסבוק ואינסטגרם). הם מראים לנו אילו פרסומות הביאו לכניסה, להרשמה, להזמנה או לרכישה, ומאפשרים ל־Meta להציג לכם פרסומות שלנו שמתאימות לכם יותר.',
      {
        list: [
          'מה נשלח: כתובת העמוד, העובדה ששלב קרה (צפייה בעמוד או במחירים, שליחת טופס יצירת קשר, פתיחת חשבון, יצירת הזמנה או פרסומה, תחילת תשלום או השלמתו, עם המוצר והסכום), ומה שכל דפדפן שולח: כתובת IP, סוג הדפדפן והעוגיות שלמטה. איננו שולחים את השם, המייל או הטלפון שלכם, ולא שום דבר על אורחים.',
          '״_fbp״ ו־״_fbc״ (Meta): מבדילות בין דפדפנים וזוכרות על איזו פרסומת לחצו. עד 90 יום.',
          '״badook_signup״: שהרגע נפתח חשבון, כדי לספור אותו פעם אחת. עד 10 דקות. ״badook:counted:<התשלום>״ (אחסון הדפדפן): שתשלום כבר נספר.',
        ],
      },
      'המדידה לא פועלת בעמודי ההזמנות, בגלריות או בכל עמוד אחר שאורחים רואים. היא נשארת כבויה גם כשהדפדפן שולח Global Privacy Control או Do Not Track. Google ו־Meta מעבדות את המידע גם לפי מדיניות הפרטיות שלהן, במדינות אחרות ובהן ארצות הברית.',
      'אפשר לשנות את הבחירה בכל רגע דרך ״הגדרות עוגיות״ בתחתית עמודי האתר, ומאותו רגע לא נשלח עוד דבר. עוגיות שכבר נשמרו אפשר למחוק בהגדרות הדפדפן.',
    ],
    privacy: [
      'רק אם תאשרו זאת בהודעה על העוגיות, גם Google (Tag Manager) ו־Meta (הפיקסל) מקבלות מידע על השימוש שלכם בעמודי האתר עצמו: העמודים שראיתם, שלבים כמו פתיחת חשבון או תשלום, הסכום, כתובת ה־IP ומזהה של הדפדפן. אנחנו משתמשים בו כדי למדוד את הפרסום שלנו ולהתאים אותו. הוא לא כולל את השם, המייל או הטלפון שלכם, ולא מידע על אורחים. הפרטים, ואיך מבטלים את האישור, במדיניות העוגיות.',
    ],
  },
};
