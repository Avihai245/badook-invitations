import 'server-only';
import type { User } from '@supabase/supabase-js';
import { z } from 'zod';
import { adminDb } from '@/features/admin/server/db';
import type { ApiResult } from '@/features/invitations/server/host-api';
import { serverEnv } from '@/lib/env';
import type { UiLocale } from '@/lib/i18n/app';
import { requestBaseUrl } from '@/lib/request-url';
import { serviceDb } from '@/lib/supabase/server';
import {
  CREDIT_PACKS,
  EVENT_PASS,
  PLAN_LIMITS,
  discountActive,
  discountedPrice,
  isProduct,
  messagePriceIls,
  packOf,
  packPriceIls,
  type PlanDiscount,
  type PlanId,
  type Product,
} from '../plans';
import {
  accountDb,
  isAdminEmail,
  loadAccount,
  planPrices,
  type AccountView,
  type BillingPatch,
} from './account';
import { alertSupport, alertSupportThrottled } from './alert';
import {
  createPassCheckout,
  eventPassView,
  passBought,
  passEventOk,
  passPriceFor,
  type EventPassView,
} from './event-pass';
import { packsUsable } from './packs';
import {
  endMemoriesFor,
  memoriesDb,
  memoriesPrice,
  memoriesView,
  offerFor,
  startBoughtMemories,
  stripeProviderOf,
  type MemoriesView,
} from './memories';
import {
  cancelRecurring,
  confirmPayment,
  generatePaymentLink,
  payplusConfigured,
  readTransaction,
  validCallbackHash,
  type PayplusTransaction,
} from './payplus';
import {
  cancelStripeSubscription,
  isStripe,
  openStripeCheckout,
  stripeDocuments,
  openStripePortal,
  readStripeSession,
  sessionPays,
  stopStripeSubscriptions,
  stripeCustomerOf,
  stripeInvoice,
  stripeKeys,
  stripeOffered,
  stripeSubscription,
  validStripeSignature,
  type StripeProvider,
} from './stripe';

/**
 * Plans and message packs: a purchase (billing_checkouts) → the provider's payment page → its callback,
 * confirmed with the provider → the plan or the credits (checkout_complete / billing_apply, once).
 * Two providers. Stripe (Badook's shared account; for whom INVITES_STRIPE says): its own payment page,
 * and monthly charges it makes and tells us about (stripeWebhook). Otherwise PayPlus, when it is set up —
 * its own payment page, and monthly renewals that come as callbacks for the subscription.
 * INVITES_BILLING_TEST_MODE replaces both with a test page of our own (local and end-to-end tests).
 */

const ok = <T>(body: T, status = 200): ApiResult<T> => ({ status, body });
const fail = (status: number, code: string, extra: Record<string, unknown> = {}): ApiResult => ({
  status,
  body: { ok: false, code, ...extra },
});

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await serviceDb().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

export interface Checkout {
  id: string;
  userId: string;
  product: Product;
  amount: number;
  provider: string;
  providerRef: string | null;
  status: 'pending' | 'paid' | 'failed' | 'canceled';
  createdAt: string;
  completedAt: string | null;
}

/** A monthly charge of a plan, paid or failed (billing_events). */
export interface Renewal {
  /** null for renewals recorded before products were kept */
  product: Product | null;
  amount: number | null;
  status: 'paid' | 'failed';
  at: string;
}

export const checkoutDb = {
  create: (userId: string, product: Product, amount: number, provider: string) =>
    rpc<string>('checkout_create', {
      p_user_id: userId,
      p_product: product,
      p_amount: amount,
      p_provider: provider,
    }),
  attach: (id: string, ref: string) => rpc<null>('checkout_attach', { p_id: id, p_provider_ref: ref }),
  get: (id: string, userId: string | null) =>
    rpc<Checkout | null>('checkout_get', { p_id: id, p_user_id: userId }),
  complete: (
    id: string,
    status: 'paid' | 'failed' | 'canceled',
    eventId: string,
    patch: BillingPatch,
    credits: number,
    payload: unknown,
  ) =>
    rpc<{
      settled: boolean;
      userId?: string;
      product?: Product;
      /** the package for one event: its event, and whether that event already had one in force */
      invitationId?: string | null;
      duplicate?: boolean;
    }>('checkout_complete', {
      p_id: id,
      p_status: status,
      p_event_id: eventId,
      p_patch: patch,
      p_credits: credits,
      p_payload: payload ?? {},
    }),
  history: (userId: string) =>
    rpc<{
      checkouts: Checkout[];
      renewals: Renewal[];
      credits: { delta: number; reason: string; at: string }[];
    }>('billing_history', { p_user_id: userId }),
  /** purchases still waiting for the provider's notice */
  pending: (provider: string, minMinutes: number, maxDays: number) =>
    rpc<Checkout[]>('billing_pending_checkouts', {
      p_provider: provider,
      p_min_minutes: minMinutes,
      p_max_days: maxDays,
    }),
};

/**
 * Whether this buyer tries Stripe before the rest: one of the platform's owners (INVITES_ADMIN_EMAILS),
 * or an owner or admin on the console's staff list. Never throws (they pay like everyone else).
 */
async function mayTryStripe(user: Pick<User, 'id' | 'email'>): Promise<boolean> {
  if (isAdminEmail(user.email)) return true;
  try {
    const who = await adminDb.whoami(user.id, serverEnv().INVITES_ADMIN_EMAILS);
    return who?.role === 'owner' || who?.role === 'admin';
  } catch (err) {
    console.error('[billing] is the buyer an admin', err);
    return false;
  }
}

