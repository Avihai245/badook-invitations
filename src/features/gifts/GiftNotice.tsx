import { Gift } from 'lucide-react';
import type { EventGift } from '@/features/flags/server';
import { fmt, type UiLocale } from '@/lib/i18n/app';
import { giftText } from './text';

/** The line on the event's home while a venue's gift is in force: who gave it, what is open, until when. */
export function GiftNotice({ gift, locale }: { gift: EventGift; locale: UiLocale }) {
  // `until` is the midnight after the last day
  const lastDay = new Intl.DateTimeFormat(locale === 'he' ? 'he-IL' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jerusalem',
  }).format(new Date(Date.parse(gift.until) - 1));
  return (
    <p
      data-testid="gift-notice"
      className="mx-4 mt-4 flex items-start gap-2.5 rounded-input border border-brand-line bg-brand-soft px-3.5 py-2.5 text-[14px] sm:mx-6"
    >
      <Gift aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-deep" />
      <span className="min-w-0 text-pretty">
        {fmt(giftText(locale).event, { venue: gift.venue, date: lastDay })}
      </span>
    </p>
  );
}
