import type { LegalBlock, LegalContext, LegalDoc, LegalDocKey } from './types';

/**
 * What the policies add while this deployment records visits (features/recording/config.ts), the way
 * legal/marketing.ts does for campaign measurement: the versions' own files are frozen and say there are
 * no tracking cookies, so the page of the version in force states what is used, and only then. Applied
 * after withMarketing. Kept in sync with features/recording.
 */
export function withRecording(key: LegalDocKey, doc: LegalDoc, c: Pick<LegalContext, 'locale'>): LegalDoc {
  const text = TEXT[c.locale === 'en' ? 'en' : 'he'];
  if (key === 'cookies')
    return {
      ...doc,
      intro: [
        ...doc.intro.map((b) => (typeof b === 'string' ? b.replace(text.none, '').trim() : b)),
        text.intro,
      ],
      sections: [
        ...doc.sections,
        { id: 'recording', heading: `${doc.sections.length + 1}. ${text.heading}`, body: text.section },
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
  {
    none: RegExp;
    intro: string;
    heading: string;
    section: readonly LegalBlock[];
    privacy: readonly LegalBlock[];
  }
> = {
  en: {
    none: /We do not use advertising or tracking cookies\./,
    intro: 'We also record how the site is used, with Microsoft Clarity and its cookies.',
    heading: 'Recordings of how the site is used',
    section: [
      'The site loads Microsoft Clarity, a service of Microsoft. It lets us replay how a page was used and see where people click and how far they scroll, so that we can find what doesn’t work and improve it. It can run on the site’s own pages, in the app, and on the pages guests open: invitations, directions and table pages, galleries and albums.',
      {
        list: [
          'What is recorded: the layout of the page, mouse movements, taps, clicks and scrolling, the page’s address and title (the title of an event’s page can include its hosts’ names, and an invitation’s address the name its hosts chose), and what any browser sends: IP address, approximate location, browser and device type.',
          'What is hidden before anything leaves your browser: whatever you type anywhere, and, in the app and on the pages guests open, the texts and pictures on the page, names and phone numbers of guests among them. The keys inside personal links are removed too.',
          'What is never recorded: gift and draft-review pages, password and sign-in-link pages, and our own management console.',
          '“_clck” (up to a year) and “_clsk” (a day): tell browsers apart and join the pages of one visit. Microsoft may also keep cookies of its own on its own sites’ addresses.',
        ],
      },
      'Microsoft keeps recordings for 30 days, and a small part of them, with the summaries, for up to 9 months. Microsoft also uses this information for purposes of its own, security and advertising among them, under its privacy statement (privacy.microsoft.com), in other countries among them the United States.',
      'It stays off when your browser sends Global Privacy Control or Do Not Track. You can also block Clarity in your browser’s settings. For visitors in the European Economic Area, the United Kingdom and Switzerland it is off until they allow it in the cookie notice, and “Cookie settings” at the bottom of the site’s pages changes that choice.',
    ],
    privacy: [
      'Microsoft (Clarity) records how you use the site’s pages, the app and the pages guests open: movements, clicks, scrolling, the pages’ addresses and titles, your IP address and an identifier of your browser. We use it to find problems and improve the service. What you type is hidden, and so are the texts and pictures in the app and on guests’ pages. The cookie policy has the details and how to keep it off.',
    ],
  },
  he: {
    none: /אנחנו לא משתמשים בעוגיות פרסום או מעקב\./,
    intro: 'אנחנו גם מקליטים את אופן השימוש באתר, בעזרת Microsoft Clarity והעוגיות שלה.',
    heading: 'הקלטה של השימוש באתר',
    section: [
      'האתר טוען את Microsoft Clarity, שירות של Microsoft. הוא מאפשר לנו לצפות מחדש באופן שבו השתמשו בעמוד ולראות איפה לוחצים ועד לאן גוללים, כדי למצוא מה לא עובד ולשפר. הוא יכול לפעול בעמודי האתר, באפליקציה ובעמודים שאורחים פותחים: הזמנות, עמודי הגעה ושולחן, גלריות ואלבומים.',
      {
        list: [
          'מה מוקלט: מבנה העמוד, תנועות העכבר, נגיעות, לחיצות וגלילה, כתובת העמוד והכותרת שלו (כותרת של עמוד אירוע יכולה לכלול את שמות המארחים, וכתובת של הזמנה את השם שהמארחים בחרו), ומה שכל דפדפן שולח: כתובת IP, מיקום משוער, סוג הדפדפן והמכשיר.',
          'מה מוסתר עוד לפני שמשהו יוצא מהדפדפן: כל מה שאתם מקלידים בכל מקום, ובאפליקציה ובעמודים שאורחים פותחים גם הטקסטים והתמונות שבעמוד, ובהם שמות וטלפונים של אורחים. גם המפתחות שבתוך קישורים אישיים מוסרים.',
          'מה לא מוקלט לעולם: עמודי מתנה ועמודי בדיקת טיוטה, עמודי סיסמה וקישורי התחברות, ומערכת הניהול שלנו.',
          '״_clck״ (עד שנה) ו־״_clsk״ (יום): מבדילות בין דפדפנים ומחברות את העמודים של אותו ביקור. ייתכן ש־Microsoft תשמור גם עוגיות משלה בכתובות של האתרים שלה.',
        ],
      },
      'Microsoft שומרת הקלטות 30 יום, וחלק קטן מהן, יחד עם הסיכומים, עד 9 חודשים. Microsoft משתמשת במידע גם למטרות שלה, ובהן אבטחה ופרסום, לפי הצהרת הפרטיות שלה (privacy.microsoft.com), במדינות אחרות ובהן ארצות הברית.',
      'ההקלטה נשארת כבויה כשהדפדפן שולח Global Privacy Control או Do Not Track. אפשר גם לחסום את Clarity בהגדרות הדפדפן. למבקרים מהאזור הכלכלי האירופי, מבריטניה ומשווייץ היא כבויה עד שיאשרו אותה בהודעה על העוגיות, ו״הגדרות עוגיות״ בתחתית עמודי האתר משנה את הבחירה הזו.',
    ],
    privacy: [
      'Microsoft (Clarity) מקליטה איך אתם משתמשים בעמודי האתר, באפליקציה ובעמודים שאורחים פותחים: תנועות, לחיצות, גלילה, כתובות העמודים והכותרות שלהם, כתובת ה־IP ומזהה של הדפדפן. אנחנו משתמשים בזה כדי למצוא תקלות ולשפר את השירות. מה שאתם מקלידים מוסתר, וכך גם הטקסטים והתמונות באפליקציה ובעמודי האורחים. הפרטים, ואיך משאירים את ההקלטה כבויה, במדיניות העוגיות.',
    ],
  },
};
