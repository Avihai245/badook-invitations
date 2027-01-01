import type { UiLocale } from '@/lib/i18n/app';
import manifest from './shots.json';
import type { L2 } from './types';

/**
 * The guide's screenshots: real screens of the app with a made-up event, taken by
 * `npm run guide-shots` (tests/guide-shots), which writes the files under public/guides-media and
 * their names and sizes to shots.json. Here: what each one shows, in words (its alternative text).
 */
const ALT = {
  signup: [
    'עמוד ההרשמה, עם הכפתור להמשך עם Google',
    'The sign-up page, with the button to continue with Google',
  ],
  'new-event': [
    'השאלה הראשונה באירוע חדש: איזה אירוע חוגגים',
    'The first question of a new event: what are you celebrating',
  ],
  'event-details-wizard': [
    'מילוי שמות, תאריך ומספר אורחים באירוע חדש',
    'Filling in names, date and number of guests for a new event',
  ],
  'event-home': ['בית האירוע, עם הצעד הבא במסלול', 'The event home, with the next step on the road'],
  navigation: ['הכלים של האירוע בתפריט', 'The event’s tools in the menu'],
  'navigation-tool': ['המסכים של אחד הכלים בתפריט', 'One tool’s screens in the menu'],
  help: ['חלונית המדריך והעזרה', 'The guide and help panel'],
  designs: ['גלריית העיצובים', 'The design gallery'],
  'design-preview': ['תצוגה מקדימה של עיצוב לפני שבוחרים בו', 'A preview of a design before choosing it'],
  editor: ['עורך ההזמנה, עם התצוגה החיה לידו', 'The invitation editor, with the live preview beside it'],
  'event-details': ['מילוי פרטי האירוע בעורך', 'Filling in the event details in the editor'],
  venue: ['הוספת המקום בעורך', 'Adding the place in the editor'],
  'add-section': ['בחירת סקשן להוספה להזמנה', 'Choosing a section to add to the invitation'],
  opening: ['הגדרות מסך הפתיחה', 'The opening screen’s settings'],
  music: ['בחירת מוזיקה להזמנה', 'Choosing the invitation’s music'],
  'hero-media': ['תמונה או סרטון במסך הראשי', 'A photo or video on the main screen'],
  colors: ['בחירת צבעים להזמנה', 'Choosing the invitation’s colors'],
  fonts: ['בחירת גופנים להזמנה', 'Choosing the invitation’s fonts'],
  languages: ['שפות ההזמנה', 'The invitation’s languages'],
  gifts: ['סקשן המתנות בעורך', 'The gifts section in the editor'],
  review: ['קישור לטיוטה להערות של המשפחה', 'A link to the draft for the family’s notes'],
  versions: ['הגרסאות השמורות של ההזמנה', 'The invitation’s saved versions'],
  publish: ['חלון הפרסום, עם הבדיקות והכתובת', 'The publish window, with its checks and the address'],
  share: ['הקישור הכללי, ההודעה וקוד ה־QR', 'The general link, the message and the QR code'],
  'event-menu': ['תפריט הפעולות של אירוע ברשימה', 'An event’s menu in the list'],
  guests: ['רשימת המוזמנים, עם התשובות', 'The guest list, with the replies'],
  'add-guests': ['הכפתור להוספת מוזמנים', 'The button that adds guests'],
  import: ['בדיקת הקובץ לפני ייבוא המוזמנים', 'Checking the file before importing the guests'],
  'guest-menu': ['תפריט הפעולות של מוזמן', 'A guest’s menu'],
  'guest-answer': ['עדכון ידני של תשובת מוזמן', 'Recording a guest’s answer by hand'],
  'send-own': ['הכפתור לשליחה מהוואטסאפ שלי', 'The button that sends from your own WhatsApp'],
  'send-queue': ['התור לשליחה, מוזמן אחר מוזמן', 'The sending queue, guest after guest'],
  messages: ['מסך ההודעות והתזמון', 'The messages and scheduling screen'],
  'smart-schedule': ['רצף הודעות מתוזמן', 'A scheduled sequence of messages'],
  'rsvp-form': ['הגדרת השאלות באישור ההגעה', 'Setting the RSVP form’s questions'],
  responses: ['אישורי ההגעה שהתקבלו', 'The RSVPs received'],
  'guest-invitation': ['ההזמנה כמו שאורח רואה אותה בטלפון', 'The invitation as a guest sees it on a phone'],
  'guest-rsvp': ['טופס אישור ההגעה אצל האורח', 'The RSVP form a guest fills in'],
  tasks: ['המשימות על ציר זמן', 'The tasks on a timeline'],
  task: ['פרטי משימה', 'A task’s details'],
  budget: ['מד התקציב והקטגוריות', 'The budget gauge and its categories'],
  'budget-what-if': ['החישוב "מה אם" בתקציב', 'The budget’s “what if”'],
  vendors: ['לוח הספקים', 'The vendors board'],
  vendor: ['פרטי ספק', 'A vendor’s details'],
  ideas: ['לוח הפתקים והרעיונות', 'The notes and ideas board'],
  seating: ['מפת האולם עם השולחנות', 'The hall map with its tables'],
  'seating-family': ['הגדרות ובקשות של משפחה בסידור', 'A family’s settings and wishes in the seating'],
  'auto-seat': ['חלון הסידור האוטומטי', 'The auto-seating window'],
  'seating-print': ['הדפסת סידור השולחנות', 'Printing the seating plan'],
  'send-table': ['שליחת מספר השולחן לאורחים', 'Sending guests their table'],
  'table-cards': ['כרטיסי שולחן להדפסה', 'Table cards to print'],
  'event-day': ['מסך יום האירוע, עם מי שכבר הגיע', 'The event day screen, with who has arrived'],
  'check-in': ['עמדת הכניסה בטלפון', 'The entrance check-in on a phone'],
  gallery: ['ניהול הגלריה החיה', 'Managing the live gallery'],
  'gallery-settings': ['הגדרות הגלריה', 'The gallery’s settings'],
  'guest-gallery': ['הגלריה כמו שאורח רואה אותה', 'The gallery as a guest sees it'],
  'hall-screen': ['המסך באולם', 'The hall screen'],
  album: ['האלבום שאחרי האירוע', 'The album after the event'],
  film: ['יצירת סרט הרגעים', 'Making the moments film'],
  insights: ['התובנות על ההזמנה', 'The invitation’s insights'],
  account: ['החשבון שלי', 'My account'],
  settings: ['הגדרות האירוע', 'The event’s settings'],
  ticket: ['פנייה חדשה לצוות', 'A new ticket to the team'],
} satisfies Record<string, [he: string, en: string]>;

export type ShotId = keyof typeof ALT;
export const SHOT_IDS = Object.keys(ALT) as ShotId[];
export const shotAlt = (id: ShotId): L2 => ({ he: ALT[id][0], en: ALT[id][1] });

export interface ShotFile {
  src: string;
  width: number;
  height: number;
}
/** A screenshot on a computer and on a phone; some screens are only worth showing on one of them. */
export interface Shot {
  desktop?: ShotFile;
  phone?: ShotFile;
}

const FILES = manifest as Record<string, Partial<Record<UiLocale, Shot>>>;

/** The screenshot's files in a language; null when it hasn't been taken. */
export const shotFiles = (id: ShotId, locale: UiLocale): Shot | null => FILES[id]?.[locale] ?? null;
