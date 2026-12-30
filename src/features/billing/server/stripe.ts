import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { serverEnv } from '@/lib/env';
import { serviceDb } from '@/lib/supabase/server';
import { EVENT_PASS, packOf, PLAN_LIMITS, type Product } from '../plans';

/**
 * Stripe (docs/stripe-setup.md) — one Stripe account for all of Badook's systems. This system is "rsvp"
 * there: everything it creates carries metadata app=rsvp, it has its own products, customers, customer
 * portal, key and webhook, and it ignores whatever isn't tagged as its own.
 *
 * The prices are ours (plans.ts, INVITES_PRICE_*) and are charged in shekels exactly as shown; Stripe
 * converts them to the account's own currency. The card is typed on Stripe's page, and Stripe charges a
 * plan every month and tells us (the webhook). Nothing is given on a notice's word: the object it names
 * is read again from Stripe.
 */

/** Pinned: what the requests and the answers look like. */
export const STRIPE_VERSION = '2026-12-16.endive';
/** This system's tag in the shared account. */
export const STRIPE_APP = 'rsvp';
const CURRENCY = 'ils';

/** 'stripe' takes real money; 'stripe_test' is Stripe's test environment (kept apart in every record). */
export type StripeProvider = 'stripe' | 'stripe_test';
export const isStripe = (provider: string | null | undefined): provider is StripeProvider =>
  provider === 'stripe' || provider === 'stripe_test';

export interface StripeKeys {
  secretKey: string;
  webhookSecret: string;
  provider: StripeProvider;
  source: 'env' | 'vault';
}

export const STRIPE_SECRET_NAMES = ['INVITES_STRIPE_SECRET_KEY', 'INVITES_STRIPE_WEBHOOK_SECRET'] as const;

/** Both secrets, or nothing: without the webhook's, renewals would be charged and never recorded. */
function keysFrom(secretKey: string, webhookSecret: string, source: StripeKeys['source']): StripeKeys | null {
  const kind = /^(?:sk|rk)_(test|live)_/.exec(secretKey)?.[1];
  if (!kind || !webhookSecret.startsWith('whsec_')) return null;
  return { secretKey, webhookSecret, source, provider: kind === 'live' ? 'stripe' : 'stripe_test' };
}

let vaultCache: { keys: StripeKeys | null; at: number } | null = null;
let productsReady = new Set<string>();
let portalCache: { key: string; id: string } | null = null;
/** for tests: forget the Vault's answer and what was set up in Stripe */
export function resetStripe(): void {
  vaultCache = null;
  productsReady = new Set();
  portalCache = null;
}

/** The secrets: from the environment (Amplify), else from the database's Vault. */
export async function stripeKeys(now = Date.now()): Promise<StripeKeys | null> {
  const env = serverEnv();
  if (env.INVITES_STRIPE_SECRET_KEY && env.INVITES_STRIPE_WEBHOOK_SECRET)
    return keysFrom(env.INVITES_STRIPE_SECRET_KEY, env.INVITES_STRIPE_WEBHOOK_SECRET, 'env');
  if (vaultCache && now - vaultCache.at < (vaultCache.keys ? 600_000 : 60_000)) return vaultCache.keys;
  let keys: StripeKeys | null = null;
  try {
    const { data, error } = await serviceDb().rpc('billing_secrets', { p_names: [...STRIPE_SECRET_NAMES] });
    if (error) throw new Error(error.message);
    const found = (data ?? {}) as Record<string, string | null>;
    keys = keysFrom(
      found.INVITES_STRIPE_SECRET_KEY?.trim() ?? '',
      found.INVITES_STRIPE_WEBHOOK_SECRET?.trim() ?? '',
      'vault',
    );
  } catch (err) {
    console.error('[stripe] reading the keys from the Vault', err);
  }
  vaultCache = { keys, at: now };
  return keys;
}

/**
 * Whether this buyer's new purchases go through Stripe (INVITES_STRIPE: off, admins, all). On a public
 * address a test key is for the platform's admins only, whatever the setting says: a test card must
 * never give a customer a paid plan.
 */
