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
 * What the other services publish, checked 2026-12 on the websites of seven Israeli RSVP services.
 * `eventPrice`: the lowest and the highest price for COMPARED_EVENT, automatic WhatsApp, no phone calls
 * required. Check again before changing `date` in the dictionaries. No service is named on the site.
 */
export const OTHERS_EVENT_PRICE = { low: 196, high: 479 } as const;
/** An invitation and two reminders to each phone number. */
export const COMPARED_EVENT = { phones: 200, messagesEach: 3 } as const;

export type CompareRow = keyof PricingDict['compare']['rows'];
/** The plan named beside a row: replies and seating (the cards tell of it with its AI) are Pro's. */
export const planOfRow = (row: CompareRow): PlanId =>
  row === 'rsvp' || row === 'seating' ? 'pro' : planWith(row);
/** What the others have: all of them, some, or none that we found. */
export const COMPARE_ROWS: readonly { row: CompareRow; others: 'yes' | 'some' | 'none' }[] = [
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

/** The cheapest way to buy at least `messages`, in shekels. */
export function cheapestPacks(messages: number, prices: Record<CreditPack, number>): number {
  const step = CREDIT_PACKS[0];
  const steps = Math.ceil(Math.max(0, messages) / step);
  const best = [0];
  for (let i = 1; i <= steps; i++)
    best[i] = Math.min(...CREDIT_PACKS.map((n) => (best[Math.max(0, i - n / step)] ?? 0) + prices[n]));
  return Math.round((best[steps] ?? 0) * 100) / 100;
}

/** What COMPARED_EVENT costs here: one month of Pro, and packs for what its monthly messages don't cover. */
export function ourEventPrice(proPrice: number, prices: Record<CreditPack, number>) {
  const messages = COMPARED_EVENT.phones * COMPARED_EVENT.messagesEach;
  const packs = cheapestPacks(messages - PLAN_LIMITS.pro.monthlyCredits, prices);
  return { messages, packs, total: Math.round((proPrice + packs) * 100) / 100 };
}
