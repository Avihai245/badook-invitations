import { zonedTimeToUtc } from '@/features/invitations/lib/dates';

/**
 * Times a host picks, as plain logic (tests/unit/scheduler.test.ts; the browser and the server alike):
 * a date and a time on the clock mean a moment only together with a time zone — 15:00 in New York is
 * 19:00 UTC in summer and 20:00 in winter, 15:00 in Israel is 12:00 / 13:00. Every scheduled thing
 * keeps the three as the host chose them; the database works the moment out from them again
 * (scheduled_send_set → local_moment) and that is the one it runs at.
 */

export type ISODate = string; // 'YYYY-MM-DD'
export type HHmm = string; // 'HH:mm', 24 hours

export const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** An IANA time zone this runtime knows ("America/New_York", "Asia/Jerusalem"). */
export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The moment a date and a time on the clock mean in a time zone. */
export function localMoment(date: ISODate, time: HHmm, timeZone: string): Date {
  return zonedTimeToUtc(date, time, timeZone);
}

/** A moment as the date and the time on the clock in a time zone. */
export function localParts(at: Date, timeZone: string): { date: ISODate; time: HHmm } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/**
 * Whether that time exists on that day there — not when the clocks jump forward (02:30 on the night
 * New York moves to summer time never shows on a clock there): the host picks another.
 */
export function localExists(date: ISODate, time: HHmm, timeZone: string): boolean {
  if (!DATE_RE.test(date) || !TIME_RE.test(time) || !isTimeZone(timeZone)) return false;
  const at = localMoment(date, time, timeZone);
  if (!Number.isFinite(at.getTime())) return false;
  const back = localParts(at, timeZone);
  return back.date === date && back.time === time;
}

/**
 * The cities of the time zones hosts use most, in Hebrew (Intl names countries and languages, never a
 * zone's city): a Hebrew line says "לפי שעון ירושלים", not "Jerusalem". Any other zone keeps its name.
 */
const CITY_HE: Record<string, string> = {
  'Asia/Jerusalem': 'ירושלים',
  'Asia/Tel_Aviv': 'תל אביב',
  'Europe/London': 'לונדון',
  'Europe/Dublin': 'דבלין',
  'Europe/Lisbon': 'ליסבון',
  'Europe/Paris': 'פריז',
  'Europe/Brussels': 'בריסל',
  'Europe/Amsterdam': 'אמסטרדם',
  'Europe/Berlin': 'ברלין',
  'Europe/Zurich': 'ציריך',
  'Europe/Vienna': 'וינה',
  'Europe/Rome': 'רומא',
  'Europe/Madrid': 'מדריד',
  'Europe/Prague': 'פראג',
  'Europe/Warsaw': 'ורשה',
  'Europe/Budapest': 'בודפשט',
  'Europe/Bucharest': 'בוקרשט',
  'Europe/Athens': 'אתונה',
  'Europe/Istanbul': 'איסטנבול',
  'Europe/Kiev': 'קייב',
  'Europe/Kyiv': 'קייב',
  'Europe/Moscow': 'מוסקבה',
  'Asia/Nicosia': 'ניקוסיה',
  'Asia/Dubai': 'דובאי',
  'Asia/Bangkok': 'בנגקוק',
  'Asia/Singapore': 'סינגפור',
  'Asia/Hong_Kong': 'הונג קונג',
  'Asia/Shanghai': 'שנחאי',
  'Asia/Tokyo': 'טוקיו',
  'Asia/Kolkata': 'קולקטה',
  'Africa/Cairo': 'קהיר',
  'Africa/Addis_Ababa': 'אדיס אבבה',
  'Africa/Johannesburg': 'יוהנסבורג',
  'America/New_York': 'ניו יורק',
  'America/Toronto': 'טורונטו',
  'America/Montreal': 'מונטריאול',
  'America/Chicago': 'שיקגו',
  'America/Denver': 'דנוור',
  'America/Phoenix': 'פיניקס',
  'America/Los_Angeles': 'לוס אנג׳לס',
  'America/Mexico_City': 'מקסיקו סיטי',
  'America/Panama': 'פנמה',
  'America/Sao_Paulo': 'סאו פאולו',
  'America/Argentina/Buenos_Aires': 'בואנוס איירס',
  'America/Buenos_Aires': 'בואנוס איירס',
  'Australia/Sydney': 'סידני',
  'Australia/Melbourne': 'מלבורן',
  'Pacific/Auckland': 'אוקלנד',
};

/**
 * A time zone's city as people say it ("America/New_York" → "New York"; in Hebrew "ניו יורק" for
 * the zones hosts use most).
 */
export function zoneCity(timeZone: string, locale?: string): string {
  if (locale === 'he' && CITY_HE[timeZone]) return CITY_HE[timeZone];
  return (timeZone.split('/').at(-1) ?? timeZone).replace(/_/g, ' ');
}

/** The browser's own time zone (null on the server or when it can't say). */
export function deviceTimeZone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isTimeZone(tz) ? tz : null;
  } catch {
    return null;
  }
}

/** Every time zone this runtime knows, for the picker (a short list when it can't list them). */
export function allTimeZones(): string[] {
  const list = (Intl as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone');
  return list?.length
    ? list
    : [
        'Asia/Jerusalem',
        'Europe/London',
        'Europe/Paris',
        'Europe/Moscow',
        'America/New_York',
        'America/Chicago',
        'America/Denver',
        'America/Los_Angeles',
        'America/Toronto',
        'America/Sao_Paulo',
        'Africa/Addis_Ababa',
        'Asia/Dubai',
        'Australia/Sydney',
        'UTC',
      ];
}