export async function stripeOffered(admin: boolean): Promise<boolean> {
  const env = serverEnv();
  if (env.INVITES_STRIPE === 'off') return false;
  if (env.INVITES_STRIPE === 'admins' && !admin) return false;
  const keys = await stripeKeys();
  if (!keys) return false;
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(env.INVITES_PUBLIC_BASE_URL);
  return keys.provider === 'stripe' || admin || local;
}

/** The keys in force, when they are the ones `provider`'s records were made with. */
async function keysOf(provider: StripeProvider): Promise<StripeKeys> {
  const keys = await stripeKeys();
  if (keys?.provider !== provider) throw new Error(`Stripe: no keys for ${provider}`);
  return keys;
}

// ─── the API ─────────────────────────────────────────────────────────────────────────────────────

export class StripeError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
    readonly param: string | null,
  ) {
    super(message);
  }
}

type Params = { [key: string]: string | number | boolean | undefined | Params | (string | Params)[] };

/** Stripe's form encoding: { a: { b: 1 }, c: ['x'] } → a[b]=1&c[0]=x. */
export function encodeForm(params: Params): URLSearchParams {
  const out = new URLSearchParams();
  const add = (key: string, value: Params[string]) => {
    if (value === undefined) return;
    if (typeof value === 'object')
      for (const [k, v] of Object.entries(value)) add(`${key}[${k}]`, v as Params[string]);
    else out.append(key, String(value));
  };
  for (const [k, v] of Object.entries(params)) add(k, v);
  return out;
}

