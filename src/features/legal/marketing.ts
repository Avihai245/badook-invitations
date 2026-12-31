import type { LegalBlock, LegalContext, LegalDoc, LegalDocKey } from './types';

/**
 * What the policies add while this deployment measures its campaigns (features/marketing/config.ts).
 * The versions' own files are frozen and say the site has no advertising cookies; with measurement on
 * that is no longer true, so the page of the version in force states what is used, and only then. The
 * archived copies at /legal/<doc>/<version> stay as they were. Kept in sync with features/marketing.
 */
export function withMarketing(
  key: LegalDocKey,
  doc: LegalDoc,
  c: Pick<LegalContext, 'locale'>,
  /** Google Analytics counts the site too */
  analytics = false,
): LegalDoc {
  const text = TEXT[c.locale === 'en' ? 'en' : 'he'];
  if (key === 'cookies')
    return {
      ...doc,
      intro: [text.intro],
      sections: [
        ...doc.sections.map((s) =>
          s.id === 'external'
            ? { ...s, body: s.body.map((b) => (typeof b === 'string' ? b.replace(...text.external) : b)) }
            : s,
        ),
        {
          id: 'marketing',
          heading: `${doc.sections.length + 1}. ${text.heading}`,
          body: [...text.section, ...(analytics ? text.analytics : [])],
        },
      ],
    };
  if (key === 'privacy')
    return {
      ...doc,
      sections: doc.sections.map((s) =>
        s.id === 'cookies'
          ? { ...s, body: [...s.body, ...text.privacy, ...(analytics ? text.privacyAnalytics : [])] }
          : s,
      ),
    };
  return doc;
}

const TEXT: Record<
  'he' | 'en',
  {
    intro: string;
    /** how external content is turned off, now that the notice offers no choice */
    external: [RegExp, string];
    heading: string;
    section: readonly LegalBlock[];
    analytics: readonly LegalBlock[];
    privacy: readonly LegalBlock[];
    privacyAnalytics: readonly LegalBlock[];
  }