export type BillingMode = 'stripe' | 'payplus' | 'test' | 'off';
/** Where a new purchase goes. `admin`: the buyer is a platform admin, who may try Stripe before the rest. */
export async function billingMode(admin = false): Promise<BillingMode> {
  const env = serverEnv();
  // the test payment page never runs on a public address, even if the flag is left on by mistake
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(env.INVITES_PUBLIC_BASE_URL);
  if (env.INVITES_BILLING_TEST_MODE && local) return 'test';
  if (await stripeOffered(admin)) return 'stripe';
  return payplusConfigured() ? 'payplus' : 'off';
}

/**
 * What a product costs now (shekels incl. VAT): a plan with the account's discount while it is in
 * force; a message pack at its price (packs are sold at cost, never discounted).
 */
export function productPrice(
  product: Product,
  discount: PlanDiscount | null = null,
  now = Date.now(),
): number {
  const pack = packOf(product);
  if (pack) {
    const env = serverEnv();
    return packPriceIls(pack, env.INVITES_WHATSAPP_PRICE_USD, env.INVITES_USD_TO_ILS);
  }
  if (product === 'memories') return memoriesPrice();
  if (product === 'event') return serverEnv().INVITES_PRICE_EVENT;
  const price = planPrices()[product as Exclude<PlanId, 'free'>];
  return discountActive(discount, now) ? discountedPrice(price, discount.percent) : price;
}

const isPlan = (p: Product): p is 'pro' | 'business' => p === 'pro' || p === 'business';
/** Charged every month: a plan, or the memories. */
const isMonthly = (p: Product) => isPlan(p) || p === 'memories';

/** A month after `from` (the next renewal). */
export function nextRenewal(from: number): string {
  const d = new Date(from);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString();
}

// ─── buying ──────────────────────────────────────────────────────────────────────────────────────

const CheckoutSchema = z
  .strictObject({
    product: z.string().refine(isProduct),
    /** the package for one event: which */
    invitationId: z.uuid().optional(),
  })
  .refine((v) => (v.product === 'event') === !!v.invitationId);

/**
 * POST /api/billing/checkout — opens a purchase and returns the payment page's address (`url`).
 */
export async function startCheckout(
  user: Pick<User, 'id' | 'email' | 'user_metadata'>,
  raw: unknown,
  locale: UiLocale,
): Promise<ApiResult> {
  const parsed = CheckoutSchema.safeParse(raw);
  if (!parsed.success) return fail(400, 'invalid');
  const product = parsed.data.product as Product;
  const invitationId = parsed.data.invitationId ?? null;
  const staff = await mayTryStripe(user);
  const mode = await billingMode(staff);
  if (mode === 'off') return fail(503, 'not_configured');
  const account = await loadAccount(user);
  // the plan in force decides: a plan that lapsed can be bought again, and so can one whose monthly
  // charge failed (a new payment replaces it) or that was canceled
  const running = account.planStatus === 'active' || account.planStatus === 'trialing';
  if (isPlan(product) && account.effective === product && running && !account.admin)
    return fail(409, 'already');
  if (product === 'memories') {
    if (mode === 'payplus') return fail(503, 'not_configured');
    const { offer } = await offerFor(account, true);
    // only after canceling a plan, and one already
    if (!offer || account.planStatus !== 'canceled') return fail(409, 'not_offered');
  }
  if (invitationId) {
    if (passPriceFor(account, staff) === null) return fail(409, 'not_offered');
    if (!(await passEventOk(user.id, invitationId))) return fail(409, 'event_not_offered');
  }
  // messages that the plan wouldn't let them send aren't sold
  if (packOf(product) && !(await packsUsable(account))) return fail(402, 'needs_plan');
  // the partner's discount, while it is in force: the monthly charge keeps this price
  const amount = productPrice(product, account.discount);
  if (!(amount > 0)) return fail(503, 'not_configured');
  // Stripe's test environment is recorded apart from real payments
  const provider = mode === 'stripe' ? ((await stripeKeys())?.provider ?? 'stripe') : mode;
  const id = invitationId
    ? await createPassCheckout(user.id, invitationId, amount, provider)
    : await checkoutDb.create(user.id, product, amount, provider);
  if (!id) return fail(409, 'event_not_offered');
  // back to the address the host is on (their session is there)
  const base = await requestBaseUrl();
  if (mode === 'test') return ok({ ok: true, url: `${base}/app/billing/test-checkout?id=${id}` });

  const itemName = productName(product, locale);
  const customer = {
    name: account.fullName || String(user.user_metadata?.full_name ?? user.email ?? ''),
    email: user.email ?? '',
    phone: account.phone,
  };
  if (mode === 'stripe') {
    try {
      const page = await openStripeCheckout({
        ref: id,
        product,
        monthly: isMonthly(product),
        amount,
        buyer: { userId: user.id, name: customer.name, email: customer.email },
        locale,
        urls: {
          success: `${base}/app/billing?status=success&checkout=${id}`,
          cancel: `${base}/app/billing?status=cancel&checkout=${id}`,
        },
      });
      await checkoutDb.attach(id, page.id);
      return ok({ ok: true, url: page.url, amount });
    } catch (err) {
      await alertSupport('Stripe did not open a payment page', {
        checkout: id,
        product,
        error: err instanceof Error ? err.message : String(err),
      });
      return fail(503, 'provider_unavailable');
    }
  }
  const page = await generatePaymentLink({
    ref: id,
    amount,
    itemName,
    customer,
    recurring: isPlan(product),
    locale,
    urls: {
      success: `${base}/app/billing?status=success&checkout=${id}`,
      failure: `${base}/app/billing?status=failure&checkout=${id}`,
      cancel: `${base}/app/billing?status=cancel&checkout=${id}`,
      callback: `${base}/api/billing/payplus/callback`,
    },
  });
  await checkoutDb.attach(id, page.pageRequestUid);
  return ok({ ok: true, url: page.url });
}