async function call<T>(
  keys: StripeKeys,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  params: Params = {},
  idempotencyKey?: string,
): Promise<T> {
  const form = encodeForm(params);
  const query = method === 'GET' && form.size ? `?${form}` : '';
  const res = await fetch(`${serverEnv().INVITES_STRIPE_API_BASE}/v1/${path}${query}`, {
    method,
    headers: {
      authorization: `Bearer ${keys.secretKey}`,
      'stripe-version': STRIPE_VERSION,
      ...(method === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
      ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
    },
    ...(method === 'POST' ? { body: form.toString() } : {}),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => null)) as
    (T & { error?: { message?: string; code?: string; param?: string } }) | null;
  if (!res.ok || !json)
    throw new StripeError(
      `Stripe ${method} ${path.split('/')[0]}: HTTP ${res.status} ${json?.error?.message ?? ''}`.trim(),
      res.status,
      json?.error?.code ?? null,
      json?.error?.param ?? null,
    );
  return json;
}

type Metadata = Record<string, string> | null;
const ours = (o: { metadata?: Metadata }) => o.metadata?.app === STRIPE_APP;
const idOf = (v: string | { id: string } | null | undefined) => (typeof v === 'string' ? v : (v?.id ?? null));
const minor = (amount: number) => Math.round(amount * 100);

// ─── buying ──────────────────────────────────────────────────────────────────────────────────────

const STRIPE_PRODUCT_IDS: Record<Product, string> = {
  pro: 'rsvp_pro',
  business: 'rsvp_business',
  memories: 'rsvp_memories',
  event: 'rsvp_event',
  credits_100: 'rsvp_whatsapp_100',
  credits_300: 'rsvp_whatsapp_300',
  credits_1000: 'rsvp_whatsapp_1000',
};

/**
 * A product as the buyer reads it on Stripe's payment page, receipts and invoices: the same name and
 * terms as on our billing screen, in the buyer's language (Stripe keeps one text per product, so each
 * language is a product of its own). Fixed ids, so nothing is set up by hand.
 */
export function stripeProduct(product: Product, locale: 'he' | 'en') {
  const he = locale === 'he';
  const id = he ? STRIPE_PRODUCT_IDS[product] : `${STRIPE_PRODUCT_IDS[product]}_en`;
  const n = (v: number) => v.toLocaleString('en-US');
  if (product === 'pro' || product === 'business') {
    const { activeInvitations: events, guestsPerInvitation, monthlyCredits } = PLAN_LIMITS[product];
    const guests = n(guestsPerInvitation);
    const plan = product === 'pro' ? 'Pro' : 'Business';
    return he
      ? {
          id,
          name: `חבילת ${plan} – Badook RSVP`,
          description: `מנוי חודשי שמתחדש כל חודש עד לביטול. ${events ? `עד ${events} הזמנות פעילות` : 'הזמנות ללא הגבלה'}, עד ${guests} מוזמנים בכל הזמנה ו־${monthlyCredits} הודעות וואטסאפ בחודש.`,
        }
      : {
          id,
          name: `${plan} plan – Badook RSVP`,
          description: `Monthly subscription, renews every month until canceled. ${events ? `Up to ${events} active invitations` : 'Unlimited invitations'}, up to ${guests} guests per invitation and ${monthlyCredits} WhatsApp messages a month.`,
        };
  }
  if (product === 'memories')
    return he
      ? {
          id,
          name: 'שמירת הזיכרונות מהאירוע – Badook RSVP',
          description:
            'מנוי חודשי שמתחדש כל חודש עד לביטול. האינסטגרם של האירוע והאלבום נשארים פתוחים לצפייה, באותו קישור.',
        }
      : {
          id,
          name: 'Keeping your event’s memories – Badook RSVP',
          description:
            'Monthly subscription, renews every month until canceled. Your event’s photo gallery and album stay open to view, at the same link.',
        };
  if (product === 'event') {
    const guests = n(PLAN_LIMITS.pro.guestsPerInvitation);
    return he
      ? {
          id,
          name: 'חבילה לאירוע אחד – Badook RSVP',
          description: `תשלום אחד, בלי מנוי. כל מה שיש ב־Pro לאירוע אחד עד ${EVENT_PASS.daysAfter} יום אחרי האירוע, עד ${guests} מוזמנים ו־${EVENT_PASS.credits} הודעות וואטסאפ.`,
        }
      : {
          id,
          name: 'Package for one event – Badook RSVP',
          description: `One payment, no subscription. Everything in Pro for one event until ${EVENT_PASS.daysAfter} days after it, up to ${guests} guests and ${EVENT_PASS.credits} WhatsApp messages.`,
        };
  }
  const count = n(packOf(product)!);
  return he
    ? {
        id,
        name: `${count} הודעות וואטסאפ – Badook RSVP`,
        description: `קנייה חד־פעמית של ${count} קרדיטים לשליחת הזמנות מהמספר הרשמי. הקרדיטים לא פגים.`,
      }
    : {
        id,
        name: `${count} WhatsApp messages – Badook RSVP`,
        description: `One-time purchase of ${count} credits for sending invitations from the official number. Credits never expire.`,
      };
}

/** The product exists in Stripe with today's texts (made on its first sale, brought up to date after). */
async function ensureProduct(keys: StripeKeys, product: Product, locale: 'he' | 'en'): Promise<string> {
  const { id, name, description } = stripeProduct(product, locale);
  if (productsReady.has(`${keys.provider}:${id}`)) return id;
  await call(keys, 'POST', 'products', {
    id,
    name,
    description,
    // what a plan's monthly charge says on the card's statement
    statement_descriptor: 'BADOOK RSVP',
    metadata: { app: STRIPE_APP, product },
  }).catch((err) => {
    if (!(err instanceof StripeError && err.code === 'resource_already_exists')) throw err;
    return call(keys, 'POST', `products/${id}`, { name, description });
  });
  productsReady.add(`${keys.provider}:${id}`);
  return id;
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await serviceDb().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

export const stripeCustomerOf = (userId: string, provider: StripeProvider) =>
  rpc<string | null>('stripe_customer_get', { p_user_id: userId, p_provider: provider });

interface Buyer {
  userId: string;
  name: string;
  email: string;
}

/** The account's own customer in Stripe, tagged with this system and the account's id. */
async function newCustomer(
  keys: StripeKeys,
  buyer: Buyer,
  locale: 'he' | 'en',
  replaces: string | null = null,
): Promise<string> {
  const made = await call<{ id: string }>(keys, 'POST', 'customers', {
    ...(buyer.name ? { name: buyer.name } : {}),
    ...(buyer.email ? { email: buyer.email } : {}),
    preferred_locales: [locale],
    metadata: { app: STRIPE_APP, user_id: buyer.userId },
  });
  return rpc<string>('stripe_customer_save', {
    p_user_id: buyer.userId,
    p_provider: keys.provider,
    p_customer_id: made.id,
    p_replaces: replaces,
  });
}

export interface StripePurchase {
  /** our purchase id (billing_checkouts.id) */
  ref: string;
  product: Product;
  /** a plan: charged now and every month */
  monthly: boolean;
  /** shekels */
  amount: number;
  buyer: Buyer;
  locale: 'he' | 'en';
  urls: { success: string; cancel: string };
}

/** Stripe's payment page for one purchase. */
export async function openStripeCheckout(p: StripePurchase): Promise<{ id: string; url: string }> {
  const keys = await stripeKeys();
  if (!keys) throw new Error('Stripe: no keys');
  const product = await ensureProduct(keys, p.product, p.locale);
  const metadata = { app: STRIPE_APP, checkout_id: p.ref, user_id: p.buyer.userId, product: p.product };
  const open = (customer: string) =>
    call<{ id: string; url: string }>(
      keys,
      'POST',
      'checkout/sessions',
      {
        mode: p.monthly ? 'subscription' : 'payment',
        customer,
        client_reference_id: p.ref,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: CURRENCY,
              unit_amount: minor(p.amount),
              product,
              ...(p.monthly ? { recurring: { interval: 'month' } } : {}),
            },
          },
        ],
        // cards, with Apple Pay and Google Pay: paid or refused on the spot
        allowed_payment_method_types: ['card'],
        // the shekel price as it is, never another currency worked out by Stripe
        adaptive_pricing: { enabled: false },
        // we are the seller: not Stripe's Managed Payments (on by default in the live account), which adds
        // a fee and its own tax, and refuses the card-only choice above
        managed_payments: { enabled: false },
        locale: p.locale,
        success_url: p.urls.success,
        cancel_url: p.urls.cancel,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        metadata,
        ...(p.monthly
          ? { subscription_data: { metadata } }
          : {
              payment_intent_data: { metadata, statement_descriptor_suffix: 'RSVP' },
              // a plan's charges have invoices anyway; a pack gets one too (stripeDocuments)
              invoice_creation: { enabled: true, invoice_data: { metadata } },
            }),
      },
      `rsvp-checkout-${p.ref}-${customer}`,
    );
  const known = await stripeCustomerOf(p.buyer.userId, keys.provider);
  // the invoice is written in the customer's language (a customer deleted in Stripe is handled below)
  if (known)
    await call(keys, 'POST', `customers/${encodeURIComponent(known)}`, {
      preferred_locales: [p.locale],
    }).catch((err) => console.error('[billing] the customer’s language in Stripe', err));
  try {
    return await open(known ?? (await newCustomer(keys, p.buyer, p.locale)));
  } catch (err) {
    // the customer was deleted in Stripe's dashboard: a new one takes its place
    if (known && err instanceof StripeError && err.code === 'resource_missing' && err.param === 'customer')
      return open(await newCustomer(keys, p.buyer, p.locale, known));
    throw err;
  }
}

