import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { as, createTestDatabase } from './harness';
// @ts-expect-error a plain script, shared with the end-to-end stack
import { MOCK_KEY, MOCK_WEBHOOK_SECRET, startMockStripe } from '../support/mock-stripe.mjs';

// Keeping an event's memories after canceling a plan (features/billing/server/memories.ts), on the real
// database functions and Stripe's stand-in: when it is offered, what is charged and when, what the event
// may use meanwhile and after, and stopping it.

let c: Client;
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/request-url', () => ({ requestBaseUrl: async () => 'https://rsvp.example.com' }));
const sendEmail = vi.fn(async (_email: { subject: string }) => true);
vi.mock('@/features/invitations/server/email', () => ({
  sendEmail: (email: { subject: string }) => sendEmail(email),
}));
/** PostgREST's named arguments, on the test database */
const rpc = async (fn: string, args: Record<string, unknown>) => {
  const names = Object.keys(args);
  const values = names.map((n) => {
    const v = args[n];
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v;
  });
  try {
    const { rows } = await c.query(
      `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`,
      values,
    );
    // numbers and dates as JSON has them
    return { data: JSON.parse(JSON.stringify(rows[0]?.r ?? null)), error: null };
  } catch (err) {
    return { data: null, error: { message: (err as Error).message } };
  }
};
vi.mock('@/lib/supabase/server', () => ({
  serviceDb: () => ({
    rpc,
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
    }),
  }),
}));

let db: { url: string; drop: () => Promise<void> };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the stand-in is untyped
let stripe: any;
let user: { id: string; email: string; user_metadata: object };
let party: string;

const billing = () => import('@/features/billing/server/billing');
const memories = () => import('@/features/billing/server/memories');
const uuid = async () => (await c.query('select gen_random_uuid() as id')).rows[0].id as string;
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });

async function event(date: string, photos = 2) {
  const id = await uuid();
  const doc = { event: { date }, hosts: { primary: { he: 'נועה' } }, defaultLocale: 'he' };
  await c.query(
    `insert into invitations (id, owner_id, template_id, slug, event_type, draft, published, status)
     values ($1, $2, (select id from invitation_templates limit 1), $3, 'wedding', $4, $4, 'published')`,
    [id, user.id, `m-${id.slice(0, 13)}`, JSON.stringify(doc)],
  );
  const h = (n: string) => (id.replaceAll('-', '') + n.repeat(64)).slice(0, 64);
  await c.query(
    `insert into galleries (invitation_id, enabled, upload_token_hash, upload_token_nonce,
                            projector_token_hash, projector_token_nonce, channel)
     values ($1, true, $2, $4, $3, $5, $6)`,
    [id, h('a'), h('b'), h('a').slice(0, 24), h('b').slice(0, 24), h('c').slice(0, 24)],
  );
  for (let n = 0; n < photos; n += 1) {
    const item = await uuid();
    await c.query(
      `insert into gallery_items (id, invitation_id, kind, status, original_path, original_type,
                                  original_size, uploader_hash, published_at)
       values ($1, $2, 'image', 'published', $3, 'image/jpeg', 10, $4, now())`,
      [item, id, `${id}/${item}/o.jpg`, h('d')],
    );
  }
  return id;
}

const account = async () => (await c.query('select * from accounts where user_id = $1', [user.id])).rows[0];
const kept = async () =>
  (await c.query('select * from billing_memories where user_id = $1', [user.id])).rows[0];
