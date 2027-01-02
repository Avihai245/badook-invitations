import { Check, Minus, Sparkles } from 'lucide-react';
import { PLAN_LIMITS, type PlanId } from '@/features/billing/plans';
import { fmt, type AppDict, type UiLocale } from '@/lib/i18n/app';
import { COMPARE_ROWS, OTHERS_INVITATION_FROM, money, planOfRow, pricingDict } from './pricing';

/**
 * Badook beside other RSVP services (home page, under the plans): the price of a digital invitation,
 * then what each side has. Our prices and plans come from the configuration and the plans' tables; the others' are
 * in pricing.ts, unnamed, with how they were checked said under the table.
 */
export function PriceCompare({
  t,
  locale,
  prices,
  freeRsvp = false,
}: {
  t: AppDict;
  locale: UiLocale;
  prices: Record<PlanId, number>;
  /** the free plan has the replies too (INVITES_FREE_RSVP) */
  freeRsvp?: boolean;
}) {
  const c = pricingDict(locale).compare;
  const names = t.site.plans.names;
  const number = (v: number) => new Intl.NumberFormat(locale === 'he' ? 'he-IL' : 'en-GB').format(v);
  return (
    <div data-testid="price-compare" className="overflow-hidden rounded-[22px] border border-line bg-surface">
      <div className="p-5 sm:p-7">
        <p className="text-center text-[15px] font-semibold text-balance">{c.product}</p>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-[16px] bg-brand-strong p-5 text-center text-white">
            <dt className="text-[14px] font-semibold">{c.ours}</dt>
            <dd>
              <span className="mt-1 block font-display text-[44px] leading-tight font-bold">{c.free}</span>
              <span className="mt-1 block text-[13px]">
                {fmt(freeRsvp ? c.oursNoteRsvp : c.oursNote, {
                  guests: number(PLAN_LIMITS.free.guestsPerInvitation),
                })}
              </span>
            </dd>
          </div>
          <div className="rounded-[16px] border border-line bg-canvas p-5 text-center">
            <dt className="text-[14px] font-semibold text-muted">{c.others}</dt>
            <dd>
              <span className="mt-1 block font-display text-[32px] leading-[55px] font-bold text-muted">
                {fmt(c.from, { price: money(locale, OTHERS_INVITATION_FROM) })}
              </span>
              <span className="mt-1 block text-[13px] text-muted">{c.othersNote}</span>
            </dd>
          </div>
        </dl>
      </div>
      <table className="w-full table-fixed border-collapse text-[14px] sm:text-[15px]">
        <caption className="sr-only">{c.caption}</caption>
        <thead>
          <tr className="border-y border-line">
            <th scope="col" className="w-[44%] px-4 py-3 text-start font-semibold text-muted sm:px-7">
              {c.feature}
            </th>
            <th scope="col" className="bg-brand-soft px-2 py-3 text-center font-bold text-brand-deep">
              Badook
            </th>
            <th scope="col" className="px-2 py-3 text-center font-semibold text-muted">
              {c.othersColumn}
            </th>
          </tr>
        </thead>
        <tbody>
          {COMPARE_ROWS.map(({ row, others }) => (
            <tr key={row} className="border-b border-line">
              <th scope="row" className="px-4 py-3 text-start font-medium sm:px-7">
                {c.rows[row]}
                {others === 'none' ? (
                  <span className="mt-1 flex w-fit items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-[12px] font-bold text-brand-deep sm:ms-2 sm:mt-0 sm:inline-flex">
                    <Sparkles aria-hidden className="size-3" />
                    {c.only}
                  </span>
                ) : null}
              </th>
              <td className="bg-brand-soft px-2 py-3 text-center font-semibold text-brand-deep">
                <span className="inline-flex flex-col items-center gap-1 sm:flex-row sm:gap-1.5">
                  <Check aria-hidden className="size-4 shrink-0" strokeWidth={3} />
                  {names[planOfRow(row, freeRsvp)]}
                </span>
              </td>
              <td className="px-2 py-3 text-center text-muted">
                <span className="inline-flex flex-col items-center gap-1 sm:flex-row sm:gap-1.5">
                  {others === 'yes' ? (
                    <Check aria-hidden className="size-4 shrink-0" />
                  ) : others === 'none' ? (
                    <Minus aria-hidden className="size-4 shrink-0" />
                  ) : null}
                  {/* a dash on screen; in words for a screen reader */}
                  <span className={others === 'none' ? 'sr-only' : undefined}>{c.has[others]}</span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-4 py-4 text-[13px] text-pretty text-muted sm:px-7">
        {fmt(c.note, {
          date: c.date,
          pro: money(locale, prices.pro),
          business: money(locale, prices.business),
        })}
      </p>
    </div>
  );
}