/** How a payment page stands, read from Stripe. */
export type StripeSession =
  | { state: 'open' }
  | { state: 'expired' }
  | {
      state: 'paid';
      checkoutId: string | null;
      amount: number;
      currency: string;
      customerId: string | null;
      subscriptionId: string | null;
      paymentIntentId: string | null;
    };

export async function readStripeSession(provider: StripeProvider, id: string): Promise<StripeSession> {
  const s = await call<{
    status: string;
    payment_status: string;
    amount_total: number;
    currency: string;
    customer: string | { id: string } | null;
    subscription: string | { id: string } | null;
    payment_intent: string | { id: string } | null;
    metadata: Metadata;
  }>(await keysOf(provider), 'GET', `checkout/sessions/${encodeURIComponent(id)}`);
  if (s.status === 'expired') return { state: 'expired' };
  if (s.status !== 'complete' || s.payment_status !== 'paid') return { state: 'open' };
  return {
    state: 'paid',
    checkoutId: ours(s) ? (s.metadata?.checkout_id ?? null) : null,
    amount: s.amount_total / 100,
    currency: s.currency,
    customerId: idOf(s.customer),
    subscriptionId: idOf(s.subscription),
    paymentIntentId: idOf(s.payment_intent),
  };
}
export const sessionPays = (s: { amount: number; currency: string }, price: number) =>
  s.currency === CURRENCY && minor(s.amount) === minor(price);

