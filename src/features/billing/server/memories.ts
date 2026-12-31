import 'server-only';
import type { User } from '@supabase/supabase-js';
import type { InvitationDocument, Locale } from '@/features/invitations/contracts/types';
import { hostsLine } from '@/features/invitations/lib/text';
import type { ApiResult } from '@/features/invitations/server/host-api';
import { revalidateInvitationPageById } from '@/features/invitations/server/revalidate';
import { serverEnv } from '@/lib/env';
import type { UiLocale } from '@/lib/i18n/app';
import { serviceDb } from '@/lib/supabase/server';
import {
  memoriesOffer,
  type MemoriesOffer,
  type MemoriesState,
  type MemoriesSubscription,
} from '../memories';
import { loadAccount, type AccountRecord, type AccountView } from './account';
import { alertSupport } from './alert';
import { cancelStripeSubscription, isStripe, stripeSubscription, switchStripeSubscription } from './stripe';

/**
 * Keeping an event's memories after canceling a plan (../memories.ts has the rules; the data:
 * supabase/migrations/*_memories.sql). The plan's own Stripe subscription becomes the memories' one: the
 * same card and the same day of the month, the plan runs to the end of what was paid for, and the next
 * charge is the memories' price. Once it is over they are bought on the payment page like a plan (billing.ts).
 */

const MISSING_FUNCTION = 'PGRST202';

/** null as well when the migration isn't applied yet: nothing is offered then. */
async function read<T>(fn: string, args: Record<string, unknown>): Promise<T | null> {
  const { data, error } = await serviceDb().rpc(fn, args);
  if (error?.code === MISSING_FUNCTION) return null;
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T | null;
}
async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await serviceDb().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

const amount = (s: MemoriesSubscription | null) => s && { ...s, price: Number(s.price) };

type StateRow = Omit<MemoriesState, 'events'> & {
  events: {
    id: string;
    hosts: InvitationDocument['hosts'] | null;
    locale: Locale | null;
    date: string;
    items: number;
  }[];
};

export const memoriesDb = {
  async get(userId: string): Promise<MemoriesState> {
    const row = await read<StateRow>('memories_get', { p_user_id: userId });
    if (!row) return { subscription: null, canceledAt: null, events: [] };
    return {
      subscription: amount(row.subscription),
      canceledAt: row.canceledAt,
      events: row.events.map(({ hosts, locale, ...e }) => ({
        ...e,
        title: hosts ? hostsLine(hosts, locale ?? 'he') : '',
      })),
    };
  },
  bySubscription: async (provider: string, subscriptionId: string) =>
    amount(
      await read<MemoriesSubscription>('memories_by_subscription', {
        p_provider: provider,
        p_subscription_id: subscriptionId,
      }),
    ),
  start: (p: {
    eventId: string;
    userId: string;
    provider: string;
    subscriptionId: string;
    price: number;
    renewsAt: string;
    /** the plan whose charge became this one stays until then */
    planEnds: string | null;
  }) =>
    rpc<boolean>('memories_start', {
      p_event_id: p.eventId,
      p_user_id: p.userId,
      p_provider: p.provider,
      p_subscription_id: p.subscriptionId,
      p_price: p.price,
      p_renews_at: p.renewsAt,
      p_plan_ends: p.planEnds,
    }),
  charge: (p: {
    eventId: string;
    provider: string;
    subscriptionId: string;
    paid: boolean;
    amount: number;
    renewsAt: string | null;
    payload: unknown;
  }) =>
    rpc<boolean>('memories_charge', {
      p_event_id: p.eventId,
      p_provider: p.provider,
      p_subscription_id: p.subscriptionId,
      p_paid: p.paid,
      p_amount: p.amount,
      p_renews_at: p.renewsAt,
      p_payload: p.payload ?? {},
    }),
  cancel: (provider: string, subscriptionId: string) =>
    rpc<boolean>('memories_cancel', { p_provider: provider, p_subscription_id: subscriptionId }),
};

const ok = (body: Record<string, unknown>): ApiResult => ({ status: 200, body: { ok: true, ...body } });
const fail = (status: number, code: string): ApiResult => ({ status, body: { ok: false, code } });

export const memoriesPrice = () => serverEnv().INVITES_PRICE_MEMORIES;

/** The Stripe environment the account is charged in: its plan's, or its memories'. */
export async function stripeProviderOf(
  account: Pick<AccountView, 'userId' | 'billingProvider'>,
): Promise<string | null> {
  if (isStripe(account.billingProvider)) return account.billingProvider;
  return (await memoriesDb.get(account.userId)).subscription?.provider ?? account.billingProvider;
}

/** What the account can be offered now. `canBuy`: the payment page can sell them (Stripe, or the test one). */
export async function offerFor(account: AccountRecord & Pick<AccountView, 'effective'>, canBuy: boolean) {
  const state = await memoriesDb.get(account.userId);
  return { state, offer: memoriesOffer(account, state, { price: memoriesPrice(), canBuy }) };
}

