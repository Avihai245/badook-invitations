import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Checkout } from '@/features/billing/server/billing';
// @ts-expect-error a plain script, shared with the end-to-end stack
import { MOCK_KEY, MOCK_WEBHOOK_SECRET, sign, startMockStripe } from '../support/mock-stripe.mjs';

// Stripe, against its stand-in: who is offered it, the payment page (our price in shekels, our tag), what
// a notice gives and when it gives nothing, the monthly charges, one subscription per account, canceling,
// the customer portal and deleting the account.

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/request-url', () => ({ requestBaseUrl: async () => 'https://rsvp.example.com' }));
const sendEmail = vi.fn(async (_email: { subject: string }) => true);
vi.mock('@/features/invitations/server/email', () => ({
  sendEmail: (email: { subject: string }) => sendEmail(email),
}));
vi.mock('@/features/invitations/server/host-db', () => ({ hostDb: { list: async () => [] } }));
// who may buy a message pack is packs.test.ts's; here the buyer may, unless a test says otherwise
const packsUsable = vi.fn(async () => true);
vi.mock('@/features/billing/server/packs', () => ({ packsUsable: () => packsUsable() }));

const DANA = { id: '11111111-1111-4111-8111-111111111111', email: 'dana@example.com', user_metadata: {} };
const ADMIN = { ...DANA, email: 'boss@example.com' };