// ─── a plan's subscription ───────────────────────────────────────────────────────────────────────

interface RawSubscription {
  id: string;
  status: string;
  metadata: Metadata;
  items: { data: { id: string; current_period_end: number }[] };
}
export interface StripeSubscription {
  id: string;
  /** false: another Badook system's */
  ours: boolean;
  status: string;
  /** when the paid month ends (the next charge) */
  periodEnd: string | null;
  /** its one line (what is charged for each month) */
  itemId: string | null;
}
const readSubscription = (s: RawSubscription): StripeSubscription => {
  const end = Math.max(0, ...s.items.data.map((i) => i.current_period_end ?? 0));
  return {
    id: s.id,
    ours: ours(s),
    status: s.status,
    periodEnd: end ? new Date(end * 1000).toISOString() : null,
    itemId: s.items.data[0]?.id ?? null,
  };
};

export async function stripeSubscription(provider: StripeProvider, id: string): Promise<StripeSubscription> {
  return readSubscription(
    await call<RawSubscription>(await keysOf(provider), 'GET', `subscriptions/${encodeURIComponent(id)}`),
  );
}

/**
 * A running subscription goes on as another monthly product, at its price: from the next charge, on the
 * same day and card. Nothing is charged or given back now, and a cancellation at the period's end is off.
 */
export async function switchStripeSubscription(
  provider: StripeProvider,
  sub: StripeSubscription,
  product: Product,
  amount: number,
  locale: 'he' | 'en',
): Promise<StripeSubscription> {
  const keys = await keysOf(provider);
  if (!sub.ours || !sub.itemId) throw new Error('Stripe: not a subscription of ours');
  return readSubscription(
    await call<RawSubscription>(keys, 'POST', `subscriptions/${encodeURIComponent(sub.id)}`, {
      items: [
        {
          id: sub.itemId,
          price_data: {
            currency: CURRENCY,
            unit_amount: minor(amount),
            product: await ensureProduct(keys, product, locale),
            recurring: { interval: 'month' },
          },
        },
      ],
      proration_behavior: 'none',
      cancel_at_period_end: false,
      metadata: { product },
    }),
  );
}

/** One that is over already (or unknown to Stripe) has nothing to stop. */
const alreadyOver = (err: unknown) => {
  if (err instanceof StripeError && (err.status === 404 || err.code === 'resource_missing')) return;
  throw err;
};

/** No more monthly charges: at the end of the paid month, or `now` (its open invoice isn't tried again). */
export async function cancelStripeSubscription(
  provider: StripeProvider,
  id: string,
  now: boolean,
): Promise<void> {
  const keys = await keysOf(provider);
  const path = `subscriptions/${encodeURIComponent(id)}`;
  await (now ? call(keys, 'DELETE', path) : call(keys, 'POST', path, { cancel_at_period_end: true })).catch(
    alreadyOver,
  );
}

/** Stops every subscription of the customer except `keep` — of this system only. Returns those stopped. */
export async function stopStripeSubscriptions(
  provider: StripeProvider,
  customerId: string,
  keep: string | null,
): Promise<string[]> {
  const keys = await keysOf(provider);
  const list = await call<{ data: RawSubscription[] }>(keys, 'GET', 'subscriptions', {
    customer: customerId,
    limit: 100,
  }).catch((err) => (alreadyOver(err), { data: [] as RawSubscription[] }));
  const extra = list.data.filter(
    (s) => ours(s) && s.id !== keep && !['canceled', 'incomplete', 'incomplete_expired'].includes(s.status),
  );
  for (const s of extra) await cancelStripeSubscription(provider, s.id, true);
  return extra.map((s) => s.id);
}

/** A subscription's invoice (a monthly charge). */
export async function stripeInvoice(provider: StripeProvider, id: string) {
  const i = await call<{
    id: string;
    status: string | null;
    billing_reason: string | null;
    amount_paid: number;
    amount_due: number;
    attempt_count: number;
    parent: { subscription_details?: { subscription?: string | { id: string } | null } | null } | null;
  }>(await keysOf(provider), 'GET', `invoices/${encodeURIComponent(id)}`);
  return {
    id: i.id,
    status: i.status,
    reason: i.billing_reason,
    paid: i.amount_paid / 100,
    due: i.amount_due / 100,
    attempts: i.attempt_count,
    subscriptionId: idOf(i.parent?.subscription_details?.subscription),
  };
}