/** What a purchase is called on the payment form and in the provider's records. */
function productName(product: Product, locale: UiLocale): string {
  const t =
    locale === 'en'
      ? { plan: 'Badook plan', credits: 'WhatsApp messages', event: 'Badook package for one event' }
      : { plan: 'חבילת Badook', credits: 'הודעות וואטסאפ', event: 'חבילת Badook לאירוע אחד' };
  if (product === 'event') return t.event;
  const pack = packOf(product);
  return pack ? `${t.credits} × ${pack}` : `${t.plan} ${product === 'pro' ? 'Pro' : 'Business'}`;
}

/** Gives the purchase: a plan (renewing monthly, with its credits) or a message pack. Once. */
async function settle(
  checkout: Checkout,
  outcome: 'paid' | 'failed' | 'canceled',
  {
    eventId,
    subscriptionId,
    customerId,
    payload,
    renewsAt,
  }: {
    eventId: string;
    subscriptionId: string | null;
    customerId: string | null;
    payload: unknown;
    /** when the provider charges next, when it says (else: a month from now) */
    renewsAt?: string | null;
  },
) {
  const account =
    outcome === 'paid' && isPlan(checkout.product) ? await accountDb.get(checkout.userId) : null;
  const patch: BillingPatch = {};
  let credits = 0;
  if (outcome === 'paid' && isPlan(checkout.product)) {
    Object.assign(patch, {
      plan: checkout.product,
      planStatus: 'active',
      planRenewsAt: renewsAt ?? nextRenewal(Date.now()),
      billingProvider: checkout.provider,
      billingSubscriptionId: subscriptionId,
      ...(customerId ? { billingCustomerId: customerId } : {}),
    });
    credits = PLAN_LIMITS[checkout.product].monthlyCredits;
  } else if (outcome === 'paid')
    credits = checkout.product === 'event' ? EVENT_PASS.credits : (packOf(checkout.product) ?? 0);
  if (outcome === 'paid' && checkout.product === 'memories') {
    if (!subscriptionId) throw new Error('memories paid for without a subscription');
    // first: a purchase already marked as paid isn't settled again
    await startBoughtMemories({
      checkoutId: checkout.id,
      userId: checkout.userId,
      provider: checkout.provider,
      subscriptionId,
      price: Number(checkout.amount),
      renewsAt: renewsAt ?? nextRenewal(Date.now()),
    });
  }
  const done = await checkoutDb.complete(checkout.id, outcome, eventId, patch, credits, payload);
  if (done.settled && outcome === 'paid' && isPlan(checkout.product))
    await endMemoriesFor(checkout.userId).catch((err) => console.error('[billing] ending memories', err));
  if (done.settled && outcome === 'paid' && checkout.product === 'event')
    await passBought({
      checkoutId: checkout.id,
      userId: checkout.userId,
      invitationId: done.invitationId ?? null,
      duplicate: !!done.duplicate,
    }).catch((err) => console.error('[billing] a package bought', err));
  // a new plan replaces the old one: its monthly charge stops
  const previous = account?.billingSubscriptionId;
  if (done.settled && previous && previous !== subscriptionId && account?.billingProvider === 'payplus')
    if (!(await cancelRecurring(previous)))
      await alertSupport('Stop an old monthly charge', { userId: checkout.userId, subscription: previous });
  // a Stripe plan replaced through another provider (Stripe was turned off since)
  if (done.settled && previous && isStripe(account?.billingProvider) && !isStripe(checkout.provider))
    await cancelStripeSubscription(account.billingProvider, previous, true).catch(() =>
      alertSupport('Stop an old monthly charge in Stripe', {
        userId: checkout.userId,
        subscription: previous,
      }),
    );
  return done;
}

// ─── the provider's callback ─────────────────────────────────────────────────────────────────────

export type FirstPayment =
  | { outcome: 'paid'; transaction: PayplusTransaction }
  | { outcome: 'failed' }
  | { outcome: 'pending' }
  | { outcome: 'amount_mismatch'; paid: number | null };

/**
 * How a purchase's first payment ended. PayPlus's own answer for the page request we opened decides
 * (`confirmed`, PaymentPages/ipn); a signed notice that says paid for that very page request, with the
 * right amount, counts too (the answer can lag behind the notice, or keep its fields elsewhere).
 * Nothing is marked failed while anything says it was paid: it stays pending until a later notice, the
 * billing page or the daily check settles it. `notice` null: no notice, just asking PayPlus again.
 */