const view = async () => (await (await billing()).loadBillingPage(user, null, null)).memories;
const deliver = async (e: Promise<{ raw: string; signature: string }>) => {
  const { raw, signature } = await e;
  return (await (await billing()).stripeWebhook(raw, signature)).body;
};
async function buy(product: string) {
  const res = await (await billing()).startCheckout(user, { product }, 'he');
  if (res.status !== 200) return res;
  const { rows } = await c.query(
    'select provider_ref from billing_checkouts where user_id = $1 order by created_at desc limit 1',
    [user.id],
  );
  expect(await deliver(stripe.test.pay(rows[0].provider_ref))).toBe('paid');
  return res;
}
const inStripe = (id: string) => stripe.db.subscriptions[id];
/** what the event may use, and where its gallery stands */
async function gallery(id: string) {
  const { featureInput } = await import('@/features/flags/server');
  const { effectiveFeatures, galleryOnlyKept } = await import('@/features/flags/features');
  const { galleryState } = await import('@/features/live-gallery/state');
  const input = (await featureInput(id))!;
  const f = effectiveFeatures(input);
  expect(!!f.galleryKept).toBe(galleryOnlyKept(input));
  const g = { enabled: true, paused: false, opensAt: null, closesAt: null };
  return {
    state: f.has('live_gallery') ? galleryState(g, 'published', Date.now(), f.galleryKept) : 'off',
    album: f.has('album'),
    others: ['rsvp', 'seating', 'projector', 'gallery_ai'].filter((x) => f.has(x as 'rsvp')),
  };
}
/** the canceled plan's last day has gone by */
const planEnds = () =>
  c.query(`update accounts set plan_renews_at = now() - interval '1 minute' where user_id = $1`, [user.id]);

beforeAll(async () => {
  db = await createTestDatabase();
  c = new Client({ connectionString: db.url });
  await c.connect();
  stripe = await startMockStripe();
  for (const [k, v] of Object.entries({
    INVITES_STRIPE: 'all',
    INVITES_STRIPE_SECRET_KEY: MOCK_KEY,
    INVITES_STRIPE_WEBHOOK_SECRET: MOCK_WEBHOOK_SECRET,
    INVITES_STRIPE_API_BASE: stripe.base,
    INVITES_PUBLIC_BASE_URL: 'http://127.0.0.1:3000',
    INVITES_BILLING_TEST_MODE: 'false',
  }))
    vi.stubEnv(k, v);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await stripe?.close();
  await c?.end();
  await db?.drop();
});
beforeEach(async () => {
  const id = await uuid();
  user = { id, email: `${id}@x.test`, user_metadata: {} };
  await c.query('insert into auth.users (id, email) values ($1, $2)', [id, user.email]);
  party = await event(day(-3));
  sendEmail.mockClear();
});

describe('when it is offered', () => {
  it('canceling after the event: yes, with the event’s name and photos', async () => {
    await buy('pro');
    expect(await view()).toMatchObject({
      price: 22.9,
      offer: { how: 'switch', events: [{ id: party, title: 'נועה', date: day(-3), items: 2 }] },
      subscription: null,
    });
  });
  it('before the event, on its very day, or with an empty gallery: no', async () => {
    await buy('pro');
    await c.query('delete from invitations where id = $1', [party]);
    await event(day(5));
    await event(day(0));
    await event(day(-3), 0);
    expect((await view()).offer).toBeNull();
    expect((await (await memories()).keepMemories(user, 'he')).status).toBe(409);
  });
  it('canceled before the event, which has been since: no', async () => {
    await buy('pro');
    await (await billing()).cancelPlan(user);
    await c.query(
      `update billing_events set created_at = now() - interval '10 days' where user_id = $1 and type = 'plan.canceled'`,
      [user.id],
    );
    expect((await view()).offer).toBeNull();
    expect(await buy('memories')).toMatchObject({ status: 409, body: { code: 'not_offered' } });
  });
  it('never on Free, and never for sale to a running plan', async () => {
    expect((await view()).offer).toBeNull();
    expect(await buy('memories')).toMatchObject({ status: 409 });
    await buy('pro');
    expect(await buy('memories')).toMatchObject({ status: 409 });
  });
});

