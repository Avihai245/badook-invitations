import type { GuideArticle, GuideStep, L2 } from '../types';

const l = (he: string, en: string, more: Omit<GuideStep, 'he' | 'en'> = {}): GuideStep => ({
  he,
  en,
  ...more,
});
const t = (he: string, en: string): L2 => ({ he, en });

/**
 * The guide's articles on building the invitation itself: the editor, its sections and everything that
 * can be changed in them. Button names are the app's own labels (src/lib/i18n), in quotes: a unit test
 * looks each one up.
 */
export const DESIGN_ARTICLES: GuideArticle[] = [
  {
    slug: 'quick-create-ai',
    section: 'design',
    title: t('יצירה מהירה עם AI', 'Quick create with AI'),
    what: t(
      'במקום למלא טפסים עונים על כמה שאלות קצרות, או כותבים הכול בהודעה אחת, וההזמנה נבנית על העיצוב שבחרתם.',
      'Instead of filling in forms you answer a few short questions, or write everything in one message, and the invitation is built on the design you chose.',
    ),
    why: t(
      'השמות, התאריך, המקום והטקסטים נכנסים לבד למקום שלהם. נשאר רק לעבור על ההזמנה ולפרסם.',
      'The names, the date, the place and the texts go to their own spots. All that’s left is to read it over and publish.',
    ),
    steps: [
      l(
        'פותחים את גלריית העיצובים ולוחצים על עיצוב שאהבתם.',
        'Open the design gallery and click a design you like.',
        { go: 'designs' },
      ),
      l(
        'בתחתית התצוגה המקדימה לוחצים "יצירה מהירה עם AI".',
        'At the bottom of the preview, click “Quick create with AI”.',
      ),
      l(
        'עונים על השאלות: איזה אירוע, שמות, תאריך, שעה ומקום. אפשר גם לכתוב הכול יחד, למשל "חתונה של דנה ויואב, 17.6, 19:30, גני הדר".',
        'Answer the questions: the kind of event, names, date, time and place. Or write it all at once, for example “Dana and Yoav’s wedding, June 17, 19:30, Hadar Gardens”.',
      ),
      l(
        'לא בטוחים מה לכתוב על עצמכם? "כתבו לי משפט" מציע טקסט, ו"דילוג" עובר הלאה.',
        'Not sure what to write about yourselves? “Write one for me” suggests a line, and “Skip” moves on.',
      ),
      l(
        'עוברים על "סיכום הפרטים". "שינוי" מתקן פרט אחד בלי להתחיל מחדש.',
        'Go over the “Summary”. “Change” fixes one detail without starting over.',
      ),
      l(
        'לוחצים "יצירת ההזמנה", והעורך נפתח עם הכול במקום. בטלפון רואים קודם את ההזמנה עצמה: לוחצים על טקסט בה כדי לשנות אותו.',
        'Click “Create the invitation”, and the editor opens with everything in place. On a phone you see the invitation itself first: tap a text on it to change it.',
      ),
    ],
    tips: [
      l(
        'מעדיפים לבד? באותו חלון יש מעבר למילוי ידני, והפרטים שכתבתם נשמרים.',
        'Rather do it yourself? The same window lets you switch to filling in by hand.',
        { see: 'create-invitation' },
      ),
      l(
        'כל מה שנבנה אפשר לשנות אחר כך בעורך, כמו בכל הזמנה.',
        'Everything it builds can be changed later in the editor, like any invitation.',
        { see: 'editor-basics' },
      ),
    ],
    next: ['editor-basics', 'edit-in-words', 'publish-and-share'],
    keywords: t(
      'AI, בינה מלאכותית, יצירה מהירה, הזמנה אוטומטית, לבנות לי הזמנה, צ׳אט, שאלות, מהר',
      'AI, artificial intelligence, quick create, automatic invitation, build it for me, chat, questions, fast',
    ),
    screens: ['design'],
    go: 'designs',
    plan: 'pro',
  },
  {
    slug: 'editor-basics',
    section: 'design',
    title: t('מכירים את העורך', 'Get to know the editor'),
    what: t(
      'העורך הוא המקום שבו בונים את ההזמנה: בצד אחד הסקשנים והטפסים, ובצד השני תצוגה חיה שמתעדכנת עם כל אות.',
      'The editor is where you build the invitation: the sections and their forms on one side, and a live preview that updates with every letter on the other.',
    ),
    why: t(
      'שלוש דקות של היכרות חוסכות את כל החיפושים: תדעו איפה משנים טקסט, איפה עיצוב ואיפה את פרטי האירוע.',
      'Three minutes here save all the searching: you’ll know where to change a text, the design and the event’s details.',
    ),
    steps: [
      l('נכנסים ל"עיצוב ההזמנה" באירוע שלכם.', 'Open “Invitation design” in your event.', {
        go: 'design',
        shot: 'editor',
      }),
      l(
        'בלשונית "סקשנים" נמצאים החלקים של ההזמנה, מלמעלה למטה. לחיצה על חלק פותחת את הטופס שלו.',
        'The “Sections” tab lists the invitation’s parts from top to bottom. Click one to open its form.',
        { see: 'sections' },
      ),
      l(
        'בלשונית "עיצוב" משנים צבעים, גופנים, פתיחה ומוזיקה. בלשונית "הגדרות" נמצאים השמות, התאריך, השפות והקישור.',
        'The “Design” tab changes colors, fonts, the opening and the music. The “Settings” tab has the names, the date, the languages and the link.',
      ),
      l(
        'הדרך הקצרה: לוחצים על טקסט בתצוגה המקדימה, והעורך קופץ ישר לשדה שלו.',
        'The shortcut: click any text in the preview, and the editor jumps straight to its field.',
      ),
      l(
        'בטלפון, הסרגל למטה עובר בין "עריכה", "תצוגה", "עיצוב" ו"פרסום".',
        'On a phone, the bar at the bottom switches between “Edit”, “Preview”, “Design” and “Publish”.',
      ),
      l(
        'סיימתם? "פרסום" למעלה. עד אז אף אורח לא רואה כלום.',
        'Done? “Publish”, at the top. Until then no guest sees anything.',
        { see: 'publish-and-share' },
      ),
    ],
    tips: [
      l(
        'אין כפתור שמירה כי לא צריך: כל שינוי נשמר לבד, וכתוב "כל השינויים נשמרו".',
        'There’s no save button because you don’t need one: every change saves itself, and you’ll see “All changes saved”.',
      ),
      l(
        'טעיתם? החץ "ביטול" למעלה (או Ctrl+Z) מחזיר צעד אחורה, כמה פעמים שצריך.',
        'Made a mistake? The “Undo” arrow at the top (or Ctrl+Z) goes back a step, as many times as you need.',
      ),
      l(
        'ליד כל אזור יש "?" שמסביר מה כל כפתור בו עושה.',
        'Every area has a “?” that explains what each of its buttons does.',
      ),
    ],
    next: ['sections', 'colors-fonts', 'event-details'],
    keywords: t(
      'עורך, עריכה, לשנות טקסט, לערוך הזמנה, שמירה, איפה שומרים, תצוגה מקדימה, ביטול פעולה, טעות, טלפון, סקשנים',
      'editor, edit, change text, edit the invitation, save, where do I save, preview, undo, mistake, phone, sections',
    ),
    screens: ['design'],
    shot: 'editor',
  },
  {
    slug: 'event-details',
    section: 'design',
    title: t('שמות, תאריך, מקום וניווט', 'Names, date, place and directions'),
    what: t(
      'הפרטים שהכול נבנה מהם: השמות, התאריך העברי והלועזי, השעה, המקום עם מפה וכפתורי Waze ו-Google Maps, וסדר האירוע.',
      'The details everything is built from: the names, the date (Hebrew date too), the time, the place with a map, Waze and Google Maps buttons, and the schedule.',
    ),
    why: t(
      'כותבים פעם אחת וזה מתעדכן בכל מקום: במסך הראשי, בספירה לאחור, בתזכורת ביומן ובקישור בוואטסאפ.',
      'Write it once and it updates everywhere: the main screen, the countdown, the calendar reminder and the WhatsApp link.',
    ),
    steps: [
      l(
        'בעורך, בלשונית "הגדרות", פותחים "פרטי האירוע" ומעדכנים שמות, תאריך ושעות.',
        'In the editor’s “Settings” tab, open “Event details” and set the names, date and times.',
        { go: 'design', shot: 'event-details' },
      ),
      l(
        'ב"תאריך עברי" בוחרים לפי היום, ערב ("אור ל…") או בלי תאריך עברי.',
        'Under “Hebrew date” choose by the day, the evening (“eve of…”) or no Hebrew date.',
      ),
      l(
        'בלשונית "סקשנים" פותחים "מקום האירוע" וכותבים שם מקום וכתובת מלאה עם עיר. המפה וכפתורי הניווט נוצרים לבד.',
        'In the “Sections” tab open “Venue” and write the place’s name and its full address with the city. The map and the directions buttons appear by themselves.',
        { shot: 'venue' },
      ),
      l(
        'הטקס והמסיבה במקומות שונים? מוסיפים עוד מקום, עד ארבעה, לכל אחד שעה וכתובת משלו.',
        'The ceremony and the party in different places? Add another place, up to four, each with its own time and address.',
      ),
      l(
        'ב"סדר האירוע" מוסיפים שעה ותיאור לכל שלב: קבלת פנים, חופה, ריקודים. שלושה עד חמישה שלבים מספיקים.',
        'In “Schedule” add a time and a description for each part: reception, ceremony, dancing. Three to five are enough.',
      ),
    ],
    tips: [
      l(
        'האירוע נגמר אחרי חצות? כותבים שעת סיום מוקדמת משעת ההתחלה, והמערכת מבינה שזה היום שאחרי.',
        'Does it end after midnight? Write an end time earlier than the start, and it’s understood as the next day.',
      ),
      l(
        'ה-Waze מוביל למקום הלא נכון? כותבים ב"חיפוש במפות" את השם כמו שהוא מופיע ב-Google Maps.',
        'Waze leads to the wrong place? In “Maps search”, write the name as it appears on Google Maps.',
      ),
      l(
        'ההזמנה כבר באוויר? אחרי שינוי לוחצים שוב "פרסום" כדי שהאורחים יראו אותו.',
        'Already live? After a change click “Publish” again so guests see it.',
        { see: 'publish-and-share' },
      ),
    ],
    next: ['sections', 'publish-and-share', 'rsvp-form'],
    keywords: t(
      'תאריך, שעה, שינוי תאריך, תאריך עברי, מקום, כתובת, אולם, מפה, Waze, וויז, ניווט, Google Maps, יומן, סדר האירוע, לו״ז, חופה, שמות, הורים',
      'date, time, change date, Hebrew date, place, address, venue, map, Waze, directions, Google Maps, calendar, schedule, names, parents',
    ),
    screens: ['design'],
  },
  {
    slug: 'sections',
    section: 'design',
    title: t('סקשנים: מוסיפים, מסתירים ומסדרים', 'Sections: add, hide and reorder'),
    what: t(
      'ההזמנה בנויה מחלקים: סיפור, מקום, סדר האירוע, תפריט, קוד לבוש, הסעות, לינה, שאלות נפוצות, גלריה ועוד. אתם מחליטים מה יהיה ובאיזה סדר.',
      'The invitation is made of parts: your story, the place, the schedule, the menu, dress code, transportation, accommodation, FAQ, gallery and more. You decide what’s in and in which order.',
    ),
    why: t(
      'הזמנה שעונה מראש על "איפה חונים" ו"מה לובשים" חוסכת לכם עשרות הודעות מאורחים.',
      'An invitation that already answers “where do we park” and “what do we wear” saves you dozens of messages.',
    ),
    steps: [
      l(
        'בעורך, בתחתית הלשונית "סקשנים", לוחצים "הוספת סקשן" ובוחרים מהרשימה.',
        'In the editor, at the bottom of the “Sections” tab, click “Add section” and pick from the list.',
        { go: 'design', shot: 'add-section' },
      ),
      l(
        'ממלאים את הטופס שנפתח. התוצאה מופיעה מיד בתצוגה המקדימה.',
        'Fill in the form that opens. The result shows in the preview right away.',
      ),
      l('לשינוי הסדר גוררים את הסקשן למעלה או למטה.', 'To change the order, drag the section up or down.'),
      l(
        'לא בטוחים שצריך? מכבים את המתג של הסקשן. הוא נעלם מההזמנה, אבל מה שכתבתם נשמר.',
        'Not sure you need it? Turn off the section’s switch. It leaves the invitation, but what you wrote is kept.',
      ),
      l(
        'למחיקה או לשכפול פותחים את התפריט ⋯ שמעל הטופס.',
        'To delete or duplicate, open the ⋯ menu above the form.',
      ),
    ],
    tips: [
      l(
        'נקודה צהובה ליד סקשן אומרת שיש בו משהו לבדוק, כמו שדה ריק. אדומה אומרת שצריך לתקן לפני הפרסום.',
        'A yellow dot by a section means something to check, like an empty field. A red one must be fixed before publishing.',
      ),
      l(
        '"שאלות נפוצות" הוא הסקשן שהכי חוסך טלפונים: חניה, ילדים, שעת החופה.',
        'The “FAQ” section saves the most phone calls: parking, children, when the ceremony starts.',
      ),
      l('מחקתם בטעות? "ביטול" למעלה מחזיר.', 'Deleted by mistake? “Undo” at the top brings it back.'),
    ],
    next: ['photos-video', 'gifts-section', 'event-details'],
    keywords: t(
      'סקשן, חלק בהזמנה, להוסיף, להסתיר, למחוק, לסדר, סדר, תפריט, קוד לבוש, הסעות, חניה, לינה, שאלות נפוצות, סיפור, ספירה לאחור, ציטוט, הורים',
      'section, part, add, hide, delete, reorder, menu, dress code, transportation, parking, accommodation, FAQ, story, countdown, quote, parents',
    ),
    screens: ['design'],
  },
  {
    slug: 'photos-video',
    section: 'design',
    title: t('תמונות, סרטונים וכתוביות', 'Photos, videos and captions'),
    what: t(
      'תמונה או סרטון משלכם במסך הראשי ובכל סקשן: מהטלפון, מהמחשב, או קישור מיוטיוב ומ-Vimeo.',
      'Your own photo or video on the main screen and in any section: from your phone or computer, or a YouTube or Vimeo link.',
    ),
    why: t(
      'תמונה אישית היא מה שהופך עיצוב יפה להזמנה שלכם, והיא גם התמונה שמופיעה כששולחים את הקישור.',
      'A personal photo is what turns a beautiful design into your invitation, and it’s also the picture shown when you send the link.',
    ),
    steps: [
      l(
        'בעורך פותחים "המסך הראשי", ובכרטיס "רקע" לוחצים "העלאת תמונה או וידאו".',
        'In the editor open “Main screen”, and on the “Background” card click “Upload a photo or video”.',
        { go: 'design', shot: 'hero-media' },
      ),
      l(
        'ב"מה חשוב בתמונה?" לוחצים על הפנים. הן יישארו במסגרת בכל גודל מסך.',
        'Under “What matters in the photo?”, click the faces. They stay in frame on every screen size.',
      ),
      l(
        'סרטון מהרשת: לוחצים "סרטון מיוטיוב או מ־Vimeo" ומדביקים קישור. קישור עם זמן מתחיל בדיוק מאותו רגע.',
        'A video from the web: click “A YouTube or Vimeo video” and paste a link. A link with a time starts at that exact moment.',
      ),
      l(
        'תמונה בסקשן אחר: בכרטיס "תמונה או וידאו" שלו, ואז בוחרים "פריסה": "רגיל", "רקע מלא" או "תמונה בצד".',
        'A photo in another section: on its “Picture or video” card, then choose a “Layout”: “Classic”, “Full bleed” or “Picture beside”.',
      ),
      l(
        'הטקסט לא קריא על התמונה? מגבירים את "הכהיית התמונה".',
        'Text hard to read over the photo? Turn up “Darken the picture”.',
      ),
    ],
    tips: [
      l(
        'לכמה תמונות יחד מוסיפים את הסקשן "גלריה": קרוסלה או רשת.',
        'For several photos together add the “Gallery” section: a carousel or a grid.',
        { see: 'sections' },
      ),
      l(
        'מדברים בסרטון שהעליתם? ב"כתוביות" מעלים קובץ או מקלידים, לכל שפה בנפרד.',
        'Does someone talk in your video? Under “Captions” upload a file or type them, for each language.',
      ),
      l(
        'סרטון רקע תמיד מתנגן בלי קול. רוצים לשמוע אותו? בוחרים את הסאונד שלו ב"מוזיקה".',
        'A background video always plays silently. Want to hear it? Choose its sound under “Music”.',
        { see: 'opening-music' },
      ),
    ],
    next: ['opening-music', 'animated-invitation', 'colors-fonts'],
    keywords: t(
      'תמונה, תמונות, העלאת תמונה, סרטון, וידאו, יוטיוב, Vimeo, רקע, פנים נחתכות, תמונה חתוכה, כתוביות, גלריה, להחליף תמונה',
      'photo, picture, upload a photo, video, YouTube, Vimeo, background, faces cut off, cropped, captions, gallery, replace a photo',
    ),
    screens: ['design'],
  },
  {
    slug: 'colors-fonts',
    section: 'design',
    title: t('צבעים וגופנים', 'Colors and fonts'),
    what: t(
      'ערכות צבעים מוכנות לכל עיצוב, צבעים שנלקחים מתמונה שלכם, וזוגות גופנים בעברית ובאנגלית שכתובים בשמות שלכם.',
      'Ready palettes for every design, colors taken from your own photo, and font pairs in Hebrew and English shown with your names.',
    ),
    why: t(
      'בשתי לחיצות ההזמנה מקבלת את הגוון של האירוע, והמערכת שומרת שהטקסט יישאר קריא.',
      'In two clicks the invitation takes on the tone of your event, and the system makes sure the text stays readable.',
    ),
    steps: [
      l(
        'בעורך, בלשונית "עיצוב", פותחים "צבעים" ולוחצים על ערכה. הכול מתחלף מיד.',
        'In the editor’s “Design” tab, open “Colors” and click a palette. Everything changes at once.',
        { go: 'design', shot: 'colors' },
      ),
      l(
        'רוצים את הצבעים של תמונה? ב"צבעים מתמונה" בוחרים אחת ומקבלים שלוש הצעות.',
        'Want the colors of a photo? Under “Colors from a photo” pick one and get three suggestions.',
      ),
      l(
        'יש לכם צבע מדויק? לוחצים על הריבוע שלו ומקלידים את הקוד.',
        'Have an exact color? Click its square and type the code.',
      ),
      l(
        'פותחים "גופנים" ובוחרים זוג. "עוד גופנים" מציג את כל הספרייה.',
        'Open “Fonts” and choose a pair. “More fonts” shows the whole library.',
        { shot: 'fonts' },
      ),
      l(
        'הטקסט קטן או צפוף מדי? ב"סגנון ותנועה" מזיזים את "גודל הטקסט" ואת "מרווחים".',
        'Text too small or too dense? In “Style & motion” move “Text size” and “Spacing”.',
      ),
    ],
    tips: [
      l(
        'רוצים רצועה בצבע אחר באמצע ההזמנה? בכל סקשן יש כרטיס "צבעי הסקשן".',
        'Want a band in another color mid-way? Each section has a “Section colors” card.',
      ),
      l(
        'התג "נמוך ⚠" אומר שהטקסט יהיה קשה לקריאה. בוחרים צבע כהה או בהיר יותר.',
        'The “Low ⚠” tag means the text will be hard to read. Choose a darker or lighter color.',
      ),
      l(
        'התחרטתם? "חזרה לצבעי העיצוב" מבטל את כל השינויים בצבעים.',
        'Changed your mind? “Back to the design’s colors” undoes every color change.',
      ),
    ],
    next: ['opening-music', 'photos-video', 'create-invitation'],
    keywords: t(
      'צבע, צבעים, פלטה, גופן, פונט, פונטים, גודל טקסט, טקסט קטן, קריאות, ניגודיות, עיצוב, לשנות צבע',
      'color, colors, palette, font, fonts, text size, small text, readability, contrast, design, change color',
    ),
    screens: ['design'],
  },
  {
    slug: 'opening-music',
    section: 'design',
    title: t('מעטפה, פתיחה ומוזיקה', 'Envelope, opening and music'),
    what: t(
      'הרגע הראשון של ההזמנה: מעטפה, שער, מסך תיאטרון, זיקוקים, אבק זהב או חותם שעווה, עם ראשי התיבות שלכם ושיר שמתחיל כשהאורח פותח.',
      'The invitation’s first moment: an envelope, a gate, a theatre curtain, fireworks, gold dust or a wax seal, with your initials and a song that starts when the guest opens it.',
    ),
    why: t(
      'זה מה שאורחים זוכרים ומראים לאחרים, ולוקח דקה לבחור.',
      'It’s what guests remember and show others, and it takes a minute to choose.',
    ),
    steps: [
      l(
        'בעורך פותחים "מעטפה ופתיחה", ובכרטיס "פתיחה" בוחרים סגנון. הוא מתנגן מיד בתצוגה.',
        'In the editor open “Envelope & opening”, and on the “Opening” card choose a style. It plays in the preview at once.',
        { go: 'design', shot: 'opening' },
      ),
      l(
        'ב"מונוגרם" כותבים ראשי תיבות, למשל נ&א, ובוחרים "צבע החותם".',
        'Under “Monogram” write initials, for example N&A, and choose the “Seal color”.',
      ),
      l(
        'לא רוצים מעטפה? מכבים את "מעטפת פתיחה", וההזמנה נפתחת ישר.',
        'Don’t want an envelope? Turn off “Opening envelope” and the invitation opens directly.',
      ),
      l(
        'פותחים "מוזיקה" ובוחרים שיר. ▶ משמיע 10 שניות בלי לשנות כלום.',
        'Open “Music” and choose a song. ▶ plays 10 seconds without changing anything.',
        { shot: 'music' },
      ),
      l(
        'שיר משלכם: ב"שיר משלכם" מעלים MP3 עד 10MB ומסמנים שיש לכם זכויות להשתמש בו.',
        'Your own song: under “Your own song” upload an MP3 up to 10MB and confirm you have the rights to use it.',
      ),
    ],
    tips: [
      l(
        'פתיח ארוך? ב"להתחיל מהשנייה" קופצים ישר לפזמון.',
        'A long intro? “Start at second” jumps straight to the chorus.',
      ),
      l(
        'המוזיקה מתחילה רק אחרי שהאורח נוגע במסך. ככה הדפדפנים עובדים, וזה תקין.',
        'The music starts only after the guest touches the screen. That’s how browsers work, and it’s fine.',
      ),
      l('לאורחים תמיד יש כפתור השתקה.', 'Guests always have a mute button.'),
    ],
    next: ['animated-invitation', 'photos-video', 'publish-and-share'],
    keywords: t(
      'מעטפה, פתיחה, חותם, מונוגרם, ראשי תיבות, מוזיקה, שיר, MP3, להוסיף שיר, אין מוזיקה, זיקוקים, שער, אנימציה',
      'envelope, opening, seal, monogram, initials, music, song, MP3, add a song, no music, fireworks, gate, animation',
    ),
    screens: ['design'],
  },
  {
    slug: 'animated-invitation',
    section: 'design',
    title: t('הזמנה מונפשת ותנועה', 'Animated invitation and motion'),
    what: t(
      'הרקע של ההזמנה הופך לסרט אחד שזז עם הגלילה, עם פרפרים, עלי כותרת או אבק זהב. אפשר גם לבחור תנועה קטנה לכל סקשן.',
      'The invitation’s background becomes one film that moves as guests scroll, with butterflies, petals or gold dust. You can also choose a small motion for each section.',
    ),
    why: t(
      'ההזמנה מרגישה כמו סיפור ולא כמו דף, בלי שום ידע בעריכת וידאו.',
      'The invitation feels like a story rather than a page, with no video-editing skills.',
    ),
    steps: [
      l(
        'מתחילים מעיצוב מונפש: בגלריית העיצובים לוחצים "מונפשים".',
        'Start from an animated design: in the design gallery click “Animated”.',
        { go: 'designs' },
      ),
      l(
        'או בהזמנה קיימת: בעורך, ב"סגנון ותנועה", מדליקים "הרקע זז עם הגלילה".',
        'Or in an existing invitation: in the editor’s “Style & motion”, turn on “The background moves as guests scroll”.',
        { go: 'design' },
      ),
      l(
        'ב"מה מרחף מעל הרקע" בוחרים פרפרים, עלי כותרת, אבק זהב או כלום.',
        'Under “What drifts over the background” choose butterflies, petals, gold dust or nothing.',
      ),
      l(
        'לכל סקשן אפשר להוסיף תמונה משלו, והרקע מתחלף אליה כשמגיעים אליו.',
        'Give a section its own picture, and the background changes to it when guests reach it.',
        { see: 'photos-video' },
      ),
      l(
        'לתנועה של סקשן אחד: בכרטיס "תנועה" בוחרים "כניסה" ולוחצים "הצגה" כדי לראות.',
        'For one section’s motion: on its “Motion” card choose an “Entrance” and click “Play” to see it.',
      ),
    ],
    tips: [
      l(
        'הזמנה מונפשת אפשר לבנות ולראות בכל חבילה. הפרסום שלה כלול ב-Pro. כדי לפרסם בחינם מכבים את המתג.',
        'You can build and preview an animated invitation on any plan. Publishing it comes with Pro. To publish for free, turn the switch off.',
      ),
      l(
        'רוצים הזמנה רגועה? ב"עוצמת התנועה" בוחרים "בלי תנועה".',
        'Want it calm? Set “Motion intensity” to “Still”.',
      ),
      l(
        'אורחים שביקשו בטלפון שלהם פחות תנועה רואים את ההזמנה בלי אנימציות.',
        'Guests who asked their phone for less motion see the invitation without animations.',
      ),
    ],
    next: ['opening-music', 'photos-video', 'publish-and-share'],
    keywords: t(
      'מונפש, מונפשת, אנימציה, תנועה, פרפרים, זז, גלילה, סרט, פרלקסה, הזמנה זזה, קולנועי',
      'animated, animation, motion, butterflies, moving, scroll, film, parallax, cinematic',
    ),
    screens: ['design'],
  },
  {
    slug: 'languages',
    section: 'design',
    title: t('הזמנה בכמה שפות ותרגום', 'Several languages and translation'),
    what: t(
      'הזמנה אחת בעד שבע שפות: עברית, אנגלית, רוסית, ערבית, צרפתית, ספרדית ואמהרית. כל אורח רואה את השפה שלו.',
      'One invitation in up to seven languages: Hebrew, English, Russian, Arabic, French, Spanish and Amharic. Each guest sees their own.',
    ),
    why: t(
      'סבתא קוראת ברוסית והדודים מצרפת בצרפתית, בלי לשלוח קישורים שונים.',
      'Grandma reads it in Russian and the cousins from Paris in French, with no separate links.',
    ),
    steps: [
      l(
        'בעורך, בלשונית "הגדרות", פותחים "שפות" ומוסיפים שפה.',
        'In the editor’s “Settings” tab, open “Languages” and add one.',
        { go: 'design', shot: 'languages' },
      ),
      l(
        'ליד כל שדה מופיעות לשוניות של השפות. נקודה צבעונית אומרת שחסר תרגום.',
        'Each field now has a tab per language. A colored dot means a translation is missing.',
      ),
      l(
        'תרגום אוטומטי (בחבילת Pro): לוחצים "תרגום ל" ושם השפה ליד השפה, והטקסטים החסרים מתמלאים.',
        'Automatic translation (on Pro): click “Translate into” and the language by the language, and the missing texts are filled in.',
      ),
      l(
        'לוחצים "בדיקת התרגום", קוראים ומאשרים. תרגום אוטומטי לא מתפרסם לפני שאישרתם.',
        'Click “Review the translation”, read and approve. A machine translation isn’t published before you approve it.',
      ),
      l(
        'ב"השפה שנפתחת קודם" קובעים מה יראה אורח שהטלפון שלו בשפה אחרת.',
        'Under “Opens first in”, choose what a guest sees when their phone is in some other language.',
      ),
      l(
        'ברשימת המוזמנים אפשר לקבוע שפה לכל אורח. הקישור האישי שלו נפתח בה.',
        'On the guest list you can set a language for each guest. Their personal link opens in it.',
        { go: 'guests', see: 'personal-links' },
      ),
    ],
    tips: [
      l(
        'שמות של אנשים ומקומות לא מתורגמים לבד. כותבים אותם בעצמכם בכל שפה.',
        'Names of people and places aren’t translated automatically. Write them yourself in each language.',
      ),
      l(
        'יש מילה שאסור לתרגם? מוסיפים אותה ל"מילים שלא מתרגמים".',
        'A word that mustn’t be translated? Add it to “Words never translated”.',
      ),
      l(
        'הטקסטים המוכנים של העיצוב כבר כתובים בכל השפות.',
        'The design’s ready texts are already written in every language.',
      ),
    ],
    next: ['personal-links', 'publish-and-share', 'editor-basics'],
    keywords: t(
      'שפה, שפות, תרגום, אנגלית, רוסית, ערבית, צרפתית, ספרדית, אמהרית, לתרגם, אורחים מחו״ל, דו לשוני',
      'language, languages, translation, English, Russian, Arabic, French, Spanish, Amharic, translate, guests abroad, bilingual',
    ),
    screens: ['design'],
  },
  {
    slug: 'gifts-section',
    section: 'design',
    title: t('מתנות: ביט, פייבוקס והעברה', 'Gifts: Bit, PayBox and transfers'),
    what: t(
      'סקשן בהזמנה עם קישור לביט, לפייבוקס או ל-PayPal, פרטי חשבון להעברה בנקאית או רשימת מתנות. האורחים לוחצים או מעתיקים.',
      'A section with a link to Bit, PayBox or PayPal, bank details for a transfer, or a gift registry. Guests tap or copy.',
    ),
    why: t(
      'מי שרוצה לשלוח מתנה מוצא איך לבד, בלי לשאול אתכם. הכסף עובר ישירות אליכם ולא דרכנו.',
      'Anyone who wants to send a gift finds out how without asking you. The money goes straight to you, never through us.',
    ),
    steps: [
      l(
        'בעורך לוחצים "הוספת סקשן" ובוחרים "מתנות".',
        'In the editor click “Add section” and choose “Gifts”.',
        { go: 'design', shot: 'gifts' },
      ),
      l(
        'לוחצים "הוספה" ובוחרים סוג: "ביט", "פייבוקס", "PayPal", "העברה בנקאית", "רשימת מתנות" או "קישור אחר".',
        'Click “Add” and choose a type: “Bit”, “PayBox”, “PayPal”, “Bank transfer”, “Gift registry” or “Other link”.',
      ),
      l(
        'לביט או לפייבוקס מדביקים את קישור התשלום מהאפליקציה שלכם.',
        'For Bit or PayBox, paste the payment link from your app.',
      ),
      l(
        'להעברה בנקאית כותבים ב"פרטים" בנק, סניף וחשבון. האורחים מעתיקים בלחיצה.',
        'For a bank transfer, write the bank, branch and account under “Details”. Guests copy it in a tap.',
      ),
      l('כותבים כמה מילים חמות ב"טקסט", ומפרסמים.', 'Write a few warm words under “Text”, and publish.', {
        see: 'publish-and-share',
      }),
    ],
    tips: [
      l(
        'בודקים לפני ששולחים: פותחים את ההזמנה, לוחצים על הקישור ורואים שהוא מגיע אליכם.',
        'Test before sending: open the invitation, tap the link and see that it reaches you.',
      ),
      l(
        'רוצים שזה יהיה עדין? מעבירים את הסקשן לסוף ההזמנה.',
        'Want to keep it subtle? Move the section to the end of the invitation.',
        { see: 'sections' },
      ),
    ],
    next: ['sections', 'publish-and-share', 'guest-view'],
    keywords: t(
      'מתנה, מתנות, ביט, bit, פייבוקס, paybox, paypal, העברה בנקאית, חשבון בנק, כסף, צ׳ק, תשלום, אשראי, מתנה באשראי, רשימת מתנות',
      'gift, gifts, bit, paybox, paypal, bank transfer, bank account, money, payment, credit card, registry',
    ),
    screens: ['design'],
  },
  {
    slug: 'edit-in-words',
    section: 'design',
    title: t('כותבים מה לשנות, וזה קורה', 'Write what to change, and it happens'),
    what: t(
      'שורה בראש העורך שבה כותבים במילים שלכם מה לשנות: לקצר טקסט, להזיז שעה, להוסיף שאלה או להחליף צבעים.',
      'A line at the top of the editor where you write what to change in your own words: shorten a text, move the time, add a question or switch colors.',
    ),
    why: t(
      'לא צריך לחפש איפה כל דבר נמצא. רואים מראש בדיוק מה ישתנה, ורק אז מאשרים.',
      'No need to find where each thing is. You see exactly what will change first, and only then approve.',
    ),
    steps: [
      l(
        'פותחים את העורך ולוחצים על השורה "כתבו מה לשנות בהזמנה…".',
        'Open the editor and click the line “Write what to change on the invitation…”.',
        { go: 'design' },
      ),
      l(
        'כותבים בקשה, למשל "לשנות את שעת האירוע ל־19:30" או "צבעים חמים יותר, בגוון זהב".',
        'Write a request, for example “Change the time of the event to 19:30” or “Warmer colours, in a gold tone”.',
      ),
      l(
        'לוחצים "הראו לי מה ישתנה". מופיעה רשימה של מה שישתנה ומה שלא, עם הסיבה.',
        'Click “Show me what will change”. A list shows what will change and what won’t, and why.',
      ),
      l('מתאים? "לאשר". רוצים אחרת? "לנסח מחדש".', 'Good? “Approve”. Want it different? “Rephrase”.'),
      l(
        'לא אהבתם את התוצאה? "ביטול" מחזיר הכול בלחיצה אחת.',
        'Don’t like the result? “Undo” takes it all back in one click.',
      ),
    ],
    tips: [
      l(
        'תמונות, סרטונים, מוזיקה, קישורי מתנות ושפות לא משתנים מכאן. אותם עורכים בסקשן שלהם.',
        'Photos, videos, music, gift links and languages can’t be changed here. Edit those in their own section.',
      ),
      l(
        'הזמנה בכמה שפות? השינוי נעשה בשפה שאתם עורכים באותו רגע.',
        'Several languages? The change is made in the one you’re editing at that moment.',
        { see: 'languages' },
      ),
    ],
    next: ['editor-basics', 'versions', 'quick-create-ai'],
    keywords: t(
      'AI, לערוך במילים, שינוי בהזמנה, לשנות טקסט, לנסח, ניסוח, בינה מלאכותית, עוזר כתיבה, נוסח להזמנה',
      'AI, edit in words, change the invitation, rewrite, wording, artificial intelligence, writing help',
    ),
    screens: ['design'],
    plan: 'pro',
  },
  {
    slug: 'family-review',
    section: 'design',
    title: t('שולחים למשפחה לבדיקה לפני הפרסום', 'Let the family review it before publishing'),
    what: t(
      'קישור לטיוטה שאפשר לשלוח להורים ולבן הזוג. הם מסמנים על ההזמנה עצמה וכותבים הערה, בלי חשבון ובלי התקנה.',
      'A link to the draft you can send your parents or partner. They point at the invitation itself and write a comment, with no account and nothing to install.',
    ),
    why: t(
      'טעות בשם של סבא מתגלה לפני ש-300 איש קיבלו את ההזמנה, וכל ההערות במקום אחד.',
      'A typo in grandpa’s name is caught before 300 people get the invitation, and all comments are in one place.',
    ),
    steps: [
      l(
        'בעורך לוחצים "הערות" בסרגל העליון (בטלפון: בתפריט ⋯).',
        'In the editor click “Comments” in the top bar (on a phone: in the ⋯ menu).',
        { go: 'design' },
      ),
      l(
        'לוחצים "יצירת קישור לעיון". אפשר לקבוע עד מתי הוא עובד.',
        'Click “Create a review link”. You can set how long it works.',
        { shot: 'review' },
      ),
      l(
        'לוחצים "שליחה בוואטסאפ" או "העתקת הקישור" ושולחים למשפחה.',
        'Click “Send on WhatsApp” or “Copy the link” and send it to the family.',
      ),
      l(
        'הם לוחצים על המקום בהזמנה, כותבים שם והערה. אתם רואים אותה מיד.',
        'They click the spot on the invitation and write their name and a comment. You see it right away.',
      ),
      l(
        'מתקנים ולוחצים "סימון כטופלה". אפשר גם לענות להם.',
        'Fix it and click “Mark handled”. You can answer them too.',
      ),
    ],
    tips: [
      l(
        'זו טיוטה: אי אפשר לאשר בה הגעה, והיא מתעדכנת לבד בזמן שאתם עורכים.',
        'It’s a draft: nobody can RSVP in it, and it updates by itself while you edit.',
      ),
      l(
        'סיימתם? "ביטול הקישור" סוגר אותו, וההערות נשמרות.',
        'Finished? “Revoke the link” closes it, and the comments stay.',
      ),
    ],
    next: ['versions', 'publish-and-share', 'editor-basics'],
    keywords: t(
      'הערות, משפחה, הורים, לבדוק, הגהה, טיוטה, לשתף לפני פרסום, אישור של ההורים, תיקונים, תגובות',
      'comments, family, parents, review, proofread, draft, share before publishing, corrections, feedback',
    ),
    screens: ['design'],
  },
  {
    slug: 'versions',
    section: 'design',
    title: t('חוזרים לגרסה קודמת', 'Go back to an earlier version'),
    what: t(
      'כל פרסום נשמר, והטיוטה נשמרת לבד תוך כדי עבודה. אפשר לראות מה היה ולחזור אליו.',
      'Every publish is kept, and the draft is saved by itself as you work. You can see what was there and go back to it.',
    ),
    why: t(
      'מותר לנסות הכול בלי פחד. שום דבר לא הולך לאיבוד.',
      'You can try anything without fear. Nothing gets lost.',
    ),
    steps: [
      l(
        'בעורך לוחצים "גרסאות" בסרגל העליון (בטלפון: בתפריט ⋯).',
        'In the editor click “Versions” in the top bar (on a phone: in the ⋯ menu).',
        { go: 'design', shot: 'versions' },
      ),
      l(
        'מסננים "פרסומים" או "שמירות" ומוצאים את הרגע הנכון.',
        'Filter by “Published” or “Saves” and find the right moment.',
      ),
      l(
        '"מה ישתנה בשחזור" מסביר במילים מה יהיה שונה, ו"צפייה" פותח את הגרסה בלשונית חדשה.',
        '“What restoring changes” says in words what would be different, and “View” opens it in a new tab.',
      ),
      l(
        'לוחצים "שחזור". הטיוטה הנוכחית נשמרת קודם, כך שאפשר לחזור גם ממנה.',
        'Click “Restore”. Your current draft is saved first, so you can go back from that too.',
      ),
      l(
        'מפרסמים שוב כדי שגם האורחים יראו את הגרסה ששחזרתם.',
        'Publish again so guests see the version you restored.',
        { see: 'publish-and-share' },
      ),
    ],
    tips: [
      l(
        'רק טעות קטנה מלפני רגע? "ביטול" בסרגל העליון מספיק.',
        'Just a small slip a moment ago? “Undo” in the top bar is enough.',
      ),
      l(
        'שמירות של הטיוטה נשמרות 90 יום. פרסומים נשמרים תמיד.',
        'Draft saves are kept for 90 days. Publishes are always kept.',
      ),
    ],
    next: ['editor-basics', 'publish-and-share', 'family-review'],
    keywords: t(
      'גרסה, גרסאות, שחזור, לשחזר, היסטוריה, להחזיר, מחקתי בטעות, גיבוי, לחזור אחורה, ביטול',
      'version, versions, restore, history, bring back, deleted by mistake, backup, go back, undo',
    ),
    screens: ['design'],
  },
  {
    slug: 'read-aloud',
    section: 'design',
    title: t('הקראת ההזמנה בקול', 'The invitation, read aloud'),
    what: t(
      'כפתור אוזניות בהזמנה שמקריא לאורחים את השמות, התאריך, המקום והטקסטים, בשפה שהם קוראים.',
      'A headphones button on the invitation that reads the names, date, place and texts to guests, in the language they’re reading.',
    ),
    why: t(
      'אורחים מבוגרים או עם קושי בקריאה מקבלים את כל הפרטים בלי לבקש עזרה.',
      'Older guests, or anyone who finds reading hard, get every detail without asking for help.',
    ),
    steps: [
      l(
        'בעורך, בלשונית "הגדרות", פותחים "קישור ושיתוף" וגוללים ל"הקראת ההזמנה".',
        'In the editor’s “Settings” tab, open “Link & sharing” and scroll to “Read aloud”.',
        { go: 'design' },
      ),
      l('מוודאים ש"להציע לאורחים להאזין" דלוק.', 'Make sure “Offer guests to listen” is on.'),
      l(
        'מפרסמים. ההקראה מוכנה כמה דקות אחר כך, ומתעדכנת כשהטקסט משתנה.',
        'Publish. The reading is ready a few minutes later, and updates when the text changes.',
        { see: 'publish-and-share' },
      ),
      l(
        'בודקים: פותחים את ההזמנה ולוחצים על סמל האוזניות שמעל כפתור המוזיקה.',
        'Check it: open the invitation and tap the headphones above the music button.',
      ),
    ],
    tips: [
      l(
        'עד שההקראה מוכנה, הטלפון של האורח מקריא בעצמו אם יש בו קול לשפה.',
        'Until it’s ready, the guest’s phone reads it itself if it has a voice for the language.',
      ),
      l('המוזיקה נעצרת לבד כשההקראה מתחילה.', 'The music stops by itself when the reading starts.'),
    ],
    next: ['display-accessibility', 'languages', 'guest-view'],
    keywords: t(
      'הקראה, קול, להאזין, נגישות, כבדי ראייה, אוזניות, להקריא, מבוגרים',
      'read aloud, voice, listen, accessibility, low vision, headphones, elderly',
    ),
    screens: ['design'],
    plan: 'pro',
  },
];
