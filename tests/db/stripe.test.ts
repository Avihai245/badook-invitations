import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, createTestDatabase } from './harness';

// Stripe's part of the database: one customer per account (real and test apart), reachable by the server
// only, and payments made in Stripe's test environment left out of the console's money.

const REAL = '99999999-9999-4999-8999-999999999991';
const TEST = '99999999-9999-4999-8999-999999999992';

let db: { url: string; drop: () => Promise<void> };
let c: Client;
const call = async <T>(fn: string, args: unknown[]): Promise<T> => {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  return (await c.query(`select public.${fn}(${params}) as r`, args)).rows[0].r;
};

beforeAll(async () => {
  db = await createTestDatabase();
  c = new Client({ connectionString: db.url });
  await c.connect();
  for (const id of [REAL, TEST])
    await c.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id.slice(-1)}@example.com`]);
});
afterAll(async () => {
  await c.end();
  await db.drop();
});

describe('the customer', () => {
  const save = (customer: string, replaces: string | null = null, provider = 'stripe') =>
    call<string>('stripe_customer_save', [REAL, provider, customer, replaces]);

  it('the first one saved stays, unless it is the one being replaced', async () => {
    expect(await call('stripe_customer_get', [REAL, 'stripe'])).toBeNull();
    expect(await save('cus_1')).toBe('cus_1');
    expect(await save('cus_2')).toBe('cus_1');
    expect(await save('cus_3', 'cus_1')).toBe('cus_3');
    expect(await save('cus_test', null, 'stripe_test')).toBe('cus_test');
    expect(await call('stripe_customer_get', [REAL, 'stripe'])).toBe('cus_3');
  });

  it('is reachable by the server only', async () => {
    const reads = [
      'select * from billing_stripe_customers',
      `select stripe_customer_get('${REAL}', 'stripe')`,
      `select stripe_customer_save('${REAL}', 'stripe', 'x')`,
    ];
    for (const role of ['anon', 'authenticated'] as const)
      for (const sql of reads)
        await expect(as(c, role, REAL, () => c.query(sql))).rejects.toThrow(/permission denied/);
    await as(c, 'service_role', null, () => c.query(reads[1]!));
  });
});

describe('Stripe’s test environment is not money', () => {
  it('its purchases, renewals and plans are left out of the console and the overdue list', async () => {
    const past = new Date(Date.now() - 10 * 86_400_000).toISOString();
    for (const [user, provider] of [
      [REAL, 'stripe'],
      [TEST, 'stripe_test'],
    ]) {
      const id = await call<string>('checkout_create', [user, 'pro', 49, provider]);
      const patch = {
        plan: 'pro',
        planStatus: 'active',
        planRenewsAt: past,
        billingProvider: provider,
        billingSubscriptionId: `sub_${provider}`,
      };
      await c.query(
        `select checkout_complete(p_id => $1, p_status => 'paid', p_event_id => $2, p_patch => $3,
                                  p_credits => 50, p_payload => '{}')`,
        [id, `checkout:${id}`, patch],
      );
      await c.query(
        `select billing_apply(p_event_id => $1, p_provider => $2, p_type => 'renewal.paid', p_user_id => $3,
                              p_patch => '{}', p_credits => 0, p_payload => '{}', p_product => 'pro',
                              p_amount => 49)`,
        [`renewal:${user}`, provider, user],
      );
    }
    const payments = await c.query(
      'select distinct user_id, kind from admin_payments_between(null, null) order by 2',
    );
    expect(payments.rows).toEqual([
      { user_id: REAL, kind: 'purchase' },
      { user_id: REAL, kind: 'renewal' },
    ]);
    const live = await c.query(
      'select user_id, admin_subscription_live(a, now()) as live from accounts a where user_id = any($1) order by 1',
      [[REAL, TEST]],
    );
    expect(live.rows).toEqual([
      { user_id: REAL, live: true },
      { user_id: TEST, live: false },
    ]);
    const overdue = await call<{ userId: string }[]>('billing_overdue', [3]);
    expect(overdue.map((o) => o.userId)).toEqual([REAL]);
  });
});