export function decideFirstPayment(
  checkout: Pick<Checkout, 'amount' | 'providerRef'>,
  confirmed: PayplusTransaction,
  notice: PayplusTransaction | null,
  signed: boolean,
): FirstPayment {
  const price = Number(checkout.amount);
  const amountOk = (tx: PayplusTransaction) => tx.amount === null || Math.abs(tx.amount - price) < 0.01;
  if (confirmed.paid)
    return amountOk(confirmed)
      ? { outcome: 'paid', transaction: confirmed }
      : { outcome: 'amount_mismatch', paid: confirmed.amount };
  const vouched =
    notice?.paid &&
    signed &&
    notice.amount !== null &&
    (!notice.pageRequestUid || notice.pageRequestUid === checkout.providerRef);
  if (vouched)
    return amountOk(notice)
      ? { outcome: 'paid', transaction: notice }
      : { outcome: 'amount_mismatch', paid: notice.amount };
  if (!notice || notice.paid) return { outcome: 'pending' };
  return { outcome: 'failed' };
}

/** Settles a PayPlus purchase from what PayPlus says about it now (decideFirstPayment). */
async function reconcileCheckout(
  checkout: Checkout,
  notice: { tx: PayplusTransaction; signed: boolean; payload: unknown } | null,
): Promise<FirstPayment['outcome']> {
  const confirmed = await confirmPayment(checkout.providerRef!);
  const decision = decideFirstPayment(checkout, confirmed, notice?.tx ?? null, notice?.signed ?? false);
  const payload = notice?.payload ?? { confirmedWithPayplus: confirmed };
  switch (decision.outcome) {
    case 'amount_mismatch':
      await alertSupport('Paid amount differs from the price', {
        checkout: checkout.id,
        paid: decision.paid,
        price: checkout.amount,
      });
      break;
    case 'pending':
      // a notice said paid, and PayPlus doesn't confirm it (yet): kept pending, and a person looks
      if (notice?.tx.paid)
        await alertSupport('A payment PayPlus has not confirmed (kept pending)', {
          checkout: checkout.id,
          userId: checkout.userId,
          product: checkout.product,
          amount: checkout.amount,
          pageRequest: checkout.providerRef,
          transaction: notice.tx.transactionUid,
          signed: notice.signed,
        });
      break;
    case 'failed':
      if (checkout.status === 'pending')
        await settle(checkout, 'failed', {
          // the transaction's id (a repeat of this notice is applied once); without one, apart from
          // the paid event's fallback id — a failed purchase can still turn out paid
          eventId: `payplus:${notice?.tx.transactionUid ?? `failed:${checkout.id}`}`,
          subscriptionId: null,
          customerId: null,
          payload,
        });
      break;
    case 'paid': {
      const tx = decision.transaction;
      await settle(checkout, 'paid', {
        eventId: `payplus:${tx.transactionUid ?? notice?.tx.transactionUid ?? checkout.id}`,
        subscriptionId: tx.recurringUid ?? notice?.tx.recurringUid ?? null,
        customerId: tx.customerUid ?? notice?.tx.customerUid ?? null,
        payload,
      });
      break;
    }
  }
  return decision.outcome;
}

/**
 * POST /api/billing/payplus/callback — a first payment (matched to our purchase by `more_info` and
 * confirmed with PayPlus against the page request we stored; a purchase not settled as paid yet takes
 * a later notice too) or a monthly renewal (matched by the subscription; its signature must be valid).
 */
export async function payplusCallback(
  raw: string,
  hash: string | null,
): Promise<{ status: number; body: string }> {
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return { status: 400, body: 'bad json' };
  }
  const tx = readTransaction(payload);
  const signed = validCallbackHash(raw, hash);
  const checkoutId = tx.moreInfo && /^[0-9a-f-]{36}$/i.test(tx.moreInfo) ? tx.moreInfo : null;
  const checkout = checkoutId ? await checkoutDb.get(checkoutId, null) : null;

  if (checkout && (checkout.status === 'pending' || (checkout.status === 'failed' && tx.paid))) {
    if (checkout.provider !== 'payplus' || !checkout.providerRef) return { status: 404, body: 'unknown' };
    const outcome = await reconcileCheckout(checkout, { tx, signed, payload });
    if (!tx.renewal) return { status: 200, body: outcome.replace('_', ' ') };
  }
  // a message pack is paid once: nothing about it renews anything
  if (checkout && !isPlan(checkout.product)) return { status: 200, body: 'ok' };

  // a monthly charge of an existing plan (or a repeated notice of one already applied: the event id
  // is the transaction's, so it is applied once)
  if (!signed) {
    // anyone can post here: logged every time, emailed a few times an hour at most
    await alertSupportThrottled('payplus-unsigned', 'Unsigned PayPlus callback', {
      transaction: tx.transactionUid,
      recurring: tx.recurringUid,
    });
    return { status: 401, body: 'bad signature' };
  }
  if ((!tx.recurringUid && !tx.customerUid) || !tx.transactionUid) return { status: 200, body: 'ignored' };
  await applyRenewal(
    'payplus',
    tx.recurringUid,
    tx.customerUid,
    tx.paid,
    tx.transactionUid,
    payload,
    tx.amount,
  );
  return { status: 200, body: 'ok' };
}

/**
 * A renewal of the plan paid through this subscription: another month and its credits, or past due.
 * Recorded with the plan and the amount charged (when the notice doesn't say: the price the plan was
 * bought at, else its price now).
 */