describe('kept as the plan is canceled', () => {
  it('nothing is paid now; the plan runs out, then only the memories are charged', async () => {
    await buy('pro');
    const sub = (await account()).billing_subscription_id as string;
    const end = new Date(inStripe(sub).items.data[0].current_period_end * 1000);
    const invoices = Object.keys(stripe.db.invoices).length;
    expect(await (await memories()).keepMemories(user, 'he')).toMatchObject({ status: 200 });
    expect(Object.keys(stripe.db.invoices)).toHaveLength(invoices);
    expect(inStripe(sub)).toMatchObject({ status: 'active', amount: 2290, cancel_at_period_end: false });
    expect(stripe.db.products.rsvp_memories).toMatchObject({ name: expect.stringContaining('זיכרונות') });
    expect(await account()).toMatchObject({ plan: 'pro', plan_status: 'canceled', plan_renews_at: end });
    expect(await kept()).toMatchObject({ status: 'active', renews_at: end, subscription_id: sub });
    // the plan is still whole
    expect(await gallery(party)).toMatchObject({ state: 'open', album: true });
    expect(await view()).toMatchObject({ offer: null, subscription: { status: 'active', price: 22.9 } });

    // the plan is over: the memories, to look at only — and nothing else of the plan
    await planEnds();
    expect(await gallery(party)).toEqual({ state: 'ended', album: true, others: [] });
    const next = await event(day(20));
    expect(await gallery(next)).toEqual({ state: 'off', album: false, others: [] });

    const credits = (await account()).message_credits;
    expect(await deliver(stripe.test.renew(sub))).toBe('renewed');
    expect(await account()).toMatchObject({ plan_status: 'canceled', message_credits: credits });
    expect((await kept()).renews_at.getTime()).toBeGreaterThan(end.getTime());
    const { history } = await (await billing()).loadBillingPage(user, null, null);
    expect(history.renewals).toMatchObject([{ product: 'memories', amount: 22.9, status: 'paid' }]);
    expect((await (await billing()).cancelPlan(user)).status).toBe(409);
  });
  it('after canceling, while the plan is still in force: the cancellation is taken back in Stripe', async () => {
    await buy('pro');
    const sub = (await account()).billing_subscription_id as string;
    await (await billing()).cancelPlan(user);
    expect((await view()).offer).toMatchObject({ how: 'switch', firstCharge: expect.any(String) });
    expect((await (await memories()).keepMemories(user, 'he')).status).toBe(200);
    expect(inStripe(sub)).toMatchObject({ amount: 2290, cancel_at_period_end: false });
    const { rows } = await c.query(
      `select count(*)::int as n from billing_events where user_id = $1 and type = 'plan.canceled'`,
      [user.id],
    );
    expect(rows[0].n).toBe(1);
  });
  it('Stripe down: nothing changes', async () => {
    await buy('pro');
    stripe.setDown(true);
    expect((await (await memories()).keepMemories(user, 'he')).status).toBe(503);
    stripe.setDown(false);
    expect((await account()).plan_status).toBe('active');
    expect(await kept()).toBeUndefined();
  });
  it('the plan’s own invoice, already on its way as they switched, is the plan’s month', async () => {
    await buy('pro');
    const sub = (await account()).billing_subscription_id as string;
    const before = (await account()).message_credits;
    const paid = stripe.test.renew(sub);
    await paid;
    await (await memories()).keepMemories(user, 'he');
    expect(await deliver(paid)).toBe('renewed');
    expect(await account()).toMatchObject({ plan_status: 'canceled', message_credits: before + 50 });
    const { history } = await (await billing()).loadBillingPage(user, null, null);
    expect(history.renewals).toMatchObject([{ product: 'pro', amount: 49 }]);
  });
});

