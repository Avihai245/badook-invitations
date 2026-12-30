/**
 * The three plans (SaaS): what each allows. Prices come from the server's configuration
 * (INVITES_PRICE_PRO / INVITES_PRICE_BUSINESS, shekels a month incl. VAT); limits live here.
 * Isomorphic — the pricing page, the billing screen and every server check read the same table.
 */
export const PLAN_IDS = ['free', 'pro', 'business'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export interface PlanLimits {
  /** invitations not archived at the same time; null = unlimited */
  activeInvitations: number | null;
  /** rows in one invitation's guest list */
  guestsPerInvitation: number;
  /** templates marked premium can be published */
  premiumTemplates: boolean;
  /** the "made with Badook" line can be turned off */
  removeBranding: boolean;
  /** WhatsApp messages included each month (credits) */
  monthlyCredits: number;
  prioritySupport: boolean;
  /**
   * the AI that costs us on every use: the smart agent, "quick create with AI" and "write what to change"
   * in the editor. Without it their entries stay, and open the upgrade pitch (billing/AiUpsell)
   */
  aiTools: boolean;
}

export const PLAN_LIMITS: Record<PlanId, PlanLimits> = {
  free: {
    activeInvitations: 1,
    guestsPerInvitation: 150,
    premiumTemplates: false,
    removeBranding: false,
    monthlyCredits: 0,
    prioritySupport: false,
    aiTools: false,
  },
  pro: {
    activeInvitations: 5,
    guestsPerInvitation: 1000,
    premiumTemplates: true,
    removeBranding: true,
    monthlyCredits: 50,
    prioritySupport: false,
    aiTools: true,
  },
  business: {
    activeInvitations: null,
    guestsPerInvitation: 5000,
    premiumTemplates: true,
    removeBranding: true,
    monthlyCredits: 300,
    prioritySupport: true,
    aiTools: true,
  },
};

/** Guests in one event with a venue's gift in force (a plan that allows more keeps its own number). */
export const GIFT_GUESTS = 300;

/**
 * An event's limits: its owner's plan, raised by the gift from a venue in Badook Events while it is in
 * force (flags/features.ts GIFT_FEATURES) — 300 guests and every design; the "made with Badook" line,
 * messages and the AI tools stay the plan's — and by the package bought for it (EVENT_PASS): Pro's.
 */
export function eventLimits(limits: PlanLimits, gift: boolean, pass = false): PlanLimits {
  const guests = Math.max(
    limits.guestsPerInvitation,
    gift ? GIFT_GUESTS : 0,
    pass ? PLAN_LIMITS.pro.guestsPerInvitation : 0,
  );
  return {
    ...limits,
    guestsPerInvitation: guests,
    premiumTemplates: limits.premiumTemplates || gift || pass,
    removeBranding: limits.removeBranding || pass,
    aiTools: limits.aiTools || pass,
  };
}

/**
 * The package for one event: paid once, it opens everything Pro has for that event alone, until this many
 * days after it, with these messages (once). server/event-pass.ts, *_event_passes.sql.
 */
export const EVENT_PASS = { credits: 300, daysAfter: 30, maxMonths: 18 } as const;

/** The account's limits with room for one more active event for each that has a package of its own. */
export const limitsWithPasses = (limits: PlanLimits, passes: number): PlanLimits =>
  limits.activeInvitations === null || !passes
    ? limits
    : { ...limits, activeInvitations: limits.activeInvitations + passes };

export const planRank = (p: PlanId) => PLAN_IDS.indexOf(p);
export const isPlanId = (v: unknown): v is PlanId => PLAN_IDS.includes(v as PlanId);

/** WhatsApp message packs (credits) sold one-off, besides a plan's monthly credits. */
export const CREDIT_PACKS = [100, 300, 1000] as const;
export type CreditPack = (typeof CREDIT_PACKS)[number];

export interface AccountPlanState {
  plan: PlanId;
  planStatus: 'active' | 'trialing' | 'past_due' | 'canceled';
  planRenewsAt: string | null;
  /** who charges for the plan: 'payplus', 'test' — or 'gift' (the Badook team gave it, until planRenewsAt) */
  billingProvider?: string | null;
}

/** A plan the Badook team gave as a gift: no charge, no renewal, it ends by itself (admin console). */
export const GIFT_PROVIDER = 'gift';

const DAY = 86_400_000;
/** How long a paid plan stays after a renewal that never came (a failed charge, a lost notice). */
export const RENEWAL_GRACE_DAYS = 14;

/**
 * The plan in force now: a canceled subscription keeps its plan until the end of the paid period; a
 * gift from the team lasts until its date (no grace: nothing was going to renew it); a renewal that
 * never came keeps it for a two-week grace; the platform's admins always have the top plan.
 * (supabase/migrations/*_admin_core.sql admin_effective_plan: the same rules, for the console.)
 */
export function effectivePlan(state: AccountPlanState, now: number, admin = false): PlanId {
  if (admin) return 'business';
  if (state.plan === 'free') return 'free';
  const renews = state.planRenewsAt ? Date.parse(state.planRenewsAt) : null;
  if (state.planStatus === 'canceled' || state.billingProvider === GIFT_PROVIDER)
    return renews && renews > now ? state.plan : 'free';
  if (renews && renews + RENEWAL_GRACE_DAYS * DAY < now) return 'free';
  return state.plan;
}

/**
 * A discount on the account's plans, granted by the partner that opened it (Badook Events, through its
 * API): a percentage off the monthly price of a plan bought while it is in force. A plan bought with it
 * keeps renewing at that price. Message packs are sold at cost: never discounted.
 */
export interface PlanDiscount {
  /** 1–90 */
  percent: number;
  /** the last moment a purchase gets it; null: no end */
  until: string | null;
  note: string | null;
  /** who granted it ('partner:badook-events') */
  source: string;
}

/** The highest discount a partner may grant (a plan is never given away through a discount). */
export const MAX_DISCOUNT_PERCENT = 90;

/** Whether a purchase now gets the discount: it has no end, or its end hasn't come. */
export function discountActive(d: PlanDiscount | null | undefined, now: number): d is PlanDiscount {
  return !!d && (!d.until || Date.parse(d.until) > now);
}

/** A plan's monthly price with `percent` off, to the agora. */
export function discountedPrice(price: number, percent: number): number {
  // toFixed: 49.9 × 80 is 3992.0000000000005 agorot, not more
  return Math.round(Number((price * (100 - percent)).toFixed(6))) / 100;
}

/**
 * The products sold: the two paid plans (monthly), the memories of an event that has been (monthly, only to
 * a host who canceled a plan after it: server/memories.ts), the package for one event (once: EVENT_PASS) and
 * the message packs (once).
 */
export const PRODUCTS = [
  'pro',
  'business',
  'memories',
  'event',
  'credits_100',
  'credits_300',
  'credits_1000',
] as const;
export type Product = (typeof PRODUCTS)[number];
export const isProduct = (v: unknown): v is Product => PRODUCTS.includes(v as Product);
export const packOf = (p: Product): CreditPack | null =>
  p.startsWith('credits_') ? (Number(p.slice(8)) as CreditPack) : null;

/** Israeli VAT (מע״מ), 18% since 2025-01-01: every price shown and charged includes it. */
export const VAT_RATE = 0.18;

/**
 * The price of one WhatsApp message in shekels, VAT included: what Meta charges us for it (its
 * marketing-message rate in USD) × the dollar rate × (1 + VAT), rounded up to the agora — so what is
 * left after VAT still covers Meta's charge.
 *
 * The rate (INVITES_WHATSAPP_PRICE_USD, default 0.0353): Meta's rate card for the WhatsApp Business
 * Platform, a marketing message to an Israeli number, per delivered message — US$0.0353 since the
 * per-message pricing of 2025-07-01, unchanged as of 2026-09
 * (developers.facebook.com/documentation/business-messaging/whatsapp/pricing). Check it again when
 * Meta publishes a new rate card; the dollar rate is INVITES_USD_TO_ILS.
 */
export function messagePriceIls(priceUsd: number, usdToIls: number): number {
  // toFixed: 15.000000000000002 agorot is 15, not 16
  return Math.ceil(Number((priceUsd * usdToIls * (1 + VAT_RATE) * 100).toFixed(6))) / 100;
}

/** A credit pack's price in shekels (VAT included): messages × the per-message price, to the agora. */
export function packPriceIls(count: number, priceUsd: number, usdToIls: number): number {
  return Math.round(count * messagePriceIls(priceUsd, usdToIls) * 100) / 100;
}
