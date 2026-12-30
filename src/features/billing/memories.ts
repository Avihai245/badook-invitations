import { GIFT_PROVIDER, type PlanId } from './plans';

/**
 * Keeping the memories of an event: a host who cancels a paid plan after their event is offered to keep the
 * event's gallery and album open to the guests, for a small monthly price, instead of them closing with the
 * plan. Offered only then: with a plan to cancel, or one canceled, and only when an event had already been
 * by the time it was canceled. The rules, isomorphic and pure; server/memories.ts does it.
 */

/** An event that has been, with something in its gallery. */
export interface MemoriesEvent {
  id: string;
  title: string;
  /** YYYY-MM-DD */
  date: string;
  items: number;
}

export interface MemoriesSubscription {
  userId: string;
  provider: string;
  subscriptionId: string;
  /** shekels a month, as agreed to */
  price: number;
  status: 'active' | 'past_due' | 'canceled';
  /** the next charge; canceled: the end of what was paid for */
  renewsAt: string;
  /** the gallery is open because of it (canceled: until renewsAt; else 14 days past a missed charge) */
  live: boolean;
}

export interface MemoriesState {
  subscription: MemoriesSubscription | null;
  /** when the account's plan was last canceled */
  canceledAt: string | null;
  events: MemoriesEvent[];
}

export interface MemoriesOffer {
  /**
   * switch: a monthly charge is still running, or paid to its period's end — it becomes the memories' one,
   * with nothing to pay today; checkout: it is over, so they are bought on the payment page
   */
  how: 'switch' | 'checkout';
  /** switch: the monthly charge that becomes the memories', and whether it is the plan's */
  charge: { provider: string; subscriptionId: string; ofPlan: boolean } | null;
  events: MemoriesEvent[];
}

interface OfferAccount {
  plan: PlanId;
  /** the plan in force */
  effective: PlanId;
  planStatus: 'active' | 'trialing' | 'past_due' | 'canceled';
  billingProvider: string | null;
  billingSubscriptionId: string | null;
}

const israelDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
/** The providers whose monthly charge can become the memories' one. */
const canSwitch = (provider: string | null) =>
  provider === 'stripe' || provider === 'stripe_test' || provider === 'test';

export function memoriesOffer(
  account: OfferAccount,
  state: MemoriesState,
  { price, canBuy }: { price: number; canBuy: boolean },
): MemoriesOffer | null {
  const { subscription: kept, canceledAt } = state;
  if (!(price > 0) || account.plan === 'free' || account.billingProvider === GIFT_PROVIDER) return null;
  if (kept?.live && kept.status !== 'canceled') return null;
  const canceled = account.planStatus === 'canceled';
  // a refused monthly charge: canceling ends the plan at once, and then they can be bought
  if (account.planStatus === 'past_due') return null;
  // a plan that ran out without being canceled
  if (!canceled && account.effective === 'free') return null;
  const events = canceled
    ? state.events.filter((e) => canceledAt !== null && e.date < israelDay(canceledAt))
    : state.events;
  if (!events.length) return null;
  if (account.effective !== 'free' && account.billingSubscriptionId && canSwitch(account.billingProvider))
    return {
      how: 'switch',
      charge: {
        provider: account.billingProvider!,
        subscriptionId: account.billingSubscriptionId,
        ofPlan: true,
      },
      events,
    };
  // the memories themselves were canceled, and what was paid for hasn't ended
  if (kept?.live && canSwitch(kept.provider))
    return {
      how: 'switch',
      charge: { provider: kept.provider, subscriptionId: kept.subscriptionId, ofPlan: false },
      events,
    };
  return canceled && canBuy ? { how: 'checkout', charge: null, events } : null;
}