export interface MemoriesView {
  price: number;
  /** `firstCharge`: switch — nothing is paid before then */
  offer: (Pick<MemoriesOffer, 'how' | 'events'> & { firstCharge: string | null }) | null;
  subscription: Pick<MemoriesSubscription, 'price' | 'status' | 'renewsAt'> | null;
}

/** The billing screen's part. Never throws: without it the screen still works. */
export async function memoriesView(
  account: AccountRecord & Pick<AccountView, 'effective'>,
  canBuy: boolean,
): Promise<MemoriesView> {
  const price = memoriesPrice();
  try {
    const { state, offer } = await offerFor(account, canBuy);
    const s = state.subscription;
    return {
      price,
      offer: offer && {
        how: offer.how,
        events: offer.events,
        firstCharge: offer.charge && (offer.charge.ofPlan ? account.planRenewsAt : (s?.renewsAt ?? null)),
      },
      // canceled because a plan was bought again: the plan has it all, nothing to say
      subscription:
        s?.live &&
        (s.status !== 'canceled' || account.effective === 'free' || account.planStatus === 'canceled')
          ? { price: s.price, status: s.status, renewsAt: s.renewsAt }
          : null,
    };
  } catch (err) {
    console.error('[billing] memories', err);
    return { price, offer: null, subscription: null };
  }
}

/**
 * POST /api/billing/memories — the running monthly charge becomes the memories' one. Nothing is paid
 * today. 409 `needs_checkout`: it is over (in Stripe, too), and they are bought on the payment page.
 */
export async function keepMemories(user: Pick<User, 'id' | 'email'>, locale: UiLocale): Promise<ApiResult> {
  const account = await loadAccount(user);
  const { state, offer } = await offerFor(account, true);
  if (!offer) return fail(409, 'not_offered');
  if (!offer.charge) return fail(409, 'needs_checkout');
  const { provider, subscriptionId, ofPlan } = offer.charge;
  const price = memoriesPrice();
  let renewsAt = ofPlan ? account.planRenewsAt : (state.subscription?.renewsAt ?? null);
  if (isStripe(provider)) {
    try {
      const sub = await stripeSubscription(provider, subscriptionId);
      if (sub.status !== 'active' && sub.status !== 'trialing') return fail(409, 'needs_checkout');
      const switched = await switchStripeSubscription(provider, sub, 'memories', price, locale);
      renewsAt = switched.periodEnd ?? renewsAt;
    } catch (err) {
      console.error('[billing] switching to the memories', err);
      return fail(503, 'provider_unavailable');
    }
  }
  try {
    if (!renewsAt) throw new Error('no renewal date');
    await memoriesDb.start({
      eventId: `memories:${subscriptionId}:${Date.now()}`,
      userId: user.id,
      provider,
      subscriptionId,
      price,
      renewsAt,
      planEnds: ofPlan ? renewsAt : null,
    });
  } catch (err) {
    await alertSupport('The memories’ price is set in Stripe but was not recorded', {
      userId: user.id,
      subscription: subscriptionId,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
  return ok({ renewsAt });
}

/**
 * The memories were paid for on the payment page (safe to run again: applied once). Another monthly
 * charge for them, from a second payment page paid at the same time, stops.
 */
export async function startBoughtMemories(p: {
  checkoutId: string;
  userId: string;
  provider: string;
  subscriptionId: string;
  price: number;
  renewsAt: string;
}): Promise<void> {
  const before = await memoriesDb.get(p.userId);
  const started = await memoriesDb.start({ ...p, eventId: `memories:${p.checkoutId}`, planEnds: null });
  if (!started) return;
  const old = before.subscription;
  if (old && old.status !== 'canceled' && old.subscriptionId !== p.subscriptionId && isStripe(old.provider))
    await cancelStripeSubscription(old.provider, old.subscriptionId, true).catch(() =>
      alertSupport('Stop an old monthly charge in Stripe', {
        userId: p.userId,
        subscription: old.subscriptionId,
      }),
    );
  // the gallery had closed: the invitations link to it again
  for (const e of before.events)
    await revalidateInvitationPageById(e.id).catch((err) => console.error('[billing] memories page', err));
}

/** A plan was bought: it has the gallery, so the memories' own charge is over (Stripe's: billing.ts). */
export async function endMemoriesFor(userId: string): Promise<void> {
  const { subscription: s } = await memoriesDb.get(userId);
  if (s && s.status !== 'canceled') await memoriesDb.cancel(s.provider, s.subscriptionId);
}

/** POST /api/billing/memories/cancel — no more charges; open until what was paid for ends. */
export async function cancelMemories(user: Pick<User, 'id'>): Promise<ApiResult> {
  const { subscription: s } = await memoriesDb.get(user.id);
  if (!s || s.status === 'canceled') return fail(409, 'nothing_to_cancel');
  if (isStripe(s.provider)) {
    try {
      // a refused month ends now, so its charge isn't tried again
      await cancelStripeSubscription(s.provider, s.subscriptionId, s.status === 'past_due' || !s.live);
    } catch (err) {
      console.error('[billing] stripe cancel (memories)', err);
      return fail(503, 'provider_unavailable');
    }
  }
  await memoriesDb.cancel(s.provider, s.subscriptionId);
  return ok({});
}
