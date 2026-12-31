import { TicketCheck } from 'lucide-react';
import { fmt, type AppDict, type UiLocale } from '@/lib/i18n/app';

/** The line on the event's home while its own package is in force: what is open, and until when. */
export function PassNotice({ until, t, locale }: { until: string; t: AppDict; locale: UiLocale }) {
  // `until` is the midnight after the last day
  const date = new Intl.DateTimeFormat(locale === 'he' ? 'he-IL' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jerusalem',
  }).format(new Date(Date.parse(until) - 1));
  return (
    <p
      data-testid="pass-notice"
      className="mx-4 mt-4 flex items-start gap-2.5 rounded-input border border-brand-line bg-brand-soft px-3.5 py-2.5 text-[14px] sm:mx-6"
    >
      <TicketCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-deep" />
      <span className="min-w-0 text-pretty">{fmt(t.billing.pass.notice, { date })}</span>
    </p>
  );
}