export async function applyRenewal(
  provider: string,
  subscriptionId: string | null,
  customerId: string | null,
  paid: boolean,
  transactionId: string | null,
  payload: unknown,
  amount: number | null = null,
  renewsAt: string | null = null,
  /** the account, when the subscription is no longer its plan's */
  knownUser: string | null = null,
): Promise<boolean> {
  const userId = knownUser ?? (await accountDb.byBilling(provider, subscriptionId, customerId));
  if (!userId) {
    await alertSupport('Renewal for an unknown subscription', {
      provider,
      subscriptionId,
      customerId,
      transactionId,
    });
    return false;
  }
  const account = await accountDb.get(userId);
  if (!account || account.plan === 'free') return false;
  return accountDb.billingApply({
    id: `${provider}:${transactionId ?? `${subscriptionId}:${Date.now()}`}`,
    provider,
    type: paid ? 'renewal.paid' : 'renewal.failed',
    userId,
    patch: paid
      ? {
          planStatus: account.planStatus === 'canceled' ? 'canceled' : 'active',
          planRenewsAt: renewsAt ?? nextRenewal(Date.now()),
        }
      : knownUser
        ? // canceled as the memories took over: it stays so
          {}
        : { planStatus: 'past_due' },
    credits: paid ? PLAN_LIMITS[account.plan].monthlyCredits : 0,
    payload,
    product: account.plan,
    amount: amount ?? account.planPrice ?? planPrices()[account.plan],
  });
}

// ─── Stripe: its page, its monthly charges ───────────────────────────────────────────────────────

/**
 * Settles a purchase from what Stripe says about its payment page now: paid (for the purchase's own
 * price) → the plan or the credits; expired → canceled. Safe to run again: the purchase is given once,
 * and only the plan in force keeps a monthly charge.
 */
export async function reconcileStripe(checkout: Checkout): Promise<'paid' | 'canceled' | 'pending'> {
  if (!isStripe(checkout.provider) || !checkout.providerRef) return 'pending';
  const provider = checkout.provider;
  const session = await readStripeSession(provider, checkout.providerRef);
  if (session.state === 'open') return 'pending';
  if (session.state === 'expired') {
    if (checkout.status === 'pending')
      await settle(checkout, 'canceled', {
        eventId: `stripe:expired:${checkout.id}`,
        subscriptionId: null,
        customerId: null,
        payload: { session: checkout.providerRef },
      });
    return 'canceled';
  }
  const about = {
    checkout: checkout.id,
    userId: checkout.userId,
    product: checkout.product,
    session: checkout.providerRef,
  };
  if (checkout.status !== 'paid') {
    if (session.checkoutId !== checkout.id || !sessionPays(session, Number(checkout.amount))) {
      await alertSupport('A Stripe payment does not match its purchase (kept pending)', {
        ...about,
        price: checkout.amount,
        paid: `${session.amount} ${session.currency}`,
      });
      return 'pending';
    }
    let renewsAt: string | null = null;
    if (isMonthly(checkout.product)) {
      const sub = session.subscriptionId ? await stripeSubscription(provider, session.subscriptionId) : null;
      if (!sub || (sub.status !== 'active' && sub.status !== 'trialing')) {
        // paid twice at once, and the other purchase's plan replaced this one before it was given
        await alertSupport('A plan was paid for in Stripe but its subscription is not running: refund it?', {
          ...about,
          subscription: session.subscriptionId,
          status: sub?.status ?? 'none',
        });
        return 'pending';
      }
      renewsAt = sub.periodEnd;
    }
    await settle(checkout, 'paid', {
      eventId: `stripe:paid:${checkout.id}`,
      subscriptionId: isMonthly(checkout.product) ? session.subscriptionId : null,
      customerId: session.customerId,
      payload: {
        session: checkout.providerRef,
        paymentIntent: session.paymentIntentId,
        subscription: session.subscriptionId,
      },
      renewsAt,
    });
  }
  // one monthly charge per account: the plan in force now keeps its own, any other one stops
  if (isPlan(checkout.product) && session.customerId) {
    const account = await accountDb.get(checkout.userId);
    if (account?.billingProvider === provider && account.billingSubscriptionId)
      await stopStripeSubscriptions(provider, session.customerId, account.billingSubscriptionId);
  }
  return 'paid';
}

/** A monthly charge: read again from Stripe, so late or repeated notices can't undo a newer state. */
async function stripeRenewal(provider: StripeProvider, invoiceId: string, paid: boolean): Promise<string> {
  const invoice = await stripeInvoice(provider, invoiceId);
  // the first month is the purchase itself (reconcileStripe)
  if (!invoice.subscriptionId || invoice.reason !== 'subscription_cycle') return 'ignored';
  if (paid !== (invoice.status === 'paid')) return 'superseded';
  const sub = await stripeSubscription(provider, invoice.subscriptionId);
  if (!sub.ours) return 'another system';
  const transaction = paid ? `${invoice.id}:paid` : `${invoice.id}:failed:${invoice.attempts}`;
  const payload = { invoice: invoice.id, attempts: invoice.attempts };
  const amount = paid ? invoice.paid : invoice.due;
  const kept = await memoriesDb.bySubscription(provider, sub.id);
  if (kept && Math.abs(amount - kept.price) < 0.01) {
    await memoriesDb.charge({
      eventId: `${provider}:${transaction}`,
      provider,
      subscriptionId: sub.id,
      paid,
      amount,
      renewsAt: sub.periodEnd,
      payload,
    });
    return paid ? 'renewed' : 'past due';
  }
  // (`kept` at another price: the plan's own last month, whose invoice was already on its way when the
  // charge became the memories')
  await applyRenewal(
    provider,
    sub.id,
    null,
    paid,
    transaction,
    payload,
    amount,
    sub.periodEnd,
    kept?.userId ?? null,
  );
  return paid ? 'renewed' : 'past due';
}

