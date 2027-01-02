import { NAV_PATHS, type NavKey } from '@/features/invitations/app/workspace/stages';

/**
 * The app's screens the guide links to. The guide is a public page that knows nothing about the
 * reader, so a screen of an event goes through /app/go/<key>, which finds the reader's event (one: its
 * screen; several: they choose; none: a new event). Inside the help panel, with an event open, it is
 * that event's own address.
 */
const EVENT_PATHS = {
  ...NAV_PATHS,
  messages: '/guests/whatsapp',
  album: '/gallery/album',
  aiPhotos: '/gallery/ai',
  tableCards: '/seating/cards',
} as const;

const FIXED_PATHS = {
  signup: '/signup',
  login: '/login',
  forgot: '/auth/forgot',
  events: '/app/invitations',
  newEvent: '/app/invitations/new',
  designs: '/app/invitations/new?gallery=1',
  billing: '/app/billing',
  account: '/app/account',
  support: '/app/support',
  newTicket: '/app/support/new',
  contact: '/contact',
} as const;

export type EventGoKey = NavKey | 'messages' | 'album' | 'aiPhotos' | 'tableCards';
export type GoKey = EventGoKey | keyof typeof FIXED_PATHS;

export const isEventGo = (key: string): key is EventGoKey => Object.hasOwn(EVENT_PATHS, key);

/** The screen's address in one event. */
export const eventGoPath = (key: EventGoKey, id: string): string =>
  `/app/invitations/${id}${EVENT_PATHS[key]}`;

/** The link to a screen; `eventId`: the event that is open, when there is one. */
export function goHref(key: GoKey, eventId: string | null = null): string {
  if (!isEventGo(key)) return FIXED_PATHS[key];
  return eventId ? eventGoPath(key, eventId) : `/app/go/${key}`;
}

/** The screens' names, as the app's own menus write them. */
export const GO_NAMES: Record<GoKey, { he: string; en: string }> = {
  home: { he: 'בית האירוע', en: 'Event home' },
  tasks: { he: 'משימות', en: 'Tasks' },
  budget: { he: 'תקציב', en: 'Budget' },
  vendors: { he: 'ספקים', en: 'Vendors' },
  ideas: { he: 'פתקים ורעיונות', en: 'Notes & ideas' },
  design: { he: 'עיצוב ההזמנה', en: 'Invitation design' },
  guests: { he: 'מוזמנים ושליחה', en: 'Guests & sending' },
  share: { he: 'קישור כללי ו־QR', en: 'General link & QR' },
  responses: { he: 'אישורי הגעה', en: 'RSVPs' },
  seating: { he: 'סידור שולחנות', en: 'Seating plan' },
  live: { he: 'יום האירוע', en: 'Event day' },
  gallery: { he: 'גלריה חיה ומסך באולם', en: 'Live gallery & hall screen' },
  film: { he: 'סרט הרגעים', en: 'Moments film' },
  insights: { he: 'תובנות', en: 'Insights' },
  settings: { he: 'הגדרות האירוע', en: 'Event settings' },
  messages: { he: 'הודעות וואטסאפ', en: 'WhatsApp messages' },
  album: { he: 'האלבום שאחרי האירוע', en: 'The album after the event' },
  aiPhotos: { he: 'צילומי AI עם בעלי השמחה', en: 'AI photos with the people of honor' },
  tableCards: { he: 'כרטיסי שולחן להדפסה', en: 'Table cards to print' },
  signup: { he: 'יצירת חשבון', en: 'Create an account' },
  login: { he: 'כניסה', en: 'Sign in' },
  forgot: { he: 'איפוס סיסמה', en: 'Reset your password' },
  events: { he: 'האירועים שלי', en: 'My events' },
  newEvent: { he: 'אירוע חדש', en: 'New event' },
  designs: { he: 'גלריית העיצובים', en: 'The design gallery' },
  billing: { he: 'חבילה וחיובים', en: 'Plan & billing' },
  account: { he: 'החשבון שלי', en: 'My account' },
  support: { he: 'תמיכה', en: 'Support' },
  newTicket: { he: 'פנייה חדשה', en: 'New ticket' },
  contact: { he: 'יצירת קשר', en: 'Contact us' },
};