/** The invoice of a payment that went through: a purchase's (its checkout id), or a monthly charge's (null). */
export interface StripeDocument {
  checkoutId: string | null;
  amount: number;
  paidAt: string;
  /** the PDF. Stripe's address, which works for 30 days: read again each time the screen is opened */
  url: string;
}

/** The customer's paid invoices, newest first — this system's only. */
export async function stripeDocuments(
  provider: StripeProvider,
  customerId: string,
): Promise<StripeDocument[]> {
  const { data } = await call<{
    data: {
      created: number;
      billing_reason: string | null;
      amount_paid: number;
      invoice_pdf: string | null;
      metadata: Metadata;
      status_transitions: { paid_at: number | null } | null;
      parent: { subscription_details?: { metadata?: Metadata } | null } | null;
    }[];
  }>(await keysOf(provider), 'GET', 'invoices', { customer: customerId, status: 'paid', limit: 100 });
  return data.flatMap((i) => {
    const about = i.metadata?.app ? i.metadata : i.parent?.subscription_details?.metadata;
    if (about?.app !== STRIPE_APP || !i.invoice_pdf) return [];
    return {
      checkoutId: i.billing_reason === 'subscription_cycle' ? null : (about.checkout_id ?? null),
      amount: i.amount_paid / 100,
      paidAt: new Date((i.status_transitions?.paid_at ?? i.created) * 1000).toISOString(),
      url: i.invoice_pdf,
    };
  });
}

// ─── the customer portal ─────────────────────────────────────────────────────────────────────────

/** This system's own portal: the card and past invoices. Plans are changed and canceled on our screen. */
async function portalConfiguration(keys: StripeKeys): Promise<string> {
  if (portalCache?.key === keys.provider) return portalCache.id;
  const path = 'billing_portal/configurations';
  const list = await call<{ data: { id: string; metadata: Metadata }[] }>(keys, 'GET', path, {
    active: true,
    limit: 100,
  });
  const id =
    list.data.find(ours)?.id ??
    (
      await call<{ id: string }>(keys, 'POST', path, {
        business_profile: { headline: 'Badook RSVP' },
        features: {
          payment_method_update: { enabled: true },
          invoice_history: { enabled: true },
          customer_update: { enabled: false },
          subscription_cancel: { enabled: false },
          subscription_update: { enabled: false },
        },
        metadata: { app: STRIPE_APP },
      })
    ).id;
  portalCache = { key: keys.provider, id };
  return id;
}

/** Stripe's page where the customer changes the card and sees invoices. */
export async function openStripePortal(
  provider: StripeProvider,
  customerId: string,
  returnUrl: string,
): Promise<string> {
  const keys = await keysOf(provider);
  const session = await call<{ url: string }>(keys, 'POST', 'billing_portal/sessions', {
    customer: customerId,
    configuration: await portalConfiguration(keys),
    return_url: returnUrl,
  });
  return session.url;
}

// ─── the webhook ─────────────────────────────────────────────────────────────────────────────────

/** How old a signed notice may be. */
const TOLERANCE_SECONDS = 300;

/** Stripe-Signature: t=<seconds>,v1=<HMAC-SHA256 of "t.body" in hex> — several v1 while a secret is rolled. */
export function validStripeSignature(
  raw: string,
  header: string | null,
  secret: string,
  now = Date.now(),
): boolean {
  const parts = (header ?? '').split(',').map((p) => p.trim().split('=', 2) as [string, string | undefined]);
  const t = parts.find(([k]) => k === 't')?.[1];
  if (!t || !/^\d+$/.test(t) || Math.abs(now / 1000 - Number(t)) > TOLERANCE_SECONDS) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${raw}`).digest();
  return parts.some(([k, v]) => {
    if (k !== 'v1' || !v || !/^[0-9a-f]{64}$/i.test(v)) return false;
    return timingSafeEqual(Buffer.from(v, 'hex'), expected);
  });
}
