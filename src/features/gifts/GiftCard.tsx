import { Check, Gift } from 'lucide-react';
import type { ReactNode } from 'react';
import { fmt } from '@/lib/i18n/app';
import type { GiftText } from './text';

/** The gift's card: who it is from, a title, a line, and what the page adds under them. */
export function GiftCard({
  g,
  venue,
  title,
  body,
  children,
}: {
  g: GiftText;
  venue: string | null;
  title: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <section
      data-testid="gift-card"
      className="mx-auto flex w-full max-w-[560px] flex-col gap-5 rounded-[22px] border border-line bg-surface p-6 shadow-md sm:p-9"
    >
      {venue ? (
        <p className="inline-flex max-w-full items-center gap-2 self-start rounded-full border border-brand-line bg-brand-soft px-3.5 py-1.5 text-[14px] font-semibold text-brand-deep">
          <Gift aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 break-words">{fmt(g.from, { venue })}</span>
        </p>
      ) : null}
      <div>
        <h1 className="font-display text-[30px] leading-tight font-bold text-balance sm:text-[38px]">
          {title}
        </h1>
        <p className="mt-3 text-[16px] text-pretty text-muted">{body}</p>
      </div>
      {children}
    </section>
  );
}

export function GiftItems({ g }: { g: GiftText }) {
  return (
    <div>
      <h2 className="text-[15px] font-bold">{g.included}</h2>
      <ul className="mt-2.5 flex flex-col gap-2 text-[15px]">
        {g.items.map((item) => (
          <li key={item} className="flex items-start gap-2.5">
            <Check aria-hidden className="mt-1 size-4 shrink-0 text-brand-deep" />
            {item}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[14px] text-muted">{g.terms}</p>
    </div>
  );
}