> = {
  en: {
    intro:
      'Cookies are small files a website keeps in your browser; browser storage does a similar job. We use what the site needs in order to work or to remember a choice you made. The site’s own pages show external content (videos and maps from other companies) that you can turn off at any time. We also use cookies to measure how the site is used and our advertising.',
    external: [
      /choose “Essential only” in the notice, or switch off external content in its settings/,
      'switch it off in “Cookie settings” at the bottom of the site’s pages',
    ],
    heading: 'Measurement and advertising',
    section: [
      'When you open the site it loads Google Tag Manager (Google) and the Meta pixel (Facebook and Instagram). They tell us which ads led to a visit, a sign-up, an invitation or a purchase, and let Meta show you ads of ours that are more relevant to you.',
      {
        list: [
          'What is sent: the address of the page, that a step happened (a page seen, prices viewed, the contact form sent, an account opened, an invitation created or published, a payment started or completed, with the product and the amount), and what any browser sends: IP address, browser type and the cookies below. We do not send your name, email or phone number, or anything about guests.',
          '“_fbp” and “_fbc” (Meta): tell browsers apart and remember which ad was clicked. Up to 90 days.',
          '“badook_signup”: that an account was just opened, so it is counted once. Up to 10 minutes. “badook:counted:<payment>” (browser storage): that a payment was already counted.',
        ],
      },
      'It never runs on invitation pages, galleries or any other page guests see. It also stays off when your browser sends Global Privacy Control or Do Not Track. Google and Meta process this information under their own privacy policies too, in other countries among them the United States.',
      'To keep it off, use a browser that sends one of those signals or block these companies’ cookies in your browser’s settings, where cookies already saved can be deleted too. For visitors in the European Economic Area, the United Kingdom and Switzerland it is off until they allow it in the cookie notice, and “Cookie settings” at the bottom of the site’s pages changes that choice.',
    ],
    analytics: [
      'In the same way we use Google Analytics (Google), to see how the site and the app are used: which pages are opened, for how long, from which site or campaign people came, the steps listed above, and the approximate location and device type Google works out from the connection and the browser. Addresses are sent without the ids of events, and never the names or contents on a page. Its advertising features are off.',
      {
        list: [
          '“rsvp_ga” and “rsvp_ga_…” (Google Analytics): tell browsers and visits apart. Up to 13 months. “badook:counted:ga:<payment>” (browser storage): that a payment was already counted.',
        ],
      },
    ],
    privacy: [
      'Google (Tag Manager) and Meta (the pixel) also receive information about your use of the site’s own pages: the pages you saw, steps such as opening an account or paying, the amount, your IP address and an identifier of your browser. We use it to measure our advertising and make it more relevant. It does not include your name, email or phone number, or any information about guests. The cookie policy has the details and how to keep it off.',
    ],
    privacyAnalytics: [
      'Google Analytics also counts how the site and the app are used, including which screens of the app are opened, without the ids of events and without any information about guests.',
    ],
  },
  he: {
    intro:
      'עוגיות (Cookies) הן קבצים קטנים שאתר שומר בדפדפן שלכם; אחסון הדפדפן ממלא תפקיד דומה. אנחנו משתמשים במה שהאתר צריך כדי לעבוד או כדי לזכור בחירה שעשיתם. בעמודי האתר עצמו מוצג תוכן חיצוני (סרטונים ומפות של חברות אחרות) שאפשר לכבות בכל רגע. אנחנו משתמשים גם בעוגיות שמודדות את השימוש באתר ואת הפרסום שלנו.',
    external: [
      /לבחור ״רק חיוניות״ בהודעה, או לכבות תוכן חיצוני בהגדרות שלה/,
      'דרך ״הגדרות עוגיות״ בתחתית עמודי האתר',
    ],
    heading: 'מדידה ופרסום',
    section: [
      'כשנכנסים לאתר הוא טוען את Google Tag Manager (של Google) ואת הפיקסל של Meta (פייסבוק ואינסטגרם). הם מראים לנו אילו פרסומות הביאו לכניסה, להרשמה, להזמנה או לרכישה, ומאפשרים ל־Meta להציג לכם פרסומות שלנו שמתאימות לכם יותר.',
      {
        list: [
          'מה נשלח: כתובת העמוד, העובדה ששלב קרה (צפייה בעמוד או במחירים, שליחת טופס יצירת קשר, פתיחת חשבון, יצירת הזמנה או פרסומה, תחילת תשלום או השלמתו, עם המוצר והסכום), ומה שכל דפדפן שולח: כתובת IP, סוג הדפדפן והעוגיות שלמטה. איננו שולחים את השם, המייל או הטלפון שלכם, ולא שום דבר על אורחים.',
          '״_fbp״ ו־״_fbc״ (Meta): מבדילות בין דפדפנים וזוכרות על איזו פרסומת לחצו. עד 90 יום.',
          '״badook_signup״: שהרגע נפתח חשבון, כדי לספור אותו פעם אחת. עד 10 דקות. ״badook:counted:<התשלום>״ (אחסון הדפדפן): שתשלום כבר נספר.',
        ],
      },
      'המדידה לא פועלת בעמודי ההזמנות, בגלריות או בכל עמוד אחר שאורחים רואים. היא נשארת כבויה גם כשהדפדפן שולח Global Privacy Control או Do Not Track. Google ו־Meta מעבדות את המידע גם לפי מדיניות הפרטיות שלהן, במדינות אחרות ובהן ארצות הברית.',
      'כדי שהמדידה תישאר כבויה אפשר להשתמש בדפדפן ששולח אחד מהאותות האלה, או לחסום את העוגיות של החברות האלה בהגדרות הדפדפן, שם אפשר גם למחוק עוגיות שכבר נשמרו. למבקרים מהאזור הכלכלי האירופי, מבריטניה ומשווייץ היא כבויה עד שיאשרו אותה בהודעה על העוגיות, ו״הגדרות עוגיות״ בתחתית עמודי האתר משנה את הבחירה הזו.',
    ],
    analytics: [
      'באותו אופן אנחנו משתמשים גם ב־Google Analytics (של Google), כדי לראות איך משתמשים באתר ובאפליקציה: אילו עמודים נפתחים ולכמה זמן, מאיזה אתר או קמפיין הגיעו, השלבים שלמעלה, והמיקום המשוער וסוג המכשיר ש־Google מסיקה מהחיבור ומהדפדפן. הכתובות נשלחות בלי המזהים של האירועים, ולעולם לא השמות או התוכן שבעמוד. יכולות הפרסום שלו כבויות.',
      {
        list: [
          '״rsvp_ga״ ו־״rsvp_ga_…״ (Google Analytics): מבדילות בין דפדפנים ובין ביקורים. עד 13 חודשים. ״badook:counted:ga:<התשלום>״ (אחסון הדפדפן): שתשלום כבר נספר.',
        ],
      },
    ],
    privacy: [
      'גם Google (Tag Manager) ו־Meta (הפיקסל) מקבלות מידע על השימוש שלכם בעמודי האתר עצמו: העמודים שראיתם, שלבים כמו פתיחת חשבון או תשלום, הסכום, כתובת ה־IP ומזהה של הדפדפן. אנחנו משתמשים בו כדי למדוד את הפרסום שלנו ולהתאים אותו. הוא לא כולל את השם, המייל או הטלפון שלכם, ולא מידע על אורחים. הפרטים, ואיך משאירים את המדידה כבויה, במדיניות העוגיות.',
    ],
    privacyAnalytics: [
      'גם Google Analytics סופר איך משתמשים באתר ובאפליקציה, כולל אילו מסכים באפליקציה נפתחים, בלי המזהים של האירועים ובלי שום מידע על אורחים.',
    ],
  },
};