describe('bought after the plan ended', () => {
  beforeEach(async () => {
    await buy('pro');
    const sub = (await account()).billing_subscription_id as string;
    await (await billing()).cancelPlan(user);
    await deliver(stripe.test.end(sub));
    await planEnds();
  });
  it('on the payment page, every month; the gallery opens again', async () => {
    expect((await gallery(party)).state).toBe('off');
    expect((await view()).offer).toMatchObject({ how: 'checkout' });
    expect((await buy('memories')).status).toBe(200);
    expect(await gallery(party)).toEqual({ state: 'ended', album: true, others: [] });
    expect(inStripe((await kept()).subscription_id)).toMatchObject({ amount: 2290, status: 'active' });
    expect(await account()).toMatchObject({ plan_status: 'canceled', message_credits: 50 });
    expect(await buy('memories')).toMatchObject({ status: 409 });
  });
  it('two payment pages paid at once: one charge goes on', async () => {
    const { startCheckout } = await billing();
    await startCheckout(user, { product: 'memories' }, 'he');
    await startCheckout(user, { product: 'memories' }, 'he');
    const { rows } = await c.query(
      `select provider_ref from billing_checkouts where user_id = $1 and product = 'memories'`,
      [user.id],
    );
    for (const r of rows) expect(await deliver(stripe.test.pay(r.provider_ref))).toBe('paid');
    const customer = inStripe((await kept()).subscription_id).customer;
    const running = Object.values(stripe.db.subscriptions).filter(
      (s) =>
        (s as { customer: string }).customer === customer && (s as { status: string }).status === 'active',
    );
    expect(running).toMatchObject([{ id: (await kept()).subscription_id }]);
  });
  it('a plan bought again takes over: the memories’ charge stops', async () => {
    await buy('memories');
    const old = (await kept()).subscription_id as string;
    await buy('pro');
    expect(inStripe(old).status).toBe('canceled');
    expect((await kept()).status).toBe('canceled');
    expect(await account()).toMatchObject({ plan: 'pro', plan_status: 'active' });
    expect((await gallery(party)).state).toBe('open');
    expect((await view()).subscription).toBeNull();
  });
});

describe('the end of it', () => {
  let sub: string;
  beforeEach(async () => {
    await buy('pro');
    sub = (await account()).billing_subscription_id as string;
    await (await memories()).keepMemories(user, 'he');
    await planEnds();
  });
  const over = () =>
    c.query(`update billing_memories set renews_at = now() - interval '1 minute' where user_id = $1`, [
      user.id,
    ]);
  it('stopped by the host: open until the paid month ends, and can be taken back until then', async () => {
    const { cancelMemories, keepMemories } = await memories();
    expect((await cancelMemories(user)).status).toBe(200);
    expect(inStripe(sub).cancel_at_period_end).toBe(true);
    expect((await gallery(party)).state).toBe('ended');
    expect((await view()).offer).toMatchObject({ how: 'switch' });
    expect((await keepMemories(user, 'he')).status).toBe(200);
    expect(inStripe(sub).cancel_at_period_end).toBe(false);
    await cancelMemories(user);
    await over();
    expect(await gallery(party)).toMatchObject({ state: 'off', album: false });
    expect((await view()).offer).toMatchObject({ how: 'checkout' });
    expect((await cancelMemories(user)).status).toBe(409);
  });
  it('a refused charge: open for 14 days, and closed when Stripe gives up', async () => {
    expect(await deliver(stripe.test.renew(sub, true))).toBe('past due');
    await over();
    expect((await kept()).status).toBe('past_due');
    expect((await gallery(party)).state).toBe('ended');
    expect(await deliver(stripe.test.end(sub))).toBe('ended');
    expect((await gallery(party)).state).toBe('off');
  });
  it('the event’s own files are kept from the free plan’s clean-up while it runs', async () => {
    const ids = [party];
    expect((await rpc('memories_kept', { p_ids: ids })).data).toEqual(ids);
    await c.query(`update billing_memories set status = 'canceled' where user_id = $1`, [user.id]);
    await over();
    expect((await rpc('memories_kept', { p_ids: ids })).data).toEqual([]);
  });
});

it('only the server reaches it', async () => {
  for (const role of ['anon', 'authenticated'] as const)
    for (const sql of [
      'select * from billing_memories',
      `select memories_get('${user.id}')`,
      `select memories_start('x', '${user.id}', 'test', 's', 1, now())`,
      `select memories_cancel('test', 's')`,
    ])
      await expect(as(c, role, user.id, () => c.query(sql))).rejects.toThrow(/permission denied/);
});