/** A subscription that is over: canceled here, in Stripe's dashboard, or after its last failed charge. */
async function stripeEnded(provider: StripeProvider, subscriptionId: string): Promise<string> {
  if (await memoriesDb.bySubscription(provider, subscriptionId))
    return (await memoriesDb.cancel(provider, subscriptionId)) ? 'ended' : 'ignored';
  const userId = await accountDb.byBilling(provider, subscriptionId, null);
  const account = userId ? await accountDb.get(userId) : null;
  if (!account || account.plan === 'free' || account.planStatus === 'canceled') return 'ignored';
  await accountDb.billingApply({
    id: `${provider}:ended:${subscriptionId}`,
    provider,
    type: 'plan.canceled',
    userId,
    patch: { planStatus: 'canceled' },
    credits: 0,
    payload: { subscription: subscriptionId },
  });
  return 'ended';
}

const StripeEventSchema = z.object({
  type: z.string(),
  livemode: z.boolean(),
  data: z.object({
    object: z.object({
      id: z.string().optional(),
      metadata: z.record(z.string(), z.string()).nullish(),
    }),
  }),
});

/**
 * POST /api/billing/stripe/webhook — Stripe's notices, signed with this endpoint's own secret. The
 * account is shared by all of Badook's systems, so what isn't tagged as ours is answered and left alone.
 * An error answers 500, and Stripe sends the notice again.
 */
export async function stripeWebhook(
  raw: string,
  signature: string | null,
): Promise<{ status: number; body: string }> {
  const keys = await stripeKeys();
  if (!keys) return { status: 404, body: 'not configured' };
  if (!validStripeSignature(raw, signature, keys.webhookSecret))
    return { status: 400, body: 'bad signature' };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { status: 400, body: 'bad json' };
  }
  const event = StripeEventSchema.safeParse(json);
  if (!event.success || !event.data.data.object.id) return { status: 200, body: 'ignored' };
  const { type, livemode, data } = event.data;
  const { id, metadata } = data.object as { id: string; metadata?: Record<string, string> | null };
  const { provider } = keys;
  if (livemode !== (provider === 'stripe')) return { status: 200, body: 'ignored' };
  const done = (body: string) => ({ status: 200, body });
  switch (type) {
    case 'checkout.session.completed':
    case 'checkout.session.expired': {
      const ref = metadata?.app === 'rsvp' ? metadata.checkout_id : null;
      if (!ref || !/^[0-9a-f-]{36}$/i.test(ref)) return done('another system');
      const checkout = await checkoutDb.get(ref, null);
      // no such purchase: the account was deleted meanwhile
      if (!checkout || checkout.provider !== provider || checkout.providerRef !== id) return done('unknown');
      return done(await reconcileStripe(checkout));
    }
    case 'invoice.paid':
      return done(await stripeRenewal(provider, id, true));
    case 'invoice.payment_failed':
      return done(await stripeRenewal(provider, id, false));
    case 'customer.subscription.deleted':
      return done(await stripeEnded(provider, id));
    default:
      return done('ignored');
  }
}

/** POST /api/billing/portal — Stripe's page for changing the card and seeing invoices. */
export async function openPortal(user: Pick<User, 'id' | 'email'>): Promise<ApiResult> {
  const provider = await stripeProviderOf(await loadAccount(user));
  const customerId = isStripe(provider) ? await stripeCustomerOf(user.id, provider) : null;
  if (!isStripe(provider) || !customerId) return fail(409, 'no_portal');
  try {
    const url = await openStripePortal(provider, customerId, `${await requestBaseUrl()}/app/billing`);
    return ok({ ok: true, url });
  } catch (err) {
    console.error('[billing] stripe portal', err);
    return fail(503, 'provider_unavailable');
  }
}

/** Purchases whose notice never came, settled from what Stripe says about them. */
async function reconcilePendingStripe(provider: StripeProvider): Promise<void> {
  for (const checkout of await checkoutDb.pending(provider, 15, 7))
    await reconcileStripe(checkout).catch((err) =>
      console.error('[billing] pending stripe checkout', checkout.id, err),
    );
}

// ─── canceling ───────────────────────────────────────────────────────────────────────────────────

/**
 * POST /api/billing/cancel — no more monthly charges; the plan stays until the paid period ends. A
 * plan whose time is already up (its renewal never came, past the grace days: the account is on Free)
 * has nothing to cancel either — no charge of ours will come for it (billing_renewals_due stops after
 * the grace days) — unless PayPlus still holds its monthly charge: that one is stopped, as before.
 */
