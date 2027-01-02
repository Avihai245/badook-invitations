import type { GuideFaq } from '../types';

const f = (qHe: string, aHe: string, qEn: string, aEn: string, more: string): GuideFaq => ({
  q: { he: qHe, en: qEn },
  a: { he: aHe, en: aEn },
  more,
});

/** The thirty questions hosts ask most, each with a short answer and the article that explains it fully. */
export const GUIDE_FAQ: GuideFaq[] = [
  // ─── starting ───────────────────────────────────────────────────────────────────────────────
  f(
    'זה באמת בחינם?',
    'כן. בחינם מקבלים הזמנה דיגיטלית אחת פעילה, עד 150 מוזמנים, קישור אישי לכל אחד ושליחה מהוואטסאפ שלכם. אין צורך בכרטיס אשראי. אישורי הגעה, סידור שולחנות, תכנון וגלריה חיה כלולים בחבילות בתשלום.',
    'Is it really free?',
    'Yes. For free you get one active digital invitation, up to 150 guests, a personal link for each and sending from your own WhatsApp. No credit card needed. RSVPs, seating, planning and the live gallery come with the paid plans.',
    'plans-billing',
  ),
  f(
    'כמה זמן לוקח להכין הזמנה?',
    'בדרך כלל כמה דקות: בוחרים עיצוב, ממלאים שמות, תאריך ומקום, ומפרסמים. אפשר להמשיך לשפר גם אחר כך, באותו קישור.',
    'How long does it take to make an invitation?',
    'Usually a few minutes: choose a design, fill in names, date and place, and publish. You can keep improving it afterwards, on the same link.',
    'create-invitation',
  ),
  f(
    'אני לא מבין בעיצוב. אצליח?',
    'כן. כל עיצוב כבר מוכן, ומשנים בו רק טקסטים ותמונות. הצבעים והגופנים מסודרים כך שתמיד נראה טוב, ו"ביטול פעולה" מחזיר כל טעות.',
    'I know nothing about design. Will I manage?',
    'Yes. Every design is ready, and you only change texts and photos. The colors and fonts are set to always look good, and “Undo” takes back any mistake.',
    'editor-basics',
  ),
  f(
    'אפשר לעבוד מהטלפון?',
    'כן, הכול עובד בטלפון, כולל העורך. לרשימה ארוכה או לסידור שולחנות נוח יותר מחשב. זה אותו חשבון, וממשיכים מאיפה שעצרתם.',
    'Can I work from my phone?',
    'Yes, everything works on a phone, the editor included. For a long list or the seating plan a computer is more comfortable. It’s the same account, and you carry on where you stopped.',
    'navigation',
  ),
  f(
    'באילו שפות אפשר ליצור הזמנה?',
    'בשבע: עברית, אנגלית, רוסית, ערבית, צרפתית, ספרדית ואמהרית. אפשר כמה שפות באותה הזמנה, והאורח בוחר.',
    'Which languages can an invitation be in?',
    'Seven: Hebrew, English, Russian, Arabic, French, Spanish and Amharic. One invitation can have several, and the guest chooses.',
    'languages',
  ),
  f(
    'לא קיבלתי את מייל האישור. מה עושים?',
    'מחכים שתי דקות, בודקים בספאם ובקידומי מכירות ומוודאים שהכתובת נכונה. אפשר גם להיכנס עם Google, בלי מייל בכלל.',
    'I didn’t get the confirmation email. What now?',
    'Wait two minutes, check spam and promotions and make sure the address is right. You can also sign in with Google, with no email at all.',
    'fix-sign-in',
  ),

  // ─── the invitation ─────────────────────────────────────────────────────────────────────────
  f(
    'אפשר לשנות את ההזמנה אחרי ששלחתי?',
    'כן. משנים ב"עיצוב ההזמנה" ומפרסמים שוב. האורחים רואים את השינוי באותו קישור, ולא צריך לשלוח מחדש.',
    'Can I change the invitation after sending it?',
    'Yes. Change it in “Invitation design” and publish again. Guests see the change on the same link, with no need to resend.',
    'publish-and-share',
  ),
  f(
    'שיניתי משהו והאורחים לא רואים. למה?',
    'שינויים נשמרים כטיוטה עד שמפרסמים. לוחצים "פרסום השינויים", ומבקשים מהאורח לרענן את הדף.',
    'I changed something and guests don’t see it. Why?',
    'Changes stay a draft until you publish. Click “Publish changes”, and ask the guest to refresh the page.',
    'fix-invitation',
  ),
  f(
    'איך מחליפים עיצוב בלי להתחיל מחדש?',
    'בעורך, בלשונית "עיצוב", לוחצים "עיצוב אחר". השמות, התאריך, הטקסטים והתשובות נשארים, ואפשר לחזור לעיצוב הקודם.',
    'How do I switch designs without starting over?',
    'In the editor’s “Design” tab click “Another design”. Names, date, texts and replies stay, and you can go back to the previous design.',
    'colors-fonts',
  ),
  f(
    'למה המוזיקה לא מתחילה לבד?',
    'טלפונים לא מרשים לאתר להשמיע קול לפני שנוגעים במסך. המוזיקה מתחילה ברגע שהאורח נוגע כדי לפתוח את ההזמנה.',
    'Why doesn’t the music start by itself?',
    'Phones don’t let a site play sound before the screen is touched. The music starts the moment the guest touches to open the invitation.',
    'opening-music',
  ),
  f(
    'איך מוסיפים קישור למתנה בביט או בפייבוקס?',
    'בעורך מוסיפים את הסקשן "מתנות" ומדביקים את הקישור. האורח לוחץ ועובר ישר לאפליקציה. אנחנו לא נוגעים בכסף.',
    'How do I add a gift link for Bit or PayBox?',
    'In the editor add the “Gifts” section and paste the link. The guest taps it and goes straight to the app. We never touch the money.',
    'gifts-section',
  ),
  f(
    'איך משנים את התמונה שמופיעה בוואטסאפ ליד הקישור?',
    'בעורך, ב"הגדרות" ← "קישור ושיתוף", ואז מפרסמים. וואטסאפ זוכר את התמונה הישנה בצ׳אטים שבהם כבר שלחתם, ובשליחה חדשה תופיע החדשה.',
    'How do I change the picture WhatsApp shows with the link?',
    'In the editor, under “Settings” → “Link & sharing”, then publish. WhatsApp remembers the old picture in chats you already sent to, and a new send shows the new one.',
    'publish-and-share',
  ),
  f(
    'אפשר להראות להורים לפני ששולחים לכולם?',
    'כן. שולחים למשפחה קישור לטיוטה, והם כותבים הערות על ההזמנה עצמה. אף אורח לא רואה את זה.',
    'Can I show my parents before sending it to everyone?',
    'Yes. Send the family a link to the draft, and they write notes on the invitation itself. No guest sees it.',
    'family-review',
  ),

  // ─── guests and sending ─────────────────────────────────────────────────────────────────────
  f(
    'איך מעלים רשימת מוזמנים מאקסל?',
    'ב"מוזמנים ושליחה" לוחצים "הוספת מוזמנים" ← "העלאת רשימה מאקסל". מספיקות שתי עמודות: שם וטלפון. אין לכם קובץ? יש שם קובץ לדוגמה.',
    'How do I upload a guest list from Excel?',
    'In “Guests & sending” click “Add guests” → “Upload a list from Excel”. Two columns are enough: name and phone. No file? There’s a sample there.',
    'import-guests',
  ),
  f(
    'איך שולחים את ההזמנה לכולם בוואטסאפ?',
    'בחינם: "שליחה מהוואטסאפ שלי" פותח לכל מוזמן צ׳אט עם הודעה מוכנה, ואתם רק לוחצים שליחה. בחבילות בתשלום אפשר לשלוח לכולם בבת אחת מהמספר הרשמי.',
    'How do I send the invitation to everyone on WhatsApp?',
    'For free: “Send from my WhatsApp” opens each guest’s chat with a ready message, and you just tap send. On the paid plans you can send to everyone at once from the official number.',
    'whatsapp-sending',
  ),
  f(
    'הוספתי מוזמנים אחרי ששלחתי. איך שולחים רק להם?',
    'בשליחה בוחרים "מי שעוד לא קיבל". מי שכבר קיבל לא יקבל שוב.',
    'I added guests after sending. How do I send only to them?',
    'When sending, choose those who haven’t got it yet. Whoever already did won’t get it again.',
    'whatsapp-sending',
  ),
  f(
    'מה ההבדל בין קישור אישי לקישור כללי?',
    'קישור אישי שייך למוזמן אחד: השם שלו כבר בטופס, ואתם רואים אם הוא פתח ומה ענה. קישור כללי אחד לכולם, ומתאים לקבוצת וואטסאפ או להזמנה מודפסת.',
    'What’s the difference between a personal link and the general one?',
    'A personal link belongs to one guest: their name is already in the form, and you see whether they opened it and what they answered. The general link is the same for everyone, good for a WhatsApp group or a printed card.',
    'personal-links',
  ),
  f(
    'אורח אומר שלא קיבל את ההודעה. מה עושים?',
    'בודקים ליד השם שלו ברשימה: הסיבה כתובה שם. מתקנים את המספר ושולחים שוב, או לוחצים "העתקת הקישור האישי" ושולחים לו בדרך אחרת.',
    'A guest says they didn’t get the message. What do I do?',
    'Look next to their name on the list: the reason is there. Fix the number and send again, or click “Copy the personal link” and send it another way.',
    'fix-sending',
  ),

  // ─── replies ────────────────────────────────────────────────────────────────────────────────
  f(
    'האורחים צריכים אפליקציה או הרשמה?',
    'לא. הקישור נפתח בדפדפן של הטלפון. גם אישור הגעה וגם העלאת תמונות לגלריה עובדים בלי אפליקציה ובלי הרשמה.',
    'Do guests need an app or an account?',
    'No. The link opens in the phone’s browser. Both the RSVP and uploading photos to the gallery work with no app and no sign-up.',
    'guest-view',
  ),
  f(
    'איך רואים מי אישר הגעה?',
    'ב"אישורי הגעה" רואים כמה מגיעים, מי ענה ומה כתב, וב"מוזמנים ושליחה" רואים תשובה ליד כל שם. אישורי הגעה כלולים בחבילת Pro.',
    'How do I see who’s coming?',
    '“RSVPs” shows how many are coming, who answered and what they wrote, and “Guests & sending” shows the answer next to each name. RSVPs come with Pro.',
    'rsvp-and-notifications',
  ),
  f(
    'אורח אישר בטלפון. איך רושמים את זה?',
    'ב"מוזמנים ושליחה" לוחצים על התא בעמודת "הגעה" ליד השם, ובוחרים כמה מגיעים.',
    'A guest confirmed by phone. How do I record it?',
    'In “Guests & sending” click the cell in the “Coming” column next to the name, and choose how many are coming.',
    'manage-guests',
  ),
  f(
    'אורח יכול לשנות את התשובה שלו?',
    'כן. הוא פותח שוב את אותו קישור ומעדכן. התשובה החדשה מחליפה את הקודמת ולא נספרת פעמיים.',
    'Can a guest change their answer?',
    'Yes. They open the same link again and update it. The new answer replaces the old one and isn’t counted twice.',
    'guest-view',
  ),
  f(
    'איך שולחים תזכורת רק למי שלא ענה?',
    'ב"הודעות ותזמון" בוחרים "תזכורת לאישור הגעה". היא הולכת רק למי שעוד לא ענה ברגע השליחה, ואפשר לתזמן אותה מראש.',
    'How do I remind only those who haven’t answered?',
    'In “Messages & scheduling” choose the RSVP reminder. It goes only to whoever hasn’t answered at the moment of sending, and you can schedule it ahead.',
    'whatsapp-messages',
  ),
  f(
    'למה "מגיעים" ו"עוד לא ענו" לא מסתדרים?',
    'כנראה הגיעו תשובות מהקישור הכללי שעוד לא שויכו למוזמן ברשימה. לוחצים "שיוך למוזמנים" ומתאימים כל תשובה לשם.',
    'Why don’t “Coming” and “Not answered” add up?',
    'Some replies probably came through the general link and aren’t matched to a guest yet. Click “Match to guests” and match each reply to a name.',
    'rsvp-and-notifications',
  ),

  // ─── the day ────────────────────────────────────────────────────────────────────────────────
  f(
    'איך מסדרים שולחנות מהר?',
    'בוחרים אולם מוכן ולוחצים "סידור אוטומטי". המערכת מושיבה את כל מי שאישר לפי קבוצות, ואחר כך גוררים כדי לדייק.',
    'What’s the quick way to arrange the tables?',
    'Choose a ready-made hall and click “Auto-seat”. Everyone who said yes is seated by group, and then you drag to fine-tune.',
    'auto-seating',
  ),
  f(
    'איך האורחים יודעים באיזה שולחן הם?',
    'לוחצים "לשלוח לאורחים את השולחן", וכל משפחה מקבלת קישור עם המספר והמפה. אפשר גם להדפיס כרטיסים או רשימה לכניסה.',
    'How do guests know which table is theirs?',
    'Click “Send guests their table”, and each family gets a link with the number and the map. You can also print cards or a list for the entrance.',
    'send-table',
  ),
  f(
    'איך אוספים את התמונות שהאורחים צילמו?',
    'מפעילים את הגלריה החיה ומדפיסים את קוד ה-QR לשולחנות. האורחים סורקים ומעלים, ואחרי האירוע מורידים הכול בקובץ אחד.',
    'How do I collect the photos guests took?',
    'Turn on the live gallery and print its QR code for the tables. Guests scan and upload, and after the event you download it all in one file.',
    'live-gallery',
  ),

  // ─── the account ────────────────────────────────────────────────────────────────────────────
  f(
    'איך מבטלים את המנוי?',
    'ב"חבילה וחיובים" לוחצים "ביטול המנוי". אין חיובים נוספים, והחבילה נשארת פעילה עד סוף התקופה ששולמה.',
    'How do I cancel my subscription?',
    'In “Plan & billing” click “Cancel subscription”. There are no more charges, and the plan stays active until the end of the paid period.',
    'cancel-plan',
  ),
  f(
    'איך מוחקים הזמנה או פותחים עוד אחת?',
    'מעבירים את הישנה לארכיון ב"הגדרות האירוע" או בתפריט ⋯ של הכרטיס. היא נסגרת לאורחים, לא נספרת בחבילה, ואפשר להחזיר אותה.',
    'How do I remove an invitation or start another?',
    'Archive the old one in “Event settings” or from the card’s ⋯ menu. It closes to guests, stops counting toward your plan, and can be restored.',
    'event-settings',
  ),
  f(
    'איך מדברים עם אדם אמיתי?',
    'פותחים "פנייה חדשה" ב"תמיכה", או לוחצים "לדבר עם נציג" בתחתית הצ׳אט. התשובה מגיעה לאתר ולמייל.',
    'How do I talk to a real person?',
    'Open a “New ticket” in “Support”, or click “Talk to a person” under the chat. The answer comes to the site and to your email.',
    'contact-team',
  ),
];