type Account = Record<string, unknown> & { plan: string; planStatus: string; credits: number };
const state = {
  checkouts: new Map<string, Checkout>(),
  account: {} as Account,
  events: new Set<string>(),
  applied: [] as Record<string, unknown>[],
  customers: new Map<string, string>(),
  vault: {} as Record<string, string>,
  staff: null as string | null,
  deleted: false,
  /** the events the package can be bought for, and those it was given to (tests/db/event-passes.test.ts) */
  passEvents: [] as string[],
  passes: [] as string[],
};
const EVENT = '55555555-5555-4555-8555-555555555555';
const OTHER_EVENT = '66666666-6666-4666-8666-666666666666';
const eventOf = new Map<string, string>();
/** what billing_apply does with a patch and credits */
function apply(id: string, args: Record<string, unknown>) {
  if (state.events.has(id)) return false;
  state.events.add(id);
  state.applied.push({ id, at: new Date().toISOString(), ...args });
  Object.assign(state.account, args.patch);
  state.account.credits += Number(args.credits);
  return true;
}
const rpc = vi.fn(async (fn: string, a: Record<string, unknown>) => {
  const data = ((): unknown => {
    switch (fn) {
      case 'account_get':
        return { ...state.account };
      case 'account_by_billing':
        return state.account.billingProvider === a.p_provider &&
          state.account.billingSubscriptionId === a.p_subscription_id
          ? DANA.id
          : null;
      case 'billing_apply':
        return apply(String(a.p_event_id), {
          type: a.p_type,
          patch: a.p_patch,
          credits: a.p_credits,
          amount: a.p_amount,
        });
      case 'billing_secrets':
        return state.vault;
      case 'admin_whoami':
        return state.staff && { role: state.staff, email: DANA.email };
      case 'stripe_customer_get':
        return state.customers.get(String(a.p_provider)) ?? null;
      case 'stripe_customer_save': {
        const had = state.customers.get(String(a.p_provider));
        if (!had || had === a.p_replaces) state.customers.set(String(a.p_provider), String(a.p_customer_id));
        return state.customers.get(String(a.p_provider));
      }
      case 'event_passes_of': {
        const row = (id: string) => ({ id, hosts: null, locale: null, date: null });
        return { events: state.passEvents.map(row), passes: [] };
      }
      case 'checkout_create':
      case 'event_pass_checkout': {
        const id = `33333333-3333-4333-8333-${String(state.checkouts.size).padStart(12, '0')}`;
        state.checkouts.set(id, {
          id,
          userId: String(a.p_user_id),
          product: (a.p_product ?? 'event') as Checkout['product'],
          amount: Number(a.p_amount),
          provider: String(a.p_provider),
          providerRef: null,
          status: 'pending',
          createdAt: new Date().toISOString(),
          completedAt: null,
        });
        if (a.p_invitation) eventOf.set(id, String(a.p_invitation));
        return id;
      }
      case 'checkout_attach':
        state.checkouts.get(String(a.p_id))!.providerRef = String(a.p_provider_ref);
        return null;
      case 'checkout_get': {
        const k = state.checkouts.get(String(a.p_id));
        return k ? { ...k } : null;
      }
      case 'checkout_complete': {
        const k = state.checkouts.get(String(a.p_id))!;
        if (k.status !== 'pending') return { settled: false };
        k.status = a.p_status as Checkout['status'];
        if (k.status === 'paid') apply(String(a.p_event_id), { patch: a.p_patch, credits: a.p_credits });
        if (k.status === 'paid' && k.product === 'event') {
          const invitationId = eventOf.get(k.id)!;
          const duplicate = state.passes.includes(invitationId);
          state.passes.push(invitationId);
          return { settled: true, userId: k.userId, product: k.product, invitationId, duplicate };
        }
        return { settled: true, userId: k.userId, product: k.product };
      }
      case 'billing_history':
        return {
          checkouts: [...state.checkouts.values()].filter((k) => k.status !== 'pending'),
          renewals: state.applied
            .filter((e) => e.type === 'renewal.paid')
            .map((e) => ({ product: 'pro', amount: e.amount, status: 'paid', at: e.at })),
          credits: [],
        };
      case 'billing_pending_checkouts':
        return [...state.checkouts.values()].filter(
          (k) => k.provider === a.p_provider && k.status === 'pending' && k.providerRef,
        );
      case 'billing_overdue':
        return [];
      // keeping the memories: tests/db/memories.test.ts
      case 'memories_get':
      case 'memories_by_subscription':
        return null;
    }
    throw new Error(`unexpected rpc ${fn}`);
  })();
  return { data, error: null };
});
vi.mock('@/lib/supabase/server', () => ({
  serviceDb: () => ({
    rpc,
    storage: { from: () => ({ list: async () => ({ data: [], error: null }) }) },
    auth: {
      admin: {
        deleteUser: async () => {
          state.deleted = true;
          return { error: null };
        },
      },
    },
  }),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the stand-in is untyped
let stripe: any;
const billing = () => import('@/features/billing/server/billing');
const env = (vars: Record<string, string>) => {
  for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v);
  vi.resetModules();
};

beforeAll(async () => {
  stripe = await startMockStripe();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await stripe.close();
});
beforeEach(() => {
  Object.assign(state, {
    checkouts: new Map(),
    events: new Set(),
    applied: [],
    customers: new Map(),
    vault: {},
    staff: null,
    deleted: false,
    passEvents: [EVENT],
    passes: [],
    account: {
      userId: DANA.id,
      fullName: 'Dana',
      phone: null,
      plan: 'free',
      planStatus: 'active',
      planRenewsAt: null,
      billingProvider: null,
      billingSubscriptionId: null,
      credits: 0,
      discount: null,
      planPrice: null,
      activeInvitations: 0,
    },
  });
  for (const kind of ['products', 'customers', 'sessions', 'subscriptions', 'invoices', 'portals'])
    stripe.db[kind] = Object.assign(stripe.db[kind], {});
  for (const table of Object.values(stripe.db) as Record<string, unknown>[])
    for (const k of Object.keys(table)) delete table[k];
  stripe.requests.length = 0;
  stripe.events.length = 0;
  stripe.setDown(false);
  sendEmail.mockClear();
  env({
    INVITES_STRIPE: 'all',
    INVITES_STRIPE_SECRET_KEY: MOCK_KEY,
    INVITES_STRIPE_WEBHOOK_SECRET: MOCK_WEBHOOK_SECRET,
    INVITES_STRIPE_API_BASE: stripe.base,
    // local, so the test key serves every buyer
    INVITES_PUBLIC_BASE_URL: 'http://127.0.0.1:3000',
    INVITES_ADMIN_EMAILS: ADMIN.email,
    INVITES_SUPPORT_EMAIL: 'support@example.com',
    INVITES_BILLING_TEST_MODE: 'false',
    INVITES_EVENT_PASS: '',
    INVITES_PRICE_EVENT: '99',
  });
});

const alerts = () => sendEmail.mock.calls.map(([e]) => e.subject);
/** opens a purchase; returns our id and Stripe's page */
async function open(product: string, user = DANA, locale: 'he' | 'en' = 'he') {
  const body = product === 'event' ? { product, invitationId: EVENT } : { product };
  const res = await (await billing()).startCheckout(user, body, locale);
  expect(res).toMatchObject({ status: 200, body: { ok: true, url: expect.stringContaining('/pay/') } });
  const checkout = [...state.checkouts.values()].at(-1)!;
  return {
    id: checkout.id,
    session: checkout.providerRef!,
    status: () => state.checkouts.get(checkout.id)!.status,
  };
}
type Notice = { raw: string; signature: string };
const deliver = async (event: Notice | Promise<Notice>) => {
  const { raw, signature } = await event;
  return (await billing()).stripeWebhook(raw, signature);
};
/** a running plan; returns its subscription in Stripe */
async function subscribe(product: 'pro' | 'business' = 'pro') {
  const p = await open(product);
  expect(await deliver(stripe.test.pay(p.session))).toEqual({ status: 200, body: 'paid' });
  return String(state.account.billingSubscriptionId);
}
const inStripe = (id: string) => stripe.db.subscriptions[id];
const created = (path: string) =>
  stripe.requests.filter((r: { method: string; path: string }) => r.method === 'POST' && r.path === path);

describe('who pays through Stripe', () => {
  const mode = async (admin: boolean) => (await billing()).billingMode(admin);
  const PUBLIC = { INVITES_PUBLIC_BASE_URL: 'https://rsvp.example.com' };

  it('a test key on the public site is for admins only, even with "all"', async () => {
    env(PUBLIC);
    expect(await mode(false)).toBe('off');
    expect(await mode(true)).toBe('stripe');
  });
  it('a live key: admins until it is opened to all; off turns it off for everyone', async () => {
    env({ ...PUBLIC, INVITES_STRIPE_SECRET_KEY: 'rk_live_x', INVITES_STRIPE: '' });
    expect([await mode(false), await mode(true)]).toEqual(['off', 'stripe']);
    env({ INVITES_STRIPE: 'all' });
    expect(await mode(false)).toBe('stripe');
    env({ INVITES_STRIPE: 'off' });
    expect(await mode(true)).toBe('off');
  });
  it('needs both secrets, from the environment or the Vault', async () => {
    env({ INVITES_STRIPE_WEBHOOK_SECRET: '' });
    expect(await mode(true)).toBe('off');
    env({ INVITES_STRIPE_SECRET_KEY: '' });
    state.vault = { INVITES_STRIPE_SECRET_KEY: MOCK_KEY, INVITES_STRIPE_WEBHOOK_SECRET: MOCK_WEBHOOK_SECRET };
    expect(await mode(true)).toBe('stripe');
  });
  it('an owner or admin added in the console tries it too; other staff and customers do not', async () => {
    env(PUBLIC);
    const { loadBillingPage, startCheckout } = await billing();
    for (const [staff, sees] of [
      [null, 'off'],
      ['support', 'off'],
      ['admin', 'stripe'],
      ['owner', 'stripe'],
    ] as const) {
      state.staff = staff;
      expect((await loadBillingPage(DANA, null, null)).mode).toBe(sees);
      const res = await startCheckout(DANA, { product: 'credits_100' }, 'he');
      expect(res.status).toBe(sees === 'stripe' ? 200 : 503);
    }
  });
});

describe('the payment page', () => {
  it('a message pack the plan can’t send isn’t sold; the plans are', async () => {
    const { loadBillingPage, startCheckout } = await billing();
    expect((await loadBillingPage(DANA, null)).packsNeedPlan).toBe(false);
    packsUsable.mockResolvedValue(false);
    try {
      expect(await startCheckout(DANA, { product: 'credits_100' }, 'he')).toEqual({
        status: 402,
        body: { ok: false, code: 'needs_plan' },
      });
      expect(state.checkouts.size).toBe(0);
      expect(stripe.requests).toHaveLength(0);
      expect((await loadBillingPage(DANA, null)).packsNeedPlan).toBe(true);
      await open('pro');
    } finally {
      packsUsable.mockResolvedValue(true);
    }
  });

  it('a plan: monthly, our price in shekels, Hebrew, tagged rsvp everywhere', async () => {
    const p = await open('pro');
    const [{ params, headers }] = created('checkout/sessions');
    expect(params).toMatchObject({
      mode: 'subscription',
      locale: 'he',
      'line_items[0][price_data][currency]': 'ils',
      'line_items[0][price_data][unit_amount]': '4900',
      'line_items[0][price_data][product]': 'rsvp_pro',
      'line_items[0][price_data][recurring][interval]': 'month',
      'adaptive_pricing[enabled]': 'false',
      'managed_payments[enabled]': 'false',
      'metadata[app]': 'rsvp',
      'metadata[checkout_id]': p.id,
      'subscription_data[metadata][app]': 'rsvp',
      success_url: `https://rsvp.example.com/app/billing?status=success&checkout=${p.id}`,
    });
    expect(headers['stripe-version']).toBe('2026-12-16.endive');
    expect(state.checkouts.get(p.id)!.provider).toBe('stripe_test');
    expect(Object.values(stripe.db.customers)).toMatchObject([
      { email: DANA.email, metadata: { app: 'rsvp', user_id: DANA.id } },
    ]);
  });
  it('a message pack: paid once; the same customer and product the second time', async () => {
    await open('credits_100');
    await open('credits_100');
    const [first] = created('checkout/sessions');
    expect(first.params).toMatchObject({
      mode: 'payment',
      'line_items[0][price_data][unit_amount]': '1600',
      'payment_intent_data[metadata][app]': 'rsvp',
      'payment_intent_data[statement_descriptor_suffix]': 'RSVP',
      'invoice_creation[enabled]': 'true',
      'invoice_creation[invoice_data][metadata][app]': 'rsvp',
    });
    expect(created('customers')).toHaveLength(1);
    expect(created('products')).toHaveLength(1);
  });
  it.each([
    ['pro', '4900', 'month', 'rsvp_pro', /^חבילת Pro –/, /מנוי חודשי.*עד 5 הזמנות.*1,000 מוזמנים.*50 הודעות/],
    [
      'business',
      '14900',
      'month',
      'rsvp_business',
      /^חבילת Business –/,
      /מנוי חודשי.*ללא הגבלה.*5,000 מוזמנים.*300 הודעות/,
    ],
    [
      'credits_100',
      '1600',
      undefined,
      'rsvp_whatsapp_100',
      /^100 הודעות וואטסאפ –/,
      /חד־פעמית של 100 קרדיטים/,
    ],
    [
      'credits_300',
      '4800',
      undefined,
      'rsvp_whatsapp_300',
      /^300 הודעות וואטסאפ –/,
      /חד־פעמית של 300 קרדיטים/,
    ],
    [
      'credits_1000',
      '16000',
      undefined,
      'rsvp_whatsapp_1000',
      /^1,000 הודעות וואטסאפ –/,
      /חד־פעמית של 1,000 קרדיטים/,
    ],
  ])(
    '%s: the name, terms, price and period are what our screen sells',
    async (product, amount, period, id, name, terms) => {
      await open(product);
      const { params } = created('checkout/sessions')[0];
      expect(params['line_items[0][price_data][unit_amount]']).toBe(amount);
      expect(params['line_items[0][price_data][recurring][interval]']).toBe(period);
      expect(params['line_items[0][price_data][product]']).toBe(id);
      expect(stripe.db.products[id]).toMatchObject({
        name: expect.stringMatching(name),
        description: expect.stringMatching(terms),
      });
    },
  );
  it('an English buyer reads English', async () => {
    await open('credits_100', DANA, 'en');
    expect(created('checkout/sessions')[0].params['line_items[0][price_data][product]']).toBe(
      'rsvp_whatsapp_100_en',
    );
    expect(stripe.db.products.rsvp_whatsapp_100_en).toMatchObject({
      name: '100 WhatsApp messages – Badook RSVP',
    });
  });
  it('a product already in Stripe with an old text gets today’s', async () => {
    Object.assign(stripe.db.products, { rsvp_pro: { id: 'rsvp_pro', name: 'RSVP Pro' } });
    await open('pro');
    expect(stripe.db.products.rsvp_pro).toMatchObject({ name: 'חבילת Pro – Badook RSVP' });
  });
  it('a partner’s discount is in the price', async () => {
    state.account.discount = { percent: 20, until: null, note: null, source: 'partner:x' };
    await open('pro');
    expect(created('checkout/sessions')[0].params['line_items[0][price_data][unit_amount]']).toBe('3920');
  });
  it('a customer deleted in Stripe gets a new one', async () => {
    state.customers.set('stripe_test', 'cus_gone');
    await open('pro');
    expect(state.customers.get('stripe_test')).not.toBe('cus_gone');
  });
  it('Stripe down: the buyer is told, support hears, nothing is given', async () => {
    stripe.setDown(true);
    const res = await (await billing()).startCheckout(DANA, { product: 'pro' }, 'he');
    expect(res).toMatchObject({ status: 503, body: { code: 'provider_unavailable' } });
    expect(alerts()).toEqual([expect.stringContaining('did not open')]);
  });
});

describe('the package for one event', () => {
  const start = async (body: unknown, user = DANA) => (await billing()).startCheckout(user, body, 'he');
  const body = { product: 'event', invitationId: EVENT };
  const refused = (code: string) => ({ status: 409, body: { ok: false, code } });
  const price = async (user = DANA) => (await (await billing()).loadBillingPage(user, null)).pass.price;

  it('isn’t sold or shown unless it is switched on: off by default, then admins, then all', async () => {
    expect(await start(body)).toEqual(refused('not_offered'));
    expect(await start(body, ADMIN)).toEqual(refused('not_offered'));
    expect(await price()).toBeNull();
    env({ INVITES_EVENT_PASS: 'admins' });
    expect(await start(body)).toEqual(refused('not_offered'));
    expect(await price()).toBeNull();
    expect(await price(ADMIN)).toBe(99);
    expect((await start(body, ADMIN)).status).toBe(200);
    env({ INVITES_EVENT_PASS: 'all' });
    expect(await price()).toBe(99);
    expect((await start(body)).status).toBe(200);
    env({ INVITES_PRICE_EVENT: '0' });
    expect(await start(body)).toEqual(refused('not_offered'));
  });
  it('the public price appears only when it is sold to everyone', async () => {
    const shown = async (mode: string) => {
      env({ INVITES_EVENT_PASS: mode, INVITES_PRICE_EVENT: '99' });
      return (await import('@/features/billing/server/event-pass')).publicPassPrice();
    };
    expect([await shown('off'), await shown('admins'), await shown('all')]).toEqual([null, null, 99]);
  });
  it('is paid once, ₪99, and adds 300 messages once; the plan stays as it was', async () => {
    env({ INVITES_EVENT_PASS: 'all', INVITES_PRICE_EVENT: '99' });
    const p = await open('event');
    expect(created('checkout/sessions')[0].params).toMatchObject({
      mode: 'payment',
      'line_items[0][price_data][unit_amount]': '9900',
      'line_items[0][price_data][currency]': 'ils',
      'line_items[0][price_data][product]': 'rsvp_event',
    });
    expect(created('checkout/sessions')[0].params).not.toHaveProperty(
      'line_items[0][price_data][recurring][interval]',
    );
    const notice = await stripe.test.pay(p.session);
    expect(await deliver(notice)).toEqual({ status: 200, body: 'paid' });
    await deliver(notice);
    expect(state.passes).toEqual([EVENT]);
    expect(state.account).toMatchObject({ plan: 'free', credits: 300, billingSubscriptionId: null });
    expect(alerts()).toEqual([]);
  });
  it('switched off again: a payment already on its way is still given', async () => {
    env({ INVITES_EVENT_PASS: 'all' });
    const p = await open('event');
    env({ INVITES_EVENT_PASS: 'off' });
    await deliver(stripe.test.pay(p.session));
    expect(state.passes).toEqual([EVENT]);
  });
  it('needs one of the buyer’s own events that can have it', async () => {
    env({ INVITES_EVENT_PASS: 'all' });
    expect(await start({ product: 'event', invitationId: OTHER_EVENT })).toEqual(
      refused('event_not_offered'),
    );
    expect((await start({ product: 'event' })).status).toBe(400);
    expect((await start({ product: 'pro', invitationId: EVENT })).status).toBe(400);
    expect(state.checkouts.size).toBe(0);
  });
  it('isn’t offered to a running plan, and is after canceling; the subscription is never touched', async () => {
    env({ INVITES_EVENT_PASS: 'all' });
    const sub = await subscribe();
    expect(await price()).toBeNull();
    expect(await start(body)).toEqual(refused('not_offered'));
    state.account.planStatus = 'canceled';
    const p = await open('event');
    await deliver(stripe.test.pay(p.session));
    expect(state.account).toMatchObject({ plan: 'pro', billingSubscriptionId: sub });
    expect(inStripe(sub).status).toBe('active');
  });
  it('paid twice for the same event: support hears', async () => {
    env({ INVITES_EVENT_PASS: 'all' });
    const [a, b] = [await open('event'), await open('event')];
    await deliver(stripe.test.pay(a.session));
    expect(alerts()).toEqual([]);
    await deliver(stripe.test.pay(b.session));
    expect(alerts()).toEqual([expect.stringContaining('paid for twice')]);
  });
});

describe('the webhook', () => {
  it('refuses a wrong, missing or old signature', async () => {
    const p = await open('pro');
    const { raw } = await stripe.test.pay(p.session);
    const { stripeWebhook } = await billing();
    const old = Math.floor(Date.now() / 1000) - 600;
    for (const bad of [null, '', 't=1,v1=00', sign(raw, 'whsec_other'), sign(raw, undefined, old)])
      expect((await stripeWebhook(raw, bad)).status).toBe(400);
    expect((await stripeWebhook(`${raw} `, sign(raw))).status).toBe(400);
    expect(state.account.plan).toBe('free');
  });
  it('a paid plan is given once, renewing when Stripe says, with its credits', async () => {
    const p = await open('pro');
    const event = await stripe.test.pay(p.session);
    expect((await deliver(event)).body).toBe('paid');
    expect((await deliver(event)).body).toBe('paid');
    const sub = Object.values(stripe.db.subscriptions)[0] as {
      id: string;
      items: { data: [{ current_period_end: number }] };
    };
    expect(state.account).toMatchObject({
      plan: 'pro',
      planStatus: 'active',
      billingProvider: 'stripe_test',
      billingSubscriptionId: sub.id,
      planRenewsAt: new Date(sub.items.data[0].current_period_end * 1000).toISOString(),
      credits: 50,
    });
  });
  it('a paid pack adds its credits and leaves the plan alone', async () => {
    const p = await open('credits_300');
    await deliver(stripe.test.pay(p.session));
    expect(state.account).toMatchObject({ plan: 'free', credits: 300, billingProvider: null });
  });
  it('the notice’s word is not enough: Stripe must say it was paid, and for our price', async () => {
    const p = await open('pro');
    const forged = await stripe.notice('checkout.session.completed', stripe.db.sessions[p.session]);
    expect((await deliver(forged)).body).toBe('pending');
    stripe.db.sessions[p.session].amount_total = 100;
    expect((await deliver(stripe.test.pay(p.session))).body).toBe('pending');
    expect(state.account.plan).toBe('free');
    expect(alerts()).toEqual([expect.stringContaining('does not match')]);
  });
  it('leaves the other Badook systems’ payments alone', async () => {
    const other = { id: 'cs_event', metadata: { app: 'event', checkout_id: DANA.id } };
    expect((await deliver(stripe.notice('checkout.session.completed', other))).body).toBe('another system');
    const sub = await subscribe();
    inStripe(sub).metadata = { app: 'event' };
    expect((await deliver(stripe.test.renew(sub))).body).toBe('another system');
    expect(alerts()).toEqual([]);
  });
  it('an expired page closes the purchase', async () => {
    const p = await open('pro');
    expect((await deliver(stripe.test.expire(p.session))).body).toBe('canceled');
    expect(p.status()).toBe('canceled');
  });
  it('an error in between is thrown, so Stripe sends the notice again', async () => {
    const p = await open('pro');
    const event = await stripe.test.pay(p.session);
    stripe.setDown(true);
    await expect(deliver(event)).rejects.toThrow();
    stripe.setDown(false);
    expect((await deliver(event)).body).toBe('paid');
  });
  it('a lost notice: the billing screen settles it, and so does the daily run', async () => {
    const p = await open('pro');
    await stripe.test.pay(p.session);
    const page = await (await billing()).loadBillingPage(DANA, p.id, 'success');
    expect(page).toMatchObject({ mode: 'stripe', stripeTest: true, returned: { status: 'paid' } });
    const pack = await open('credits_100');
    await stripe.test.pay(pack.session);
    await (await billing()).reportOverdue();
    expect(pack.status()).toBe('paid');
  });
});

describe('the invoices on the billing screen', () => {
  const documents = async () => (await (await billing()).loadBillingPage(DANA, null, null)).documents;
  it('a pack, a plan’s first month and its monthly charge each have their own', async () => {
    const pack = await open('credits_100');
    await deliver(await stripe.test.pay(pack.session));
    const plan = await open('pro');
    await deliver(await stripe.test.pay(plan.session));
    await deliver(await stripe.test.renew(state.account.billingSubscriptionId!));
    const renewal = state.applied.find((e) => e.type === 'renewal.paid')!;
    const found = await documents();
    expect(Object.keys(found).sort()).toEqual([pack.id, plan.id, renewal.at].sort());
    expect(new Set(Object.values(found)).size).toBe(3);
    expect(Object.values(stripe.db.customers)).toMatchObject([{ 'preferred_locales[0]': 'he' }]);
  });
  it('another system’s invoice is not shown', async () => {
    const pack = await open('credits_100');
    await deliver(await stripe.test.pay(pack.session));
    for (const i of Object.values(stripe.db.invoices) as { metadata: unknown }[])
      i.metadata = { app: 'event', checkout_id: pack.id };
    expect(await documents()).toEqual({});
  });
  it('Stripe down: the screen opens without them', async () => {
    const pack = await open('credits_100');
    await deliver(await stripe.test.pay(pack.session));
    stripe.setDown(true);
    expect(await documents()).toEqual({});
  });
});

describe('the monthly charge', () => {
  it('paid: another month and its credits, once; refused: past due; ended: canceled', async () => {
    const sub = await subscribe();
    const renewed = await stripe.test.renew(sub);
    expect((await deliver(renewed)).body).toBe('renewed');
    await deliver(renewed);
    expect(state.account).toMatchObject({
      credits: 100,
      planRenewsAt: new Date(inStripe(sub).items.data[0].current_period_end * 1000).toISOString(),
    });
    expect(state.applied.at(-1)).toMatchObject({ type: 'renewal.paid', amount: 49 });
    const failed = await stripe.test.renew(sub, true);
    expect((await deliver(failed)).body).toBe('past due');
    expect(state.account).toMatchObject({ planStatus: 'past_due', credits: 100 });
    // paid meanwhile, and the refusal's notice comes again late
    Object.assign(stripe.db.invoices[JSON.parse(failed.raw).data.object.id], { status: 'paid' });
    expect((await deliver(failed)).body).toBe('superseded');
    expect((await deliver(stripe.test.end(sub))).body).toBe('ended');
    expect(state.account.planStatus).toBe('canceled');
  });
  it('the first month’s invoice gives nothing by itself', async () => {
    await subscribe();
    const [first] = Object.values(stripe.db.invoices);
    expect((await deliver(stripe.notice('invoice.paid', first))).body).toBe('ignored');
    expect(state.account.credits).toBe(50);
  });
});

describe('one subscription per account', () => {
  it('another plan stops the one before it', async () => {
    const pro = await subscribe('pro');
    const business = await subscribe('business');
    expect(inStripe(pro).status).toBe('canceled');
    expect(inStripe(business).status).toBe('active');
    // the old one's end doesn't touch the new plan
    expect((await deliver(stripe.test.end(pro))).body).toBe('ignored');
    expect(state.account).toMatchObject({ plan: 'business', planStatus: 'active' });
  });
  it('two pages paid at once: one plan is kept, and support hears about the other payment', async () => {
    const a = await open('pro');
    const b = await open('pro');
    const [paidA, paidB] = [await stripe.test.pay(a.session), await stripe.test.pay(b.session)];
    await deliver(paidB);
    await deliver(paidA);
    const running = Object.values(stripe.db.subscriptions).filter(
      (s) => (s as { status: string }).status === 'active',
    );
    expect(running).toMatchObject([{ id: state.account.billingSubscriptionId }]);
    expect(alerts()).toEqual([expect.stringContaining('refund it?')]);
  });
});

describe('canceling, the card, and closing the account', () => {
  it('canceled at the end of the paid month', async () => {
    const sub = await subscribe();
    expect((await (await billing()).cancelPlan(DANA)).status).toBe(200);
    expect(inStripe(sub)).toMatchObject({ status: 'active', cancel_at_period_end: true });
    expect(state.account).toMatchObject({ plan: 'pro', planStatus: 'canceled' });
  });
  it('after a refused charge: at once, so it isn’t tried again', async () => {
    const sub = await subscribe();
    await deliver(stripe.test.renew(sub, true));
    await (await billing()).cancelPlan(DANA);
    expect(inStripe(sub).status).toBe('canceled');
  });
  it('Stripe down: not called canceled, because the charge would go on', async () => {
    await subscribe();
    stripe.setDown(true);
    expect((await (await billing()).cancelPlan(DANA)).status).toBe(503);
    expect(state.account.planStatus).toBe('active');
  });
  it('the portal is this system’s own, made once', async () => {
    const { openPortal } = await billing();
    expect(await openPortal(DANA)).toMatchObject({ status: 409 });
    await subscribe();
    stripe.db.portals.bpc_event = { id: 'bpc_event', metadata: { app: 'event' } };
    const first = await openPortal(DANA);
    expect(first).toMatchObject({ status: 200, body: { url: expect.not.stringContaining('bpc_event') } });
    vi.resetModules();
    expect(await (await billing()).openPortal(DANA)).toEqual(first);
    expect(created('billing_portal/configurations')).toHaveLength(1);
  });
  it('deleting the account stops its charge; when Stripe refuses, support does it by hand', async () => {
    const sub = await subscribe();
    const remove = async () =>
      (await import('@/features/billing/server/account-api')).deleteAccount(DANA, { confirm: true });
    stripe.setDown(true);
    expect((await remove()).body).toMatchObject({ chargeStopped: false });
    expect(alerts()).toEqual([expect.stringContaining('by hand')]);
    stripe.setDown(false);
    expect((await remove()).body).toMatchObject({ chargeStopped: true });
    expect(inStripe(sub).status).toBe('canceled');
    expect(state.deleted).toBe(true);
  });
});
