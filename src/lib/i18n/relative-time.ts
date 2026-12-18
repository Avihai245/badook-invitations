/**
 * "לפני דקה", "5 minutes ago": Intl.RelativeTimeFormat, without the count in brackets that newer ICU
 * data (78) adds after the Hebrew words that already say it — "לפני דקה (1)", "לפני שעתיים (2)",
 * "לפני שבועיים (2)". The server's Node and each browser carry their own ICU, so the words would
 * differ from one screen to the next; every "… ago" in the app goes through here.
 */
export function formatRelative(
  rtf: Intl.RelativeTimeFormat,
  value: number,
  unit: Intl.RelativeTimeFormatUnit,
): string {
  return rtf.format(value, unit).replace(/\s*\(\s*\p{Nd}+\s*\)/u, '');
}
