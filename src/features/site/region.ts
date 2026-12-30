/**
 * Where measurement and recordings wait for a yes: the European Economic Area, the United Kingdom and
 * Switzerland, whose visitors Google and Microsoft require a permission from. Everywhere else they run from
 * the first moment and the notice only informs. Told by the device's time zone: nothing is sent to find out.
 */
const EUROPE = /^(Europe\/|Atlantic\/(Azores|Canary|Faroe|Madeira|Reykjavik)$|Asia\/(Nicosia|Famagusta)$)/;
const OUTSIDE = new Set([
  'Europe/Moscow',
  'Europe/Kaliningrad',
  'Europe/Samara',
  'Europe/Saratov',
  'Europe/Volgograd',
  'Europe/Ulyanovsk',
  'Europe/Astrakhan',
  'Europe/Kirov',
  'Europe/Simferopol',
  'Europe/Minsk',
  'Europe/Kiev',
  'Europe/Kyiv',
  'Europe/Chisinau',
  'Europe/Istanbul',
]);

export const asksFirstIn = (timeZone: string): boolean => EUROPE.test(timeZone) && !OUTSIDE.has(timeZone);

/** In the browser only (a server knows its own time zone, not the visitor's). */
export function asksFirst(): boolean {
  try {
    return asksFirstIn(Intl.DateTimeFormat().resolvedOptions().timeZone ?? '');
  } catch {
    return false;
  }
}
