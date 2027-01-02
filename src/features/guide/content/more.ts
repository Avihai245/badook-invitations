import type { GuideArticle, GuideStep, L2 } from '../types';

const l = (he: string, en: string, more: Omit<GuideStep, 'he' | 'en'> = {}): GuideStep => ({
  he,
  en,
  ...more,
});
const t = (he: string, en: string): L2 => ({ he, en });

/**
 * The guide's articles around the invitation: the account, the guests and their messages, the day and
 * what comes after it, and what to do when something doesn't work. Button names are the app's own
 * labels (src/lib/i18n), in quotes: a unit test looks each one up.
 */
export const MORE_ARTICLES: GuideArticle[] = [
  // ─── start ──────────────────────────────────────────────────────────────────────────────────
  {
    slug: 'sign-up',
    section: 'start',
    title: t('נרשמים ונכנסים', 'Sign up and sign in'),
    what: t(
      'פותחים חשבון עם Google או עם אימייל וסיסמה. ההרשמה והבנייה של ההזמנה בחינם, ולא צריך כרטיס אשראי.',
      'Open an account with Google, or with an email and password. Signing up and building the invitation are free, and no credit card is needed.',
    ),
    why: t(
      'החשבון שומר את ההזמנה ואת המוזמנים, ואפשר להמשיך מכל טלפון או מחשב.',
      'Your account keeps the invitation and the guests, so you can carry on from any phone or computer.',
    ),
    steps: [
      l('פותחים את עמוד ההרשמה.', 'Open the sign-up page.', { go: 'signup', shot: 'signup' }),
      l(
        'הכי מהיר: "המשך עם Google". אין מה לזכור.',
        'The fastest way: “Continue with Google”. Nothing to remember.',
      ),
      l(
        'או ממלאים אימייל וסיסמה של 8 תווים לפחות, ולוחצים "יצירת חשבון".',
        'Or fill in an email and a password of at least 8 characters, and click “Create account”.',
      ),
      l(
        'נרשמתם עם אימייל? פותחים את המייל ששלחנו ולוחצים על הכפתור שבו. הוא מכניס אתכם ישר למערכת.',
        'Signed up by email? Open the message we sent and click the button in it. It takes you straight in.',
      ),
      l('בפעם הבאה נכנסים באותה דרך שבה נרשמתם.', 'Next time, sign in the same way you signed up.', {
        go: 'login',
      }),
    ],
    tips: [
      l(
        'לא רואים את המייל? בודקים בספאם ובקידומי מכירות. אפשר גם ללחוץ "שליחת המייל שוב", או "הכתובת לא נכונה? תיקון הכתובת".',
        'Can’t see the email? Check spam and promotions. You can also click “Send the email again”, or “Wrong address? Fix it”.',
      ),
      l(
        'שכחתם סיסמה? מבקשים קישור חדש בעמוד האיפוס.',
        'Forgot your password? Ask for a new link on the reset page.',
        { go: 'forgot', see: 'fix-sign-in' },
      ),
    ],
    next: ['quick-start', 'create-invitation', 'fix-sign-in'],
    keywords: t(
      'הרשמה, להירשם, כניסה, התחברות, להתחבר, חשבון, Google, גוגל, סיסמה, מייל אישור, לפתוח חשבון, בחינם',
      'sign up, register, sign in, log in, account, Google, password, confirmation email, open an account, free',
    ),
    go: 'signup',
  },
  {
    slug: 'get-help',
    section: 'start',
    title: t('מקבלים עזרה בכל מסך', 'Get help on any screen'),
    what: t(
      'בכל מסך יש "?" שמסביר את הכפתורים, עוזר שעונה מיד בכל שעה, וצוות שאפשר לכתוב לו.',
      'Every screen has a “?” that explains its buttons, an assistant that answers right away at any hour, and a team you can write to.',
    ),
    why: t(
      'לא נתקעים. התשובה נמצאת במרחק לחיצה אחת ממה שאתם עושים.',
      'You never get stuck. The answer is one click from what you’re doing.',
    ),
    steps: [
      l(
        'לוחצים על ה-"?" ליד כותרת האזור, ורואים מה כל כפתור עושה.',
        'Click the “?” by an area’s title to see what each button does.',
      ),
      l(
        'לוחצים "מדריך ועזרה" בסרגל הצד (בטלפון: "עזרה" למטה). המדריך של המסך שלכם מופיע ראשון.',
        'Click “Guide & help” in the sidebar (on a phone: “Help” at the bottom). Your screen’s guide comes first.',
        { go: 'home', shot: 'help' },
      ),
      l(
        'בלשונית "שאלו את העוזר" כותבים שאלה במילים שלכם. הוא עונה ומצרף קישור ישר למדריך המתאים.',
        'In the “Ask the assistant” tab write a question in your own words. It answers, and links straight to the right guide.',
      ),
      l(
        'צריכים אדם? "לדבר עם נציג" בתחתית הצ׳אט שולח לצוות את השאלה עם כל השיחה.',
        'Need a person? “Talk to a person” under the chat sends the team your question with the whole conversation.',
        { see: 'contact-team' },
      ),
    ],
    tips: [
      l(
        'העוזר לא רואה את הפרטים של האירוע שלכם, ולכן כדאי לתאר לו מה מופיע על המסך.',
        'The assistant can’t see your event’s details, so describe what’s on your screen.',
      ),
      l('לא כותבים בצ׳אט סיסמאות או פרטי אשראי.', 'Never write passwords or card details in the chat.'),
    ],
    next: ['contact-team', 'navigation', 'event-home'],
    keywords: t(
      'עזרה, עוזר, צ׳אט, תמיכה, שאלה, סימן שאלה, איך משתמשים, מדריך, הסבר, נציג',
      'help, assistant, chat, support, question, how to use, guide, explain, agent',
    ),
    go: 'home',
  },

  {
    slug: 'smart-agent',
    section: 'design',
    title: t('הסוכן החכם: כותבים, והוא עושה', 'The smart agent: you write, it does'),
    what: t(
      'צ׳אט שעושה במקומכם: פותח אירוע, משנה טקסטים וצבעים, מוסיף מוזמנים, מסדר שולחנות ומכין הודעות.',
      'A chat that does it for you: opens an event, changes texts and colors, adds guests, arranges tables and prepares messages.',
    ),
    why: t(
      'לא צריך לדעת איפה כל כפתור נמצא. כותבים מה רוצים במילים פשוטות.',
      'You don’t need to know where each button is. Write what you want in plain words.',
    ),
    steps: [
      l(
        'לוחצים "הסוכן החכם" בתפריט האירוע, או על הבועה בפינת המסך.',
        'Click “Smart agent” in the event’s menu, or the bubble in the corner of the screen.',
        { go: 'home' },
      ),
      l(
        'כותבים בקשה, למשל "תשנה את הצבע לבורדו ותוסיף את משפחת כהן, 4 אנשים".',
        'Write a request, for example “change the color to burgundy and add the Cohen family, 4 people”.',
      ),
      l(
        'שינוי רגיל נעשה מיד. לא אהבתם? כותבים "תחזיר כמו שהיה".',
        'An ordinary change is made right away. Don’t like it? Write “put it back”.',
      ),
      l(
        'לפני שליחה לאורחים, פרסום או מחיקה מופיע כרטיס. שום דבר לא קורה עד שאתם לוחצים "אישור".',
        'Before sending to guests, publishing or deleting, a card appears. Nothing happens until you approve it.',
      ),
    ],
    tips: [
      l(
        'תשלום ומחיקת חשבון לא נעשים מהצ׳אט. הוא מפנה אתכם למסך הנכון.',
        'Payments and deleting an account aren’t done from the chat. It points you to the right screen.',
      ),
      l(
        'הסוכן נפתח בהדרגה. אם הוא עוד לא אצלכם, כל הפעולות זמינות במסכים הרגילים.',
        'The agent is being opened gradually. If you don’t have it yet, everything is available on the regular screens.',
      ),
    ],
    next: ['get-help', 'quick-create-ai', 'edit-in-words'],
    keywords: t(
      'סוכן, סוכן חכם, AI, בינה מלאכותית, שיעשה במקומי, צ׳אט שמבצע, לבקש במילים',
      'agent, smart agent, AI, artificial intelligence, do it for me, chat, ask in words',
    ),
    go: 'home',
    plan: 'pro',
  },

  // ─── invite ─────────────────────────────────────────────────────────────────────────────────
  {
    slug: 'save-the-date',
    section: 'invite',
    title: t('שמרו את התאריך, לפני ההזמנה', 'Save the Date, before the invitation'),
    what: t(
      'הזמנה קצרה עם השמות והתאריך בלבד, ששולחים חודשים מראש. כשההזמנה המלאה מוכנה, היא נבנית מאותם פרטים.',
      'A short invitation with just the names and the date, sent months ahead. When the full invitation is ready, it’s built from the same details.',
    ),
    why: t(
      'האורחים שומרים את הערב ביומן עוד לפני שסגרתם את כל הפרטים.',
      'Guests keep the evening free before you’ve settled every detail.',
    ),
    steps: [
      l(
        'ב"אירוע חדש" בוחרים בסוג האירוע "Save the Date", וממלאים שמות ותאריך.',
        'In “New event” choose “Save the Date” as the kind of event, and fill in the names and date.',
        { go: 'newEvent' },
      ),
      l(
        'בוחרים עיצוב, עוברים עליו בעורך ומפרסמים. מקום עוד לא חובה.',
        'Choose a design, go over it in the editor and publish. A place isn’t required yet.',
        { see: 'publish-and-share' },
      ),
      l('שולחים את הקישור לאורחים.', 'Send guests the link.', { go: 'share' }),
      l(
        'כשמוכנים להזמנה המלאה: ב"האירועים שלי" פותחים את התפריט ⋯ של הכרטיס ולוחצים "יצירת ההזמנה המלאה".',
        'Ready for the full invitation? In “My events” open the card’s ⋯ menu and click “Create the full invitation”.',
        { go: 'events', shot: 'event-menu' },
      ),
      l(
        'משלימים ומפרסמים. מי שפותח את הקישור הישן מקבל ממנו קישור להזמנה המלאה.',
        'Complete it and publish. Anyone opening the old link is offered the full invitation.',
      ),
    ],
    tips: [l('שתי ההזמנות נספרות בחבילה כהזמנה אחת.', 'The two invitations count as one in your plan.')],
    next: ['create-invitation', 'publish-and-share', 'import-guests'],
    keywords: t(
      'save the date, שמרו את התאריך, סייב דה דייט, הודעה מוקדמת, לפני ההזמנה, תאריך',
      'save the date, early notice, before the invitation, announce the date',
    ),
    go: 'newEvent',
  },
  {
    slug: 'manage-guests',
    section: 'invite',
    title: t('מנהלים את רשימת המוזמנים', 'Manage the guest list'),
    what: t(
      'מחפשים, מסננים, מעדכנים ומוחקים מוזמנים, רושמים תשובה של מי שענה בטלפון ומורידים הכול לאקסל.',
      'Search, filter, update and delete guests, record the answer of someone who told you by phone, and download it all to Excel.',
    ),
    why: t(
      'הרשימה היא המקור לכל השאר: השליחה, הסידור בשולחנות והכמות לאולם.',
      'The list feeds everything else: sending, seating and the numbers for the venue.',
    ),
    steps: [
      l(
        'פותחים "מוזמנים ושליחה". למעלה רואים כמה אנשים מגיעים, כמה לא ענו וכמה לא מגיעים.',
        'Open “Guests & sending”. At the top: how many people are coming, haven’t answered and aren’t coming.',
        { go: 'guests' },
      ),
      l(
        'לוחצים על סינון מעל הטבלה, למשל "בלי תשובה" או "לא נשלח", או מחפשים שם.',
        'Click a filter above the table, such as “No reply” or “Not sent”, or search for a name.',
      ),
      l('לעריכה או מחיקה: תפריט ⋯ בשורה של המוזמן.', 'To edit or delete: the ⋯ menu on the guest’s row.'),
      l(
        'ענו לכם בטלפון? לוחצים על התא בעמודת "הגעה", בוחרים "מגיעים" וכמה, או "לא מגיעים".',
        'Told you by phone? Click the cell in the “Coming” column, choose “Coming” and how many, or “Not coming”.',
        { shot: 'guest-answer' },
      ),
      l(
        'ליד מוזמן כתוב "+2 ביקשו"? הוא רוצה להביא עוד אנשים. לוחצים "לאשר" או "לא לאשר".',
        'A guest shows “+2 asked”? They’d like to bring more people. Click “Approve” or “Decline”.',
      ),
      l(
        'לקובץ מסודר: בתפריט ⋯ שבראש העמוד לוחצים "ייצוא לאקסל".',
        'For a tidy file: in the ⋯ menu at the top of the page click “Export to Excel”.',
      ),
    ],
    tips: [
      l(
        'המספר ב"מוזמנים" הוא כמה אנשים הזמנתם בשורה הזאת. מהקישור האישי אפשר לאשר עד המספר הזה.',
        'The number under “Invited” is how many people that row invites. Their personal link can confirm up to that number.',
      ),
      l(
        'מסמנים כמה מוזמנים יחד, ולמטה מופיעות פעולות לכולם.',
        'Tick several guests and actions for all of them appear.',
      ),
      l(
        'עמודת "קבוצה" (משפחה, צבא, עבודה) משמשת אחר כך בסידור השולחנות. שווה למלא.',
        'The “Group” column (family, army, work) is used later for the seating. Worth filling in.',
        { see: 'auto-seating' },
      ),
    ],
    next: ['import-guests', 'rsvp-and-notifications', 'seating'],
    keywords: t(
      'רשימת מוזמנים, לערוך מוזמן, למחוק מוזמן, למחוק אורח, סינון, חיפוש, ייצוא לאקסל, עדכון ידני, אישר בטלפון, להוסיף מגיעים, כמות, קבוצות, ביקשו להוסיף',
      'guest list, edit a guest, delete a guest, filter, search, export to Excel, update by hand, confirmed by phone, plus one, party size, groups, asked for more',
    ),
    screens: ['guests'],
    shot: 'guests',
  },
  {
    slug: 'whatsapp-messages',
    section: 'invite',
    title: t('תזכורות, תודה ותזמון בוואטסאפ', 'WhatsApp reminders, thank-yous and scheduling'),
    what: t(
      'מסך אחד לכל ההודעות: הזמנה, תזכורת למי שלא ענה, תזכורת לפני האירוע ותודה אחריו. שולחים עכשיו, או מפעילים רצף שנשלח לבד.',
      'One screen for every message: the invitation, a reminder to who hasn’t answered, a reminder before the event and a thank-you after. Send now, or turn on a sequence that goes by itself.',
    ),
    why: t(
      'התזכורות הן מה שמביא את התשובות. כשהן מתוזמנות, אתם לא צריכים לרדוף אחרי אף אחד.',
      'Reminders are what bring the replies in. Once scheduled, you don’t have to chase anyone.',
    ),
    steps: [
      l('ב"מוזמנים ושליחה" לוחצים "הודעות ותזמון".', 'In “Guests & sending” click “Messages & scheduling”.', {
        go: 'messages',
        shot: 'messages',
      }),
      l(
        'לשליחה אחת: ב"שליחה ידנית" בוחרים הודעה, למי לשלוח, ומתי: "עכשיו" או "בתאריך ושעה".',
        'For a single send: in “Send now” choose the message, to whom, and when: “Now” or “On a date and time”.',
      ),
      l(
        'לרצף שלם: עוברים ל"תזמון חכם" ובוחרים "בסיסי", "מתקדם", "חכם" או "פרימיום".',
        'For a whole sequence: switch to “Smart scheduling” and choose “Basic”, “Advanced”, “Smart” or “Premium”.',
        { shot: 'smart-schedule' },
      ),
      l(
        'עוברים על השלבים: מתי כל הודעה יוצאת ולמי. "עריכה" משנה כל שלב.',
        'Go over the stages: when each message goes and to whom. “Edit” changes any of them.',
      ),
      l(
        'לוחצים "לסקירה ולהפעלה", בודקים את העלות ולוחצים "הפעלת התזמון".',
        'Click “Review & turn on”, check the cost and click “Turn scheduling on”.',
      ),
      l(
        'ב"מה נשלח" רואים מי קיבל ומי קרא. "השהיה" עוצרת הכול בכל רגע.',
        'Under “What was sent” see who received and read it. “Pause” stops everything at any moment.',
      ),
    ],
    tips: [
      l(
        'הרשימה נקבעת ברגע השליחה: מי שענה בינתיים לא יקבל תזכורת.',
        'Recipients are decided when it’s sent: whoever answered meanwhile gets no reminder.',
      ),
      l(
        'המערכת לא שולחת בין 22:00 ל-08:00 ולא בשבת. ההודעה יוצאת מיד אחר כך.',
        'Nothing is sent between 22:00 and 08:00 or on Shabbat. The message goes right after.',
      ),
      l(
        'כל הודעה מהמספר הרשמי היא קרדיט אחד. כדאי לבדוק שיש מספיק לפני שמפעילים רצף.',
        'Each message from the official number is one credit. Check you have enough before turning a sequence on.',
        { go: 'billing', see: 'plans-billing' },
      ),
    ],
    next: ['whatsapp-sending', 'rsvp-and-notifications', 'fix-sending'],
    keywords: t(
      'תזכורת, תזכורות, תזמון, לתזמן, הודעת תודה, אוטומטי, רצף הודעות, למי שלא ענה, לפני האירוע, יום האירוע, הודעות',
      'reminder, reminders, schedule, scheduling, thank-you message, automatic, sequence, who hasn’t answered, before the event, messages',
    ),
    screens: ['guests'],
    go: 'messages',
    plan: 'pro',
  },
  {
    slug: 'rsvp-form',
    section: 'invite',
    title: t('מה שואלים באישור ההגעה', 'What the RSVP form asks'),
    what: t(
      'הטופס שבתוך ההזמנה: כמה מבוגרים וילדים, טלפון, העדפות אוכל, ברכה וכל שאלה שתרצו להוסיף.',
      'The form inside the invitation: how many adults and children, a phone, food preferences, a wish, and any question you want to add.',
    ),
    why: t(
      'שואלים פעם אחת את מה שהאולם ישאל אתכם: כמה ילדים, כמה צמחוניים, מי צריך הסעה.',
      'Ask once what the venue will ask you: how many children, how many vegetarians, who needs the shuttle.',
    ),
    steps: [
      l('בעורך, בלשונית "סקשנים", פותחים "אישור הגעה".', 'In the editor’s “Sections” tab, open “RSVP”.', {
        go: 'design',
        shot: 'rsvp-form',
      }),
      l(
        'ב"שדות בטופס" קובעים אם לשאול על ילדים, אם הטלפון חובה ואם לבקש אימייל.',
        'Under “Form fields” decide whether to ask about children, require a phone and ask for an email.',
      ),
      l(
        'ב"העדפות תזונה" מדליקים "לשאול על העדפות תזונה" ומסמנים את האפשרויות.',
        'Under “Dietary preferences” turn on “Ask about dietary preferences” and tick the options.',
      ),
      l(
        '"הוספת שאלה" מוסיף שאלה שלכם: "טקסט חופשי", "בחירה מרשימה" או "כן / לא".',
        '“Add a question” adds your own: “Free text”, “Pick from a list” or “Yes / No”.',
      ),
      l(
        'ב"הגדרות" ← "פרטי האירוע" קובעים "תאריך אחרון לאישור הגעה". אחריו הטופס נסגר.',
        'In “Settings” → “Event details” set the “RSVP deadline”. The form closes after it.',
      ),
      l('מפרסמים כדי שהאורחים יראו את הטופס החדש.', 'Publish so guests see the new form.', {
        see: 'publish-and-share',
      }),
    ],
    tips: [
      l(
        'טופס קצר מקבל יותר תשובות. שואלים רק את מה שבאמת צריך.',
        'A short form gets more replies. Ask only what you really need.',
      ),
      l(
        'קובעים דדליין של שבועיים לפני האירוע, כדי שיישאר זמן לסגור כמויות עם האולם.',
        'Set the deadline two weeks before the event, so there’s time to settle numbers with the venue.',
      ),
    ],
    next: ['rsvp-and-notifications', 'guest-view', 'whatsapp-messages'],
    keywords: t(
      'טופס, שאלות, אישור הגעה, ילדים, תזונה, צמחוני, טבעוני, כשר, גלוטן, הסעה, דדליין, תאריך אחרון, טלפון חובה, מגבלת מגיעים',
      'form, questions, RSVP, children, dietary, vegetarian, vegan, kosher, gluten, shuttle, deadline, phone required, limit guests',
    ),
    screens: ['design'],
    plan: 'pro',
  },
  {
    slug: 'guest-view',
    section: 'invite',
    title: t('מה האורחים רואים ואיך הם עונים', 'What guests see and how they answer'),
    what: t(
      'האורח פותח קישור בטלפון, בלי אפליקציה ובלי הרשמה: מעטפה, ההזמנה, ניווט, יומן, ואם הפעלתם, אישור הגעה.',
      'A guest opens a link on their phone, with no app and no sign-up: the envelope, the invitation, directions, calendar and, if you have it on, the RSVP.',
    ),
    why: t(
      'כשיודעים מה הצד השני רואה, קל לענות ל"איך אני מאשר?" ולבדוק הכול לפני ששולחים.',
      'Knowing what the other side sees makes “how do I confirm?” easy to answer, and lets you check it all before sending.',
    ),
    steps: [
      l(
        'האורח לוחץ על הקישור בוואטסאפ, וההזמנה נפתחת בדפדפן.',
        'The guest taps the link in WhatsApp, and the invitation opens in the browser.',
        { shot: 'guest-invitation' },
      ),
      l(
        'נוגע במסך, המעטפה נפתחת והמוזיקה מתחילה. אפשר לדלג ולהשתיק.',
        'They touch the screen, the envelope opens and the music starts. It can be skipped and muted.',
      ),
      l(
        'בסקשן המקום לוחץ על Waze, Google Maps או "הוספה ליומן".',
        'In the place section they tap Waze, Google Maps or “Add to calendar”.',
      ),
      l(
        'בטופס אישור ההגעה בוחר אם מגיע וכמה, ושולח. השם והטלפון כבר ממולאים אם נכנס מהקישור האישי.',
        'In the RSVP form they choose whether they’re coming and how many, and send. Name and phone are already filled in from a personal link.',
        { shot: 'guest-rsvp' },
      ),
      l(
        'התחרט? פותח את אותו קישור ומעדכן. התשובה החדשה מחליפה את הקודמת.',
        'Changed their mind? They open the same link and update. The new answer replaces the old one.',
      ),
    ],
    tips: [
      l(
        'בודקים כמו אורח: בעורך לוחצים "תצוגה מקדימה", או פותחים את הקישור בטלפון שלכם אחרי הפרסום.',
        'Check it like a guest: in the editor click “Preview”, or open the link on your own phone after publishing.',
      ),
      l(
        'אישורי הגעה כלולים בחבילת Pro. בלעדיה ההזמנה נפתחת רגיל, רק בלי הטופס.',
        'RSVPs come with Pro. Without it the invitation opens as usual, just without the form.',
        { see: 'rsvp-and-notifications' },
      ),
    ],
    next: ['personal-links', 'rsvp-form', 'guest-gallery'],
    keywords: t(
      'אורח, אורחים, איך מאשרים, מה רואים, לפתוח הזמנה, אפליקציה, לשנות תשובה, לאשר הגעה, תצוגת אורח',
      'guest, guests, how to confirm, what do they see, open the invitation, app, change an answer, guest view',
    ),
    screens: ['share'],
    go: 'share',
  },

  // ─── arrange ────────────────────────────────────────────────────────────────────────────────
  {
    slug: 'auto-seating',
    section: 'arrange',
    title: t('סידור אוטומטי של השולחנות', 'Auto-seating'),
    what: t(
      'המערכת מושיבה את כל מי שאישר הגעה בלחיצה אחת, לפי הקבוצות והבקשות שלכם. אפשר לכתוב במילים מי עם מי.',
      'The system seats everyone who said yes in one click, by your groups and wishes. You can write who sits with whom in words.',
    ),
    why: t(
      'ערב שלם של פתקים על השולחן הופך לכמה דקות, ומשפחה אף פעם לא מתפצלת.',
      'A whole evening of paper notes becomes a few minutes, and a family is never split.',
    ),
    steps: [
      l(
        'פותחים "סידור שולחנות" ומוודאים שיש מספיק שולחנות במפה.',
        'Open “Seating plan” and make sure there are enough tables on the map.',
        { go: 'seating', see: 'seating' },
      ),
      l('לוחצים "סידור אוטומטי".', 'Click “Auto-seat”.', { shot: 'auto-seat' }),
      l(
        'כותבים בקשות במילים, למשל "סבתא ליד הבמה, החברים מהצבא ביחד", ולוחצים "להבין את הכללים".',
        'Write wishes in words, for example “grandma near the stage, the army friends together”, and have the rules understood.',
      ),
      l(
        'מסמנים אילו כללים להוסיף, ובוחרים אם כל קבוצה יושבת יחד.',
        'Tick which rules to add, and choose whether each group sits together.',
      ),
      l(
        'לוחצים "סידור". מתקבל סיכום של מה הסתדר ומה לא.',
        'Click “Seat everyone”. You get a summary of what worked out and what didn’t.',
      ),
      l(
        'שולחן מוצלח? "נעילת שולחן". אחר כך "סדר מחדש" משנה רק את השאר.',
        'Happy with a table? “Lock table”. Then “Rearrange” changes only the rest.',
      ),
    ],
    tips: [
      l(
        'לשינוי קטן כותבים ב"כתבו מה לשנות", למשל "להעביר את משפחת כהן לשולחן 4".',
        'For a small change just write it, for example “move the Cohen family to table 4”.',
      ),
      l(
        'עמודת "קבוצה" ברשימת המוזמנים היא מה שהסידור עובד לפיו. ממלאים אותה קודם.',
        'The “Group” column on the guest list is what the seating goes by. Fill it in first.',
        { go: 'guests', see: 'manage-guests' },
      ),
      l('"ביטול" מחזיר את הסידור הקודם במלואו.', '“Undo” brings the whole previous plan back.'),
    ],
    next: ['seating', 'send-table', 'event-day'],
    keywords: t(
      'סידור אוטומטי, הושבה אוטומטית, מי ליד מי, כללים, לא לשבת ליד, קבוצות, AI שולחנות, ציון, לסדר לבד',
      'auto-seat, automatic seating, who sits with whom, rules, keep apart, groups, AI tables, score',
    ),
    screens: ['seating'],
    plan: 'pro',
  },

  // ─── celebrate ──────────────────────────────────────────────────────────────────────────────
  {
    slug: 'guest-gallery',
    section: 'celebrate',
    title: t('איך אורחים מעלים תמונות', 'How guests upload photos'),
    what: t(
      'עמוד האירוע של האורחים: סטורי, פיד עם לייקים וכל התמונות. מעלים ישר מהטלפון, בלי אפליקציה ובלי הרשמה.',
      'The guests’ event page: stories, a feed with likes and every photo. They upload straight from their phone, with no app and no sign-up.',
    ),
    why: t(
      'ככל שקל יותר להעלות, תקבלו יותר תמונות. זה ההסבר שאפשר להעביר לאורחים.',
      'The easier it is to upload, the more photos you get. This is the explanation you can pass on to guests.',
    ),
    steps: [
      l(
        'האורח סורק את קוד ה-QR שעל השולחן, או לוחץ על הקישור ששלחתם.',
        'The guest scans the QR code on the table, or taps the link you sent.',
        { go: 'gallery', shot: 'guest-gallery' },
      ),
      l(
        'לוחץ "העלאת תמונה" או "סטורי" בתחתית המסך ובוחר תמונות וסרטונים.',
        'They tap “Upload a photo” or “Story” at the bottom and pick photos and videos.',
      ),
      l(
        'בפעם הראשונה כותב שם, או ממשיך בלי שם. מי שרוצה תיוג מוסיף את שם המשתמש שלו באינסטגרם.',
        'The first time they write a name, or go on without one. Anyone who wants a tag adds their Instagram username.',
      ),
      l(
        'התמונות מופיעות אצל כולם תוך שניות, או אחרי אישור שלכם אם בחרתם כך.',
        'The photos show for everyone within seconds, or after you approve them if you chose that.',
      ),
      l(
        'הקשה כפולה על תמונה היא לייק. אורח יכול גם למחוק תמונה שהוא העלה.',
        'A double tap on a photo is a like. Guests can also delete a photo they uploaded.',
      ),
    ],
    tips: [
      l(
        'אין קליטה באולם? ההעלאה ממשיכה לבד כשהקליטה חוזרת.',
        'No reception in the hall? The upload carries on by itself when it’s back.',
      ),
      l(
        'מדפיסים את הקוד על כל שולחן ומבקשים מהדי-ג׳יי להזכיר פעם אחת.',
        'Print the code for every table and ask the DJ to mention it once.',
      ),
      l(
        'תמונה עד 40MB, סרטון עד 200MB וחמש דקות.',
        'A photo up to 40MB, a video up to 200MB and five minutes.',
      ),
    ],
    next: ['live-gallery', 'hall-screen', 'album'],
    keywords: t(
      'אורחים, להעלות תמונות, סטורי, פיד, לייק, תיוג, אינסטגרם, QR, סריקה, איך מעלים, תמונות מהאירוע',
      'guests, upload photos, story, feed, like, tag, instagram, QR, scan, how to upload, event photos',
    ),
    screens: ['gallery'],
    plan: 'pro',
  },
  {
    slug: 'album',
    section: 'celebrate',
    title: t('האלבום שאחרי האירוע', 'The album after the event'),
    what: t(
      'בבוקר שאחרי, כל התמונות מהגלריה מסתדרות לבד לאלבום מעוצב עם שער, מכתב תודה ופרקים לפי רגעי האירוע.',
      'The morning after, all the gallery’s photos arrange themselves into a designed album with a cover, a thank-you letter and chapters by the event’s moments.',
    ),
    why: t(
      'זו דרך יפה לומר תודה: כל אורח מקבל קישור אחד עם כל הרגעים.',
      'It’s a lovely way to say thank you: each guest gets one link with all the moments.',
    ),
    steps: [
      l(
        'אין מה להקים: כשהגלריה החיה פועלת, האלבום נבנה לבד ומגיע אליכם מייל.',
        'Nothing to set up: when the live gallery is on, the album builds itself and you get an email.',
        { see: 'live-gallery' },
      ),
      l(
        'בגלריה, בכרטיס "האלבום שאחרי האירוע", לוחצים "צפייה באלבום".',
        'In the gallery, on the card “The album after the event”, click “View the album”.',
        { go: 'gallery', shot: 'album' },
      ),
      l(
        'לוחצים "עריכת האלבום" כדי לבחור תמונת שער, להסתיר תמונות ולכתוב מכתב תודה משלכם.',
        'Click “Edit the album” to choose the cover, hide photos and write your own thank-you letter.',
        { go: 'album' },
      ),
      l('לא רוצים לחכות לבוקר? "לפתוח עכשיו".', 'Don’t want to wait for the morning? “Open it now”.'),
      l(
        'לוחצים "שליחת תודה לאורחים", או "שיתוף בוואטסאפ" לקבוצה המשפחתית.',
        'Click “Thank your guests”, or “Share on WhatsApp” for the family group.',
      ),
    ],
    tips: [
      l(
        'הסתרה מהאלבום לא מוחקת: התמונה נשארת בגלריה.',
        'Hiding from the album doesn’t delete: the photo stays in the gallery.',
      ),
      l(
        'כדאי להוריד את כל התמונות למחשב אחרי האירוע, כגיבוי.',
        'Download all the photos to your computer after the event, as a backup.',
        { see: 'live-gallery' },
      ),
    ],
    next: ['moments-film', 'live-gallery', 'whatsapp-messages'],
    keywords: t(
      'אלבום, תודה לאורחים, אחרי האירוע, תמונות, לשתף תמונות, תמונת שער, מכתב תודה, להוריד תמונות',
      'album, thank guests, after the event, photos, share photos, cover, thank-you letter, download photos',
    ),
    screens: ['gallery'],
    go: 'album',
    plan: 'pro',
  },
  {
    slug: 'ai-photos',
    section: 'celebrate',
    title: t('צילומי AI עם בעלי השמחה', 'AI photos with the people of honor'),
    what: t(
      'האורחים מבקשים במילים תמונה עם בעלי השמחה, למשל "אנחנו עם הזוג על חוף טרופי", וה-AI יוצר אותה בעמוד הגלריה.',
      'Guests ask in words for a photo with the people of honor, such as “us with the couple on a tropical beach”, and AI creates it on the gallery page.',
    ),
    why: t(
      'אטרקציה שכולם מדברים עליה, בלי עמדת צילום ובלי ציוד.',
      'An attraction everyone talks about, with no photo booth and no equipment.',
    ),
    steps: [
      l(
        'בגלריה, בכרטיס "צילומי AI עם בעלי השמחה", לוחצים "הגדרה ותמונות".',
        'In the gallery, on the card “AI photos with the people of honor”, click “Setup and photos”.',
        { go: 'aiPhotos' },
      ),
      l(
        'מעלים תמונה ברורה של כל אחד מבעלי השמחה: לבד, מקדימה, באור טוב.',
        'Upload a clear photo of each person of honor: alone, facing the camera, in good light.',
      ),
      l(
        'מסמנים ב"אישור בעלי השמחה" שהם הסכימו לכך.',
        'Confirm under “The people of honor agreed” that they said yes to this.',
      ),
      l(
        'קובעים "תמונות לכל אורח" ו"תמונות לכל האירוע".',
        'Set “Photos per guest” and “Photos for the whole event”.',
      ),
      l(
        'מדליקים "פעיל לאורחים". הכרטיס מופיע בעמוד הגלריה שלהם.',
        'Turn on “On for guests”. The card appears on their gallery page.',
      ),
    ],
    tips: [
      l(
        'אתם רואים כל תמונה שנוצרה ויכולים למחוק אותה.',
        'You see every photo that’s made and can delete it.',
      ),
      l(
        'התמונות שהעליתם ושנוצרו נמחקות 30 יום אחרי האירוע. מה שאהבתם, מורידים.',
        'The photos you uploaded and the ones created are deleted 30 days after the event. Download the ones you love.',
      ),
      l(
        'היכולת נפתחת בהדרגה, ולכן ייתכן שעוד לא תראו את הכרטיס באירוע שלכם.',
        'This is being opened gradually, so you may not see the card in your event yet.',
      ),
    ],
    next: ['live-gallery', 'guest-gallery', 'album'],
    keywords: t(
      'AI, צילום, תמונות AI, עמדת צילום, בינה מלאכותית, תמונה עם הזוג, אטרקציה',
      'AI, photos, AI photo booth, artificial intelligence, photo with the couple, attraction',
    ),
    screens: ['gallery'],
    go: 'aiPhotos',
    plan: 'business',
  },

  {
    slug: 'find-my-photos',
    section: 'celebrate',
    title: t('"התמונות שאני בהן": כל אורח מוצא את עצמו', '“The photos I’m in”: each guest finds their own'),
    what: t(
      'אורח מצלם סלפי ומקבל אלבום אישי של התמונות בגלריה שהוא מופיע בהן. פועל רק אם אתם מפעילים.',
      'A guest takes a selfie and gets a personal album of the gallery photos they appear in. It works only if you turn it on.',
    ),
    why: t(
      'מתוך מאות תמונות, כל אורח מגיע לשלו בשנייה ולא שואל אתכם.',
      'Out of hundreds of photos, each guest gets to theirs in a second, without asking you.',
    ),
    steps: [
      l(
        'בגלריה, בכרטיס "התמונות שאני בהן", לוחצים "הפעלת החיפוש לפי פנים".',
        'In the gallery, on the card “The photos I’m in”, click “Turn face search on”.',
        { go: 'gallery' },
      ),
      l(
        'לוחצים "הכנת החיפוש". הדפדפן שלכם מכין את התמונות שכבר עלו.',
        'Click “Prepare face search”. Your browser prepares the photos already uploaded.',
      ),
      l(
        'האורח לוחץ בעמוד הגלריה "למצוא את התמונות שלי", מאשר ומצלם סלפי.',
        'On the gallery page the guest taps “Find the photos I’m in”, agrees and takes a selfie.',
      ),
      l('נפתח האלבום שלו, ואפשר להוריד אותו.', 'Their album opens, and they can download it.'),
    ],
    tips: [
      l(
        'הסלפי לא יוצא מהטלפון, וכל קודי הפנים נמחקים 30 יום אחרי האירוע.',
        'The selfie never leaves the phone, and all face codes are deleted 30 days after the event.',
      ),
      l(
        'לא נמצאו תמונות? סלפי מול המצלמה, באור טוב ובלי משקפי שמש.',
        'Nothing found? Take the selfie facing the camera, in good light and without sunglasses.',
      ),
      l(
        'היכולת נפתחת בהדרגה, ולכן ייתכן שעוד לא תראו את הכרטיס.',
        'This is being opened gradually, so you may not see the card yet.',
      ),
    ],
    next: ['guest-gallery', 'live-gallery', 'album'],
    keywords: t(
      'חיפוש פנים, זיהוי פנים, סלפי, למצוא את עצמי, התמונות שלי, תמונות שאני מופיע בהן',
      'face search, face recognition, selfie, find myself, my photos, photos of me',
    ),
    screens: ['gallery'],
    plan: 'business',
  },

  // ─── account ────────────────────────────────────────────────────────────────────────────────
  {
    slug: 'cancel-plan',
    section: 'account',
    title: t('ביטול מנוי, החזר ושמירת הזיכרונות', 'Cancelling, refunds and keeping the memories'),
    what: t(
      'מבטלים לבד, בלי לדבר עם אף אחד. אין חיובים נוספים, והחבילה נשארת פעילה עד סוף התקופה ששילמתם עליה.',
      'You cancel by yourself, without talking to anyone. There are no more charges, and the plan stays active until the end of the period you paid for.',
    ),
    why: t(
      'האירוע נגמר ואין טעם להמשיך לשלם. ההזמנה והרשימה נשארות שלכם.',
      'The event is over and there’s no point paying on. The invitation and the list stay yours.',
    ),
    steps: [
      l('פותחים "חבילה וחיובים".', 'Open “Plan & billing”.', { go: 'billing' }),
      l('לוחצים "ביטול המנוי" ומאשרים.', 'Click “Cancel subscription” and confirm.'),
      l(
        'היה אירוע עם תמונות בגלריה? תופיע הצעה להשאיר אותן פתוחות לאורחים בתשלום חודשי קטן. לא חייבים.',
        'Had an event with photos in the gallery? You’ll be offered to keep them open to guests for a small monthly fee. It’s optional.',
      ),
      l(
        'רואים את התאריך שבו החבילה מסתיימת. אחריו עוברים לחינם.',
        'You’ll see the date the plan ends. After it you move to Free.',
      ),
      l(
        'מגיע לכם החזר? פותחים פנייה עם התאריך והסכום, והצוות בודק.',
        'Think you’re due a refund? Open a ticket with the date and amount, and the team looks into it.',
        { go: 'newTicket' },
      ),
    ],
    tips: [
      l(
        'לפני שהחבילה מסתיימת מורידים את התמונות מהגלריה ומייצאים את הרשימה לאקסל.',
        'Before the plan ends, download the gallery’s photos and export the list to Excel.',
        { see: 'live-gallery' },
      ),
      l(
        'אפשר לבטל רכישה תוך 14 יום לפי החוק. התנאים המלאים בתנאי השימוש.',
        'A purchase can be cancelled within 14 days by law. The full terms are in the terms of use.',
      ),
      l(
        'חיוב לא עבר? "תשלום מחדש" משלם שוב, גם בכרטיס אחר.',
        'A charge failed? “Pay again” pays once more, with another card if you like.',
      ),
    ],
    next: ['plans-billing', 'contact-team', 'album'],
    keywords: t(
      'ביטול, לבטל מנוי, החזר כספי, זיכוי, להפסיק לשלם, סיום מנוי, חיוב נכשל, שגיאה בתשלום, התשלום לא עבר, כרטיס אשראי, שמירת הזיכרונות, חשבונית',
      'cancel, cancel subscription, refund, stop paying, end subscription, failed charge, payment error, credit card, keep the memories, invoice',
    ),
    go: 'billing',
  },
  {
    slug: 'venue-gift',
    section: 'account',
    title: t('קיבלתם מתנה מהאולם?', 'Got a gift from your venue?'),
    what: t(
      'אולמות שעובדים עם Badook Events יכולים לתת לכם קישור מתנה שפותח באירוע אחד אישורי הגעה, סידור שולחנות, תכנון, כל העיצובים ועד 300 מוזמנים.',
      'Venues working with Badook Events can give you a gift link that opens, for one event, RSVPs, seating, planning, every design and up to 300 guests.',
    ),
    why: t(
      'אם סגרתם עם אולם, שווה לשאול אותו לפני שמשדרגים.',
      'If you’ve booked a venue, it’s worth asking them before you upgrade.',
    ),
    steps: [
      l('פותחים את הקישור האישי שקיבלתם מהאולם.', 'Open the personal link your venue gave you.'),
      l('נכנסים לחשבון, או נרשמים אם עוד אין לכם.', 'Sign in, or sign up if you don’t have an account yet.', {
        see: 'sign-up',
      }),
      l(
        'בוחרים לאיזה אירוע המתנה, או יוצרים אירוע חדש.',
        'Choose which event the gift is for, or create a new one.',
      ),
      l(
        'הכלים נפתחים מיד באירוע הזה, ונשארים עד 30 יום אחריו.',
        'The tools open in that event right away, and stay until 30 days after it.',
        { go: 'home' },
      ),
    ],
    tips: [
      l(
        'את הקישור נותן רק האולם. צוות Badook לא שולח אותו.',
        'Only the venue gives the link. The Badook team doesn’t send it.',
      ),
      l(
        'כלי AI, האלבום והודעות וואטסאפ מהמספר הרשמי לא כלולים במתנה.',
        'AI tools, the album and WhatsApp messages from the official number aren’t part of the gift.',
      ),
    ],
    next: ['plans-billing', 'rsvp-and-notifications', 'seating'],
    keywords: t(
      'מתנה, אולם, קישור מתנה, הטבה, Badook Events, קופון, הנחה, קוד',
      'gift, venue, gift link, benefit, Badook Events, coupon, discount, code',
    ),
    go: 'events',
  },
  {
    slug: 'your-account',
    section: 'account',
    title: t('החשבון: פרטים, סיסמה ומחיקה', 'Your account: details, password and deletion'),
    what: t(
      'השם והטלפון שלכם, שינוי סיסמה, ומחיקה מלאה של החשבון אם תרצו.',
      'Your name and phone, changing your password, and deleting the account completely if you wish.',
    ),
    why: t(
      'הטלפון חשוב: אליו נשלחת הודעה אם שליחה מתוזמנת לא יצאה.',
      'The phone matters: that’s where we message you if a scheduled send didn’t go out.',
    ),
    steps: [
      l('פותחים את תפריט החשבון ולוחצים "החשבון שלי".', 'Open the account menu and click “My account”.', {
        go: 'account',
        shot: 'account',
      }),
      l('מעדכנים שם וטלפון ולוחצים "שמירה".', 'Update your name and phone and click “Save”.'),
      l('לשינוי סיסמה לוחצים "שינוי סיסמה".', 'To change the password click “Change password”.'),
      l('לניהול תשלומים עוברים ל"חבילה וחיובים".', 'For payments go to “Plan & billing”.', {
        go: 'billing',
        see: 'plans-billing',
      }),
    ],
    tips: [
      l(
        '"מחיקת החשבון" מוחקת לצמיתות את כל ההזמנות, המוזמנים, התשובות והקבצים, והקישורים ששלחתם מפסיקים לעבוד. אי אפשר לשחזר.',
        '“Delete account” permanently erases every invitation, guest, reply and file, and the links you sent stop working. It can’t be undone.',
      ),
      l(
        'רק אירוע אחד מיותר? מעבירים אותו לארכיון במקום.',
        'Just one event you don’t need? Archive it instead.',
        { see: 'event-settings' },
      ),
      l(
        'נכנסים עם Google? אין סיסמה לשנות, והיא מנוהלת בחשבון Google.',
        'Sign in with Google? There’s no password to change here, it’s managed in your Google account.',
      ),
    ],
    next: ['display-accessibility', 'insights-privacy', 'cancel-plan'],
    keywords: t(
      'חשבון, פרופיל, שינוי סיסמה, טלפון, שם, מייל, מחיקת חשבון, למחוק אותי, פרטים אישיים',
      'account, profile, change password, phone, name, email, delete account, personal details',
    ),
    go: 'account',
  },
  {
    slug: 'display-accessibility',
    section: 'account',
    title: t('שפה, מצב כהה ונגישות', 'Language, dark mode and accessibility'),
    what: t(
      'מתאימים את המערכת אליכם: עברית או אנגלית, תצוגה בהירה או כהה, טקסט גדול, ניגודיות גבוהה ועצירת אנימציות.',
      'Make the system fit you: Hebrew or English, light or dark, larger text, high contrast and no animations.',
    ),
    why: t(
      'כשנוח לקרוא, עובדים מהר יותר. הבחירה נשמרת בדפדפן.',
      'When it’s comfortable to read, you work faster. Your choice is kept in the browser.',
    ),
    steps: [
      l(
        'שפה: במחשב לוחצים עב או EN בתחתית הסרגל. בטלפון זה בתפריט החשבון.',
        'Language: on a computer click עב or EN at the bottom of the sidebar. On a phone it’s in the account menu.',
      ),
      l(
        'מצב כהה: ב"מראה" בוחרים "כהה", "בהיר" או "לפי המכשיר".',
        'Dark mode: under “Appearance” choose “Dark”, “Light” or “Match device”.',
      ),
      l(
        'נגישות: לוחצים על הכפתור העגול עם סמל הנגישות בצד המסך, ומגדילים טקסט או ניגודיות.',
        'Accessibility: click the round button with the accessibility symbol at the side of the screen, and turn up the text or contrast.',
      ),
      l(
        'גם לאורחים יש תפריט נגישות וכפתור שעוצר את האנימציות בהזמנה.',
        'Guests too have an accessibility menu, and a button that stops the invitation’s animations.',
      ),
    ],
    tips: [
      l(
        'שפת הממשק היא רק שלכם. היא לא משנה את השפה של ההזמנה.',
        'The interface language is only yours. It doesn’t change the invitation’s language.',
        { see: 'languages' },
      ),
      l('ההזמנה נשארת בעיצוב שלה גם במצב כהה.', 'The invitation keeps its own design in dark mode too.'),
    ],
    next: ['your-account', 'languages', 'read-aloud'],
    keywords: t(
      'שפה, אנגלית, עברית, מצב כהה, מצב לילה, נגישות, טקסט גדול, ניגודיות, אנימציות, עיוורון, קורא מסך',
      'language, English, Hebrew, dark mode, night mode, accessibility, large text, contrast, animations, screen reader',
    ),
    go: 'account',
  },
  {
    slug: 'contact-team',
    section: 'account',
    title: t('פונים לצוות ועוקבים אחרי התשובה', 'Write to the team and follow the answer'),
    what: t(
      'פנייה לאדם אמיתי: תקלה, חיוב, בקשת פרטיות או כל דבר שהמדריך והעוזר לא פתרו.',
      'A message to a real person: a fault, a charge, a privacy request or anything the guide and the assistant didn’t solve.',
    ),
    why: t(
      'כל ההתכתבות נשמרת במקום אחד, והתשובה מגיעה גם במייל.',
      'The whole conversation stays in one place, and the answer comes by email too.',
    ),
    steps: [
      l('פותחים "פנייה חדשה".', 'Open “New ticket”.', { go: 'newTicket', shot: 'ticket' }),
      l(
        'כותבים נושא במשפט אחד ובוחרים "סוג הפנייה".',
        'Write the subject in one sentence and choose the “Type”.',
      ),
      l(
        'ב"על איזו הזמנה?" בוחרים את האירוע. זה חוסך שאלה חוזרת.',
        'Under “Which invitation is it about?” choose the event. It saves a question back.',
      ),
      l(
        'כותבים מה ניסיתם לעשות, מה קרה ומה מופיע על המסך, ולוחצים "שליחת הפנייה".',
        'Write what you tried, what happened and what the screen shows, and click “Send the ticket”.',
      ),
      l(
        'התשובה מופיעה ב"תמיכה" ובמייל. אפשר להשיב שם, גם אחרי שהפנייה נסגרה.',
        'The answer shows in “Support” and by email. You can reply there, even after the ticket is closed.',
        { go: 'support' },
      ),
    ],
    tips: [
      l(
        'כבר הסברתם לעוזר? "לדבר עם נציג" בתחתית הצ׳אט מצרף את כל השיחה.',
        'Already explained it to the assistant? “Talk to a person” under the chat attaches the whole conversation.',
      ),
      l(
        'לא כותבים סיסמאות או פרטי אשראי, גם לא לצוות.',
        'Never write passwords or card details, not even to the team.',
      ),
      l('אין לכם חשבון? כותבים לנו בעמוד יצירת הקשר.', 'No account? Write to us on the contact page.', {
        go: 'contact',
      }),
    ],
    next: ['get-help', 'fix-sending', 'fix-invitation'],
    keywords: t(
      'תמיכה, נציג, לדבר עם אדם, פנייה, תקלה, באג, יצירת קשר, טלפון של התמיכה, שירות לקוחות, תלונה',
      'support, agent, talk to a person, ticket, fault, bug, contact, support phone, customer service, complaint',
    ),
    go: 'newTicket',
  },

  // ─── fix ────────────────────────────────────────────────────────────────────────────────────
  {
    slug: 'fix-sign-in',
    section: 'fix',
    title: t('לא מצליחים להיכנס', 'Can’t sign in'),
    what: t(
      'המייל לא הגיע, הקישור לא עובד או שהסיסמה לא נכונה. כמעט תמיד זה נפתר בדקה.',
      'The email didn’t arrive, the link doesn’t work or the password is wrong. It’s almost always solved in a minute.',
    ),
    why: t(
      'ההזמנה והמוזמנים שלכם שמורים. צריך רק להיכנס לחשבון הנכון.',
      'Your invitation and guests are safe. You just need to get into the right account.',
    ),
    steps: [
      l(
        'נרשמתם עם Google? לוחצים "המשך עם Google" ולא ממלאים סיסמה.',
        'Signed up with Google? Click “Continue with Google” and don’t type a password.',
        { go: 'login' },
      ),
      l(
        'לא זוכרים סיסמה? "שכחתם סיסמה?" שולח קישור לבחירת סיסמה חדשה.',
        'Don’t remember the password? “Forgot your password?” sends a link to choose a new one.',
        { go: 'forgot' },
      ),
      l(
        'המייל לא הגיע: מחכים שתי דקות, בודקים בספאם ומוודאים שהכתובת נכונה.',
        'No email? Wait two minutes, check spam and make sure the address is right.',
      ),
      l(
        'הקישור לא תקף? כל קישור עובד פעם אחת ולזמן קצר. מבקשים חדש ולוחצים על המייל האחרון שהגיע.',
        'The link isn’t valid? Each link works once and for a short time. Ask for a new one and use the latest email.',
      ),
      l(
        'את קישור האיפוס פותחים באותו דפדפן שבו ביקשתם אותו.',
        'Open the reset link in the same browser you asked for it in.',
      ),
    ],
    tips: [
      l(
        'נכנסתם ואין שם את ההזמנה? כנראה נרשמתם עם מייל אחר. יוצאים ומנסים את השני.',
        'You’re in, but the invitation isn’t there? You probably signed up with another email. Sign out and try the other one.',
      ),
      l(
        '"יותר מדי ניסיונות"? מחכים כמה דקות ומנסים שוב.',
        '“Too many attempts”? Wait a few minutes and try again.',
      ),
    ],
    next: ['sign-up', 'your-account', 'contact-team'],
    keywords: t(
      'לא מצליח להתחבר, לא נכנס, שכחתי סיסמה, סיסמה שגויה, לא קיבלתי מייל, הקישור לא עובד, איפוס סיסמה, ההזמנה נעלמה, נעול',
      'can’t log in, forgot password, wrong password, no email, link doesn’t work, reset password, my invitation is gone, locked out',
    ),
    go: 'login',
  },
  {
    slug: 'fix-invitation',
    section: 'fix',
    title: t('משהו בהזמנה לא עובד', 'Something in the invitation doesn’t work'),
    what: t(
      'האורחים לא רואים שינוי, המוזיקה לא מתחילה, הסרטון לא זז או התמונה בוואטסאפ ישנה. כאן הפתרון לכל אחד.',
      'Guests don’t see a change, the music doesn’t start, the video doesn’t move or the WhatsApp picture is old. Here’s the fix for each.',
    ),
    why: t(
      'רוב התקלות הן הגדרה אחת קטנה או התנהגות רגילה של הטלפון.',
      'Most of these are one small setting, or just how phones behave.',
    ),
    steps: [
      l(
        'שיניתם והאורחים לא רואים? לוחצים "פרסום השינויים". עד אז השינוי נשאר בטיוטה.',
        'Changed something and guests don’t see it? Click “Publish changes”. Until then it stays in the draft.',
        { go: 'design', see: 'publish-and-share' },
      ),
      l(
        'המוזיקה לא מתחילה? היא מתחילה רק אחרי נגיעה במסך. בודקים גם שהטלפון לא על שקט.',
        'The music doesn’t start? It starts only after the screen is touched. Also check the phone isn’t on silent.',
        { see: 'opening-music' },
      ),
      l(
        'הסרטון לא מתנגן? חיסכון בסוללה עוצר סרטונים. ביוטיוב מוודאים שהסרטון ציבורי ומאפשר הטמעה.',
        'The video doesn’t play? Battery saver stops videos. On YouTube make sure the video is public and allows embedding.',
        { see: 'photos-video' },
      ),
      l(
        'תמונה ישנה בוואטסאפ? וואטסאפ זוכר את הקישור. שולחים אותו מחדש בצ׳אט אחר ובודקים.',
        'An old picture on WhatsApp? It remembers the link. Send it again in another chat and check.',
      ),
      l(
        'אי אפשר לפרסם? לוחצים על השורה האדומה בחלון הפרסום, והיא לוקחת ישר למה שחסר.',
        'Can’t publish? Click the red row in the publish window, and it takes you straight to what’s missing.',
      ),
      l(
        '"הקישור לא עובד" אצל אורח? בודקים שההזמנה פורסמה, שלא בארכיון ושלא שיניתם את הכתובת.',
        'The link doesn’t work for a guest? Check that it’s published, not archived, and that you haven’t changed the address.',
        { go: 'share' },
      ),
    ],
    tips: [
      l(
        'בודקים בגלישה בסתר: כך רואים בדיוק מה שאורח חדש רואה.',
        'Check in a private window: that’s exactly what a new guest sees.',
      ),
    ],
    next: ['publish-and-share', 'guest-view', 'contact-team'],
    keywords: t(
      'לא עובד, תקלה, בעיה, לא רואים שינוי, אין מוזיקה, סרטון לא עובד, תמונה ישנה, וואטסאפ תמונה, לא מצליח לפרסם, קישור שבור, הקישור לא נפתח, שגיאה 404',
      'not working, problem, change not showing, no music, video not playing, old picture, WhatsApp preview, can’t publish, broken link, link won’t open, error 404',
    ),
    screens: ['design'],
  },
  {
    slug: 'fix-sending',
    section: 'fix',
    title: t('הודעה לא הגיעה או רשימה לא נקלטה', 'A message didn’t arrive or a list wasn’t read'),
    what: t(
      'מה עושים כשהודעת וואטסאפ נכשלה, כשאורח אומר שלא קיבל, או כשקובץ האקסל לא נקלט כמו שצריך.',
      'What to do when a WhatsApp message failed, a guest says they got nothing, or your Excel file wasn’t read properly.',
    ),
    why: t(
      'הודעה שלא נמסרה לא עולה לכם: הקרדיט חוזר, ואפשר לשלוח בדרך אחרת.',
      'An undelivered message costs you nothing: the credit comes back, and you can send it another way.',
    ),
    steps: [
      l(
        'ב"מוזמנים ושליחה" לוחצים על הסינון "נכשל". ליד כל מוזמן כתובה הסיבה.',
        'In “Guests & sending” click the “Failed” filter. Each guest shows the reason.',
        { go: 'guests' },
      ),
      l(
        'המספר שגוי? מתקנים בתפריט ⋯ ← "עריכה", ושולחים שוב.',
        'Wrong number? Fix it in the ⋯ menu → “Edit”, and send again.',
      ),
      l(
        'המספר לא בוואטסאפ או קווי? "העתקת הקישור האישי" ושולחים ב-SMS או במייל.',
        'Not on WhatsApp, or a landline? “Copy the personal link” and send it by SMS or email.',
        { see: 'personal-links' },
      ),
      l(
        'כתוב שממתין לניסיון חוזר? לא עושים כלום. ההודעה נשלחת שוב לבד.',
        'Waiting for another try? Do nothing. The message is sent again by itself.',
      ),
      l(
        'האקסל לא נקלט? מוודאים שיש כותרות "שם" ו"טלפון", או מתחילים מ"קובץ לדוגמה".',
        'Excel not read? Make sure there are “Name” and “Phone” headings, or start from the “Sample file”.',
        { see: 'import-guests' },
      ),
    ],
    tips: [
      l(
        'אורח שביקש "הסר" לא יקבל יותר הודעות מהמספר הרשמי. שולחים לו מהוואטסאפ שלכם.',
        'A guest who asked to be removed gets no more messages from the official number. Send from your own WhatsApp.',
      ),
      l(
        'קובץ xls ישן: פותחים באקסל ושומרים בשם כ-xlsx.',
        'An old xls file: open it in Excel and save it as xlsx.',
      ),
      l(
        'שליחה מתוזמנת לא יצאה? בדרך כלל חסרו קרדיטים. הסיבה מופיעה ליד השליחה.',
        'A scheduled send didn’t go out? Usually credits ran out. The reason is next to it.',
        { go: 'messages', see: 'whatsapp-messages' },
      ),
    ],
    next: ['whatsapp-sending', 'import-guests', 'contact-team'],
    keywords: t(
      'הודעה לא הגיעה, נכשל, נכשלה, לא קיבל, לא נשלח, קרדיט חזר, אקסל לא עובד, ייבוא נכשל, קובץ לא נקלט, מספר שגוי, קווי, הסר',
      'message not delivered, failed, didn’t get it, not sent, credit returned, Excel not working, import failed, wrong number, landline, opt out',
    ),
    screens: ['guests'],
  },
];
