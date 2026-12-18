/**
 * The console's money and date-time formats (AdminUi's `money` and `dateTime`), pure so they can be
 * tested. `intl` is the UI language's Intl locale (intlLocale()).
 */

const ZONE = 'Asia/Jerusalem';

/**
 * Money as the console writes it, one way on every screen: to the agora, always two digits — ₪39.20
 * and never ₪39.2 next to it, ₪3,252.40 in a tile as in the chart's tooltip. (The fraction digits
 * spelled out: ICU builds differ in the currency's default, server and browser.)
 */
export function formatMoney(intl: string, n: number, currency = 'ILS'): string {
  return new Intl.NumberFormat(intl, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

const yearOf = (at: Date | number) =>
  new Intl.DateTimeFormat('en', { timeZone: ZONE, year: 'numeric' }).format(at);

/**
 * "13 Dec, 14:05" — with the year when it isn't this year's (Israel time): "31 May 2020, 23:50", so a
 * payment or a failure of an earlier year doesn't pass for one of this year.
 */
export function formatDateTime(intl: string, at: Date, now: number = Date.now()): string {
  return new Intl.DateTimeFormat(intl, {
    timeZone: ZONE,
    day: 'numeric',
    month: 'short',
    ...(yearOf(at) === yearOf(now) ? {} : { year: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
  }).format(at);
}