export async function cancelPlan(user: Pick<User, 'id' | 'email'>): Promise<ApiResult> {
  const account = await loadAccount(user);
  if (account.plan === 'free' || account.planStatus === 'canceled') return fail(409, 'nothing_to_cancel');
  const payplusCharge = account.billingProvider === 'payplus' && !!account.billingSubscriptionId;
  const stripeCharge = isStripe(account.billingProvider) ? account.billingSubscriptionId : null;
  if (account.effective === 'free' && !payplusCharge && !stripeCharge) return fail(409, 'nothing_to_cancel');
  // Stripe makes the monthly charge itself: until it has agreed to stop, the plan isn't called canceled
  if (stripeCharge && isStripe(account.billingProvider)) {
    try {
      // an unpaid month ends now, so its failed charge isn't tried again
      await cancelStripeSubscription(
        account.billingProvider,
        stripeCharge,
        account.planStatus === 'past_due' || account.effective === 'free',
      );
    } catch (err) {
      console.error('[billing] stripe cancel', err);
      return fail(503, 'provider_unavailable');
    }
  }
  if (account.billingProvider === 'payplus' && account.billingSubscriptionId) {
    const stopped = await cancelRecurring(account.billingSubscriptionId);
    if (!stopped)
      await alertSupport('Stop a monthly charge by hand (the host canceled)', {
        userId: user.id,
        email: user.email,
        subscription: account.billingSubscriptionId,
      });
  }
  await accountDb.billingApply({
    id: `cancel:${user.id}:${Date.now()}`,
    provider: account.billingProvider ?? 'none',
    type: 'plan.canceled',
    userId: user.id,
    patch: { planStatus: 'canceled' },
    credits: 0,
    payload: {},
  });
  return ok({ ok: true });
}

// ─── the test provider (INVITES_BILLING_TEST_MODE only) ──────────────────────────────────────────

const TestSchema = z.strictObject({ id: z.uuid(), outcome: z.enum(['paid', 'failed', 'canceled']) });

/** POST /api/billing/test-complete — the test payment page's buttons. 404 outside test mode. */
export async function testComplete(userId: string, raw: unknown): Promise<ApiResult> {
  if ((await billingMode()) !== 'test') return fail(404, 'not_found');
  const parsed = TestSchema.safeParse(raw);
  if (!parsed.success) return fail(400, 'invalid');
  const checkout = await checkoutDb.get(parsed.data.id, userId);
  if (!checkout || checkout.provider !== 'test') return fail(404, 'not_found');
  const done = await settle(checkout, parsed.data.outcome, {
    eventId: `test:${checkout.id}`,
    subscriptionId: isMonthly(checkout.product) ? `test-sub-${checkout.id}` : null,
    customerId: `test-customer-${userId}`,
    payload: { test: true },
  });
  return ok({ ok: true, settled: done.settled });
}

/** POST /api/billing/test-renew — a monthly renewal of the signed-in user's test subscription. */
export async function testRenew(user: Pick<User, 'id' | 'email'>, raw: unknown): Promise<ApiResult> {
  if ((await billingMode()) !== 'test') return fail(404, 'not_found');
  const parsed = z.strictObject({ paid: z.boolean() }).safeParse(raw);
  if (!parsed.success) return fail(400, 'invalid');
  const account = await loadAccount(user);
  const { subscription: kept } = await memoriesDb.get(user.id);
  if (kept?.provider === 'test' && kept.status !== 'canceled') {
    const applied = await memoriesDb.charge({
      eventId: `test:renew-${Date.now()}`,
      provider: 'test',
      subscriptionId: kept.subscriptionId,
      paid: parsed.data.paid,
      amount: kept.price,
      renewsAt: nextRenewal(Date.parse(kept.renewsAt)),
      payload: {},
    });
    return ok({ ok: true, applied });
  }
  if (!account.billingSubscriptionId) return fail(409, 'no_subscription');
  const applied = await applyRenewal(
    'test',
    account.billingSubscriptionId,
    null,
    parsed.data.paid,
    `renew-${Date.now()}`,
    {},
  );
  return ok({ ok: true, applied });
}

// ─── the billing screen ──────────────────────────────────────────────────────────────────────────

export interface BillingPageData {
  account: Omit<AccountView, 'billingSubscriptionId'>;
  /** the plans' list prices */
  prices: Record<PlanId, number>;
  /** the partner's discount while a purchase gets it, and the plans' prices with it */
  discount: { percent: number; until: string | null; source: string; prices: Record<PlanId, number> } | null;
  packs: { count: number; product: Product; price: number }[];
  /** Free, and no event that could send them: a pack is sold after an upgrade (packs.ts) */
  packsNeedPlan: boolean;
  messagePrice: number;
  mode: BillingMode;
  /** Stripe's test environment: no money moves (shown to the admin trying it) */
  stripeTest: boolean;
  history: Awaited<ReturnType<typeof checkoutDb.history>>;
  /** the invoice (a PDF's address) of each payment that has one: by purchase id, and by renewal's time */
  documents: Record<string, string>;
  /** keeping the event's memories after canceling: what is offered now, and what is running */
  memories: MemoriesView;
  /** the package for one event: what is offered now, and the ones in force */
  pass: EventPassView;
  /** the purchase the visitor just came back from, if any */
  returned: Checkout | null;
}

const DOCUMENTS_WAIT_MS = 4_000;

/**
 * The invoices of the payments made through Stripe, for the screen's list. A purchase's names it; a
 * monthly charge's is the one of the same sum paid closest to it (at most three days apart: a notice
 * can come late). Stripe slow or down: the list is shown without them.
 */
