import { Check, ChevronDown, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';
import { Button } from '@/components/app/Button';
import { cn } from '@/components/app/utils';
import { EVENT_PASS, PLAN_IDS, PLAN_LIMITS, type PlanId } from '@/features/billing/plans';
import { PACKAGE_FEATURES, PACKAGE_OF_PLAN, type Feature } from '@/features/flags/features';
import { fmt, plural, type AppDict, type UiLocale } from '@/lib/i18n/app';
import { addedBy, money, pricingDict } from './pricing';

/** A plan's sizes and basics, in words, from PLAN_LIMITS (the same table every server check reads). */
export function planLines(t: AppDict, locale: UiLocale, plan: PlanId): string[] {
  const p = t.site.plans.limits;
  const l = PLAN_LIMITS[plan];
  const n = (v: number) => new Intl.NumberFormat(locale === 'he' ? 'he-IL' : 'en-GB').format(v);
  const has = (f: Feature) => PACKAGE_FEATURES[PACKAGE_OF_PLAN[plan]].includes(f);
  return [
    l.activeInvitations === null
      ? p.unlimited
      : plural(locale, p.invitations, l.activeInvitations, { n: n(l.activeInvitations) }),
    fmt(p.guests, { n: n(l.guestsPerInvitation) }),
    p.links,
    ...(has('rsvp') ? [p.rsvp] : []),
    l.monthlyCredits ? fmt(p.credits, { n: n(l.monthlyCredits) }) : p.noCredits,
    l.premiumTemplates ? p.premium : p.basic,
    ...(plan === 'free' ? [p.photos] : []),
    ...(l.removeBranding ? [p.branding] : []),
    ...(l.prioritySupport ? [p.priority] : []),
  ];
}

/** What the package for one event includes, in words (EVENT_PASS, and Pro's own numbers). */
export function passLines(t: AppDict, locale: UiLocale): string[] {
  const l = t.billing.pass.lines;
  const n = (v: number) => new Intl.NumberFormat(locale === 'he' ? 'he-IL' : 'en-GB').format(v);
  return [
    l.once,
    fmt(l.guests, { n: n(PLAN_LIMITS.pro.guestsPerInvitation) }),
    fmt(l.credits, { n: n(EVENT_PASS.credits) }),
    l.rsvp,
    l.premium,
    l.tools,
    l.ai,
    fmt(l.until, { days: n(EVENT_PASS.daysAfter) }),
  ];
}

/** The package for one event, as a card beside the plans: right after Free, and the one marked. */
function PassCard({
  t,
  locale,
  price,
  action,
  compact,
}: {
  t: AppDict;
  locale: UiLocale;
  price: number;
  action?: ReactNode;
  compact: boolean;
}) {
  const s = t.billing.pass;
  const cta = action ?? (
    <Button asChild fullWidth>
      <Link href="/signup">{s.cta}</Link>
    </Button>
  );
  return (
    <li
      data-plan="event"
      className={cn(
        'site-lift relative flex flex-col border border-brand bg-surface shadow-[0_24px_50px_-24px_rgba(122,82,48,0.5)]',
        compact ? 'rounded-[18px] p-4' : 'rounded-[22px] p-6',
      )}
    >
      <h3 className={cn('font-bold', compact ? 'text-[16px]' : 'text-[18px]')}>{s.name}</h3>
      <p className={cn('text-muted', compact ? 'mt-0.5 text-[13px]' : 'mt-1 text-[14px]')}>{s.blurb}</p>
      <p className={cn('flex items-baseline gap-1.5', compact ? 'mt-2.5' : 'mt-5')}>
        <span
          className={cn(
            'font-display leading-none font-bold tracking-tight',
            compact ? 'text-[28px]' : 'text-[40px]',
          )}
        >
          {money(locale, price)}
        </span>
        <span className="text-[14px] text-muted">{s.once}</span>
      </p>
      {compact ? <div className="mt-3 min-h-10">{cta}</div> : null}
      <p className={cn('font-bold', compact ? 'mt-3 text-[13px]' : 'mt-6 text-[14px]')}>{s.plus}</p>
      <ul
        className={cn(
          'flex flex-1 flex-col',
          compact ? 'mt-2 gap-1.5 text-[13px]' : 'mt-3 gap-2.5 text-[14px]',
        )}
      >
        {passLines(t, locale).map((line) => (
          <li key={line} className="flex items-start gap-2.5">
            <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={2.5} />
            {line}
          </li>
        ))}
      </ul>
      {compact ? null : <div className="mt-7">{cta}</div>}
    </li>
  );
}

/**
 * The three plans side by side (home page, billing screen): price a month, who it is for, what it
 * includes — a paid plan says what it adds to the one before it, each capability with a plain line on
 * what it does — and an action — `action(plan)` decides what the button does where the cards are shown.
 * `listPrices`: the prices before the account's discount, shown struck through where they differ.
 * `compact` (the billing screen): smaller cards with the action right under the price, so prices and
 * buttons are on screen without scrolling; what each capability does opens on a click.
 * `pass`: the package for one event, after Free, where it is sold (null: it isn't).
 */
export function PlanCards({
  t,
  locale,
  prices,
  listPrices,
  current,
  action,
  pass = null,
  compact = false,
}: {
  t: AppDict;
  locale: UiLocale;
  prices: Record<PlanId, number>;
  listPrices?: Record<PlanId, number>;
  current?: PlanId;
  action?: (plan: PlanId) => ReactNode;
  pass?: { price: number; action?: ReactNode } | null;
  compact?: boolean;
}) {
  const p = t.site.plans;
  const x = pricingDict(locale);
  return (
    <ul
      data-clarity-unmask="true"
      className={cn(
        'grid',
        pass ? 'md:grid-cols-2 xl:grid-cols-4' : 'md:grid-cols-3',
        compact ? 'gap-4' : 'gap-5',
      )}
    >
      {PLAN_IDS.map((plan) => {
        const popular = plan === 'pro' && !pass;
        const before = PLAN_IDS[PLAN_IDS.indexOf(plan) - 1];
        const had = before ? planLines(t, locale, before) : [];
        const lines = planLines(t, locale, plan).filter((line) => !had.includes(line));
        const cta =
          current === plan ? (
            <p
              className={cn(
                'rounded-btn bg-brand-soft text-center text-[14px] font-semibold text-brand-deep',
                compact ? 'py-2' : 'py-2.5',
              )}
            >
              {p.current}
            </p>
          ) : action ? (
            action(plan)
          ) : (
            <Button asChild fullWidth variant={popular ? 'primary' : 'secondary'}>
              <Link href={plan === 'free' ? '/signup' : `/signup?plan=${plan}`}>{p.cta[plan]}</Link>
            </Button>
          );
        return (
          <Fragment key={plan}>
            <li
              data-plan={plan}
              className={cn(
                'site-lift relative flex flex-col border bg-surface',
                compact ? 'rounded-[18px] p-4' : 'rounded-[22px] p-6',
                popular ? 'border-brand shadow-[0_24px_50px_-24px_rgba(122,82,48,0.5)]' : 'border-line',
              )}
            >
              {popular ? (
                <span className="absolute -top-3 start-6 inline-flex items-center gap-1 rounded-full bg-brand-strong px-3 py-1 text-[12px] font-bold text-white">
                  <Sparkles aria-hidden className="size-3.5" />
                  {p.popular}
                </span>
              ) : null}
              <h3 className={cn('font-bold', compact ? 'text-[16px]' : 'text-[18px]')}>{p.names[plan]}</h3>
              <p className={cn('text-muted', compact ? 'mt-0.5 text-[13px]' : 'mt-1 text-[14px]')}>
                {p.blurbs[plan]}
              </p>
              <p className={cn('flex items-baseline gap-1.5', compact ? 'mt-2.5' : 'mt-5')}>
                <span
                  className={cn(
                    'font-display leading-none font-bold tracking-tight',
                    compact ? 'text-[28px]' : 'text-[40px]',
                  )}
                >
                  {prices[plan] ? money(locale, prices[plan]) : p.freePrice}
                </span>
                {prices[plan] ? <span className="text-[14px] text-muted">{p.perMonth}</span> : null}
              </p>
              {listPrices && listPrices[plan] > prices[plan] ? (
                <p className="mt-1.5 text-[14px] text-muted" data-testid="list-price">
                  <s aria-hidden>{money(locale, listPrices[plan])}</s>
                  <span className="sr-only">
                    {fmt(t.billing.discount.listPrice, { price: money(locale, listPrices[plan]) })}
                  </span>
                </p>
              ) : null}
              {/* min-h: the lists start on one line also where a plan has no button */}
              {compact ? <div className="mt-3 min-h-10">{cta}</div> : null}
              {plan === 'free' ? null : (
                <p className={cn('font-bold', compact ? 'mt-3 text-[13px]' : 'mt-6 text-[14px]')}>
                  {x.plus[plan]}
                </p>
              )}
              <ul
                className={cn(
                  'flex flex-1 flex-col',
                  compact ? 'gap-1.5 text-[13px]' : 'gap-2.5 text-[14px]',
                  compact ? (plan === 'free' ? 'mt-3' : 'mt-2') : plan === 'free' ? 'mt-6' : 'mt-3',
                )}
              >
                {lines.map((line) => (
                  <li key={line} className="flex items-start gap-2.5">
                    <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={2.5} />
                    {line}
                  </li>
                ))}
                {addedBy(plan).map((f) => (
                  <li key={f} className="flex items-start gap-2.5">
                    <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={2.5} />
                    {compact ? (
                      <details className="group min-w-0 flex-1">
                        <summary className="flex cursor-pointer list-none items-center gap-1 rounded-[4px] hover:text-brand-deep [&::-webkit-details-marker]:hidden">
                          {x.features[f].title}
                          <ChevronDown
                            aria-hidden
                            className="size-3.5 shrink-0 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
                          />
                        </summary>
                        <p className="mt-0.5 text-[12.5px] text-pretty text-muted">{x.features[f].body}</p>
                      </details>
                    ) : (
                      <span>
                        <span className="block font-semibold">{x.features[f].title}</span>
                        <span className="block text-[13px] text-pretty text-muted">{x.features[f].body}</span>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {compact ? null : <div className="mt-7">{cta}</div>}
            </li>
            {plan === 'free' && pass ? <PassCard t={t} locale={locale} compact={compact} {...pass} /> : null}
          </Fragment>
        );
      })}
    </ul>
  );
}
