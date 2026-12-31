import {
  CREDIT_PACKS,
  PLAN_IDS,
  PLAN_LIMITS,
  packPriceIls,
  type CreditPack,
  type PlanId,
} from '@/features/billing/plans';
import { PACKAGE_FEATURES, PACKAGE_OF_PLAN, type Feature } from '@/features/flags/features';
import type { UiLocale } from '@/lib/i18n/app';
import { pricingEn } from './pricing.en';
import { pricingHe, type PricingDict } from './pricing.he';

export const pricingDict = (l: UiLocale): PricingDict => (l === 'en' ? pricingEn : pricingHe);

/** Shekels in the UI language; agorot only when there are any. */
export function money(locale: UiLocale, v: number): string {
  const digits = Number.isInteger(v) ? 0 : 2;
  return new Intl.NumberFormat(locale === 'he' ? 'he-IL' : 'en-GB', {
    style: 'currency',
    currency: 'ILS',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(v);
}

export type ExplainedFeature = keyof PricingDict['features'];
/** The capabilities the plan cards explain, in the order they are shown. */
const EXPLAINED: readonly ExplainedFeature[] = [
  'create',
  'edit',
  'seating_auto',
  'seating_guide',
  'live_gallery',
  'album',
  'planning',
  'analytics',
  'checkin',
  'projector',
  'auto_reel',
  'ai_photos',
];

/** Whether a plan includes a capability: the tables the server checks read. */
const includes = (plan: PlanId, f: ExplainedFeature): boolean =>
  f === 'create' || f === 'edit'
    ? PLAN_LIMITS[plan].aiTools
    : PACKAGE_FEATURES[PACKAGE_OF_PLAN[plan]].includes(f satisfies Feature);

/** The lowest plan that includes a capability. */
export const planWith = (f: ExplainedFeature): PlanId => PLAN_IDS.find((p) => includes(p, f)) ?? 'business';

/** The capabilities a plan adds to the one before it. */
export const addedBy = (plan: PlanId): ExplainedFeature[] => EXPLAINED.filter((f) => planWith(f) === plan);

/**
 * The lowest price for one digital invitation on the Israeli sites that charge for it, in shekels,
 * checked 2026-12 (others give a basic one for free, as the note under the table says). Check again
 * before changing `date` in the dictionaries. No service is named on the site.
 */
export const OTHERS_INVITATION_FROM = 49;

export type CompareRow = keyof PricingDict['compare']['rows'];
/** The plan named beside a row: the invitation itself is free; replies (unless `freeRsvp`: INVITES_FREE_RSVP) and seating (the cards tell of it with its AI) are Pro's. */
export const planOfRow = (row: CompareRow, freeRsvp = false): PlanId =>
  row === 'invitation' || (freeRsvp && row === 'rsvp')
    ? 'free'
    : row === 'rsvp' || row === 'seating'
      ? 'pro'
      : planWith(row);
/** What the others have (seven RSVP services, checked 2026-12): all of them, some, or none we found. */
export const COMPARE_ROWS: readonly { row: CompareRow; others: 'yes' | 'some' | 'none' }[] = [
  { row: 'invitation', others: 'yes' },
  { row: 'rsvp', others: 'yes' },
  { row: 'seating', others: 'yes' },
  { row: 'seating_auto', others: 'some' },
  { row: 'planning', others: 'some' },
  { row: 'create', others: 'some' },
  { row: 'live_gallery', others: 'some' },
  { row: 'checkin', others: 'some' },
  { row: 'edit', others: 'none' },
  { row: 'seating_guide', others: 'none' },
  { row: 'projector', others: 'none' },
  { row: 'auto_reel', others: 'none' },
  { row: 'ai_photos', others: 'none' },
];

/** The packs' prices, from the configuration's rate (as the billing screen sells them). */
export function packPrices(priceUsd: number, usdToIls: number): Record<CreditPack, number> {
  return Object.fromEntries(CREDIT_PACKS.map((n) => [n, packPriceIls(n, priceUsd, usdToIls)])) as Record<
    CreditPack,
    number
  >;
}