async function paymentDocuments(
  userId: string,
  { checkouts, renewals }: BillingPageData['history'],
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  try {
    const provider = (await stripeKeys())?.provider;
    if (!provider || !checkouts.some((c) => c.provider === provider && c.status === 'paid')) return out;
    const customerId = await stripeCustomerOf(userId, provider);
    if (!customerId) return out;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Stripe is slow')), DOCUMENTS_WAIT_MS);
    });
    const documents = await Promise.race([stripeDocuments(provider, customerId), late]).finally(() =>
      clearTimeout(timer),
    );
    for (const d of documents) if (d.checkoutId) out[d.checkoutId] = d.url;
    const monthly = documents.filter((d) => !d.checkoutId);
    for (const r of renewals) {
      if (r.status !== 'paid') continue;
      const apart = (d: { paidAt: string }) => Math.abs(Date.parse(d.paidAt) - Date.parse(r.at));
      const [match] = monthly
        .filter((d) => d.amount === Number(r.amount) && apart(d) < 3 * 86_400_000)
        .sort((x, y) => apart(x) - apart(y));
      if (match) out[r.at] = match.url;
    }
  } catch (err) {
    console.error('[billing] invoices', err);
  }
  return out;
}

/**
 * The billing screen's data. Back from a successful payment whose notice hasn't come (or couldn't be
 * confirmed), PayPlus is asked directly — the screen looks again every few seconds while it waits.
 */
export async function loadBillingPage(
  user: Pick<User, 'id' | 'email'>,
  checkoutId: string | null,
  status: string | null = null,
): Promise<BillingPageData> {
  const env = serverEnv();
  const id = checkoutId && /^[0-9a-f-]{36}$/i.test(checkoutId) ? checkoutId : null;
  let returned = id ? await checkoutDb.get(id, user.id) : null;
  if (
    returned?.status === 'pending' &&
    status === 'success' &&
    returned.provider === 'payplus' &&
    returned.providerRef
  ) {
    const outcome = await reconcileCheckout(returned, null).catch((err) => {
      console.error('[billing] confirming a returned payment', err);
      return 'pending' as const;
    });
    if (outcome !== 'pending') returned = await checkoutDb.get(returned.id, user.id);
  }
  if (returned?.status === 'pending' && status === 'success' && isStripe(returned.provider)) {
    const outcome = await reconcileStripe(returned).catch((err) => {
      console.error('[billing] confirming a returned Stripe payment', err);
      return 'pending' as const;
    });
    if (outcome !== 'pending') returned = await checkoutDb.get(returned.id, user.id);
  }
  const staff = await mayTryStripe(user);
  const mode = await billingMode(staff);
  const [account, history] = await Promise.all([loadAccount(user), checkoutDb.history(user.id)]);
  const { billingSubscriptionId: _hidden, ...visible } = account;
  const prices = planPrices();
  const discount = discountActive(account.discount, Date.now()) ? account.discount : null;
  return {
    account: visible,
    prices,
    discount: discount && {
      percent: discount.percent,
      until: discount.until,
      source: discount.source,
      prices: {
        free: 0,
        pro: productPrice('pro', discount),
        business: productPrice('business', discount),
      },
    },
    packs: CREDIT_PACKS.map((count) => ({
      count,
      product: `credits_${count}` as Product,
      price: packPriceIls(count, env.INVITES_WHATSAPP_PRICE_USD, env.INVITES_USD_TO_ILS),
    })),
    packsNeedPlan: !(await packsUsable(account)),
    messagePrice: messagePriceIls(env.INVITES_WHATSAPP_PRICE_USD, env.INVITES_USD_TO_ILS),
    mode,
    stripeTest: mode === 'stripe' && (await stripeKeys())?.provider === 'stripe_test',
    history,
    documents: await paymentDocuments(user.id, history),
    pass: await eventPassView(account, staff),
    memories: await memoriesView(account, mode === 'stripe' || mode === 'test'),
    returned,
  };
}

/**
 * PayPlus purchases still pending after 15 minutes (up to a week back) are asked about again: a
 * notice that was lost, came before PayPlus could confirm it, or never came. Those paid are settled,
 * and support hears about them. Abandoned payment pages simply stay pending.
 */
async function reconcilePending(): Promise<number> {
  const settled: string[] = [];
  for (const checkout of await checkoutDb.pending('payplus', 15, 7)) {
    const outcome = await reconcileCheckout(checkout, null).catch((err) => {
      console.error('[billing] pending checkout', checkout.id, err);
      return 'pending' as const;
    });
    if (outcome === 'paid') settled.push(checkout.id);
  }
  if (settled.length)
    await alertSupport(`${settled.length} payments settled without their PayPlus notice`, {
      checkouts: settled.join(', '),
    });
  return settled.length;
}

/**
 * For the daily job: settles purchases whose notice never came (reconcilePending, reconcilePendingStripe),
 * and tells support about paid plans whose renewal never arrived, to check in the provider's dashboard.
 * Returns how many plans are overdue.
 */
export async function reportOverdue(): Promise<number> {
  if ((await billingMode()) === 'payplus')
    await reconcilePending().catch((err) => console.error('[billing] pending checkouts', err));
  const stripe = await stripeKeys();
  if (stripe)
    await reconcilePendingStripe(stripe.provider).catch((err) =>
      console.error('[billing] pending stripe checkouts', err),
    );
  const overdue = await rpc<{ userId: string; email: string; plan: string; renewsAt: string }[]>(
    'billing_overdue',
    { p_days: 3 },
  );
  if (overdue.length)
    await alertSupport(
      `${overdue.length} paid plans without a renewal`,
      Object.fromEntries(overdue.map((o) => [o.email, `${o.plan}, due ${o.renewsAt}`])),
    );
  return overdue.length;
}
