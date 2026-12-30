import { expect, test, type Page } from '@playwright/test';

// Stripe end to end, against its stand-in (tests/support/mock-stripe.mjs): the billing screen opens
// Stripe's page with our shekel price, the signed webhook gives what was paid for, the card's page opens,
// a refused and a paid monthly charge, and canceling.
//   PW_STRIPE=1 npx playwright test stripe

test.skip(!process.env.PW_STRIPE, 'needs the Stripe stand-in (PW_STRIPE=1)');
const MOCK = `http://127.0.0.1:${process.env.PW_STRIPE_PORT || 55060}`;

interface State {
  customers: Record<string, { email: string }>;
  subscriptions: Record<string, { id: string; customer: string; cancel_at_period_end: boolean }>;
  events: { type: string; answer?: { status: number; body: string } }[];
}
const subscriptionOf = async (email: string) => {
  const s = (await (await fetch(`${MOCK}/test/state`)).json()) as State;
  return Object.values(s.subscriptions).find((x) => s.customers[x.customer]!.email === email)!;
};
const renew = async (id: string, query = '') =>
  (await fetch(`${MOCK}/test/renew/${id}${query}`, { method: 'POST' })).json() as Promise<State['events'][0]>;

const kpi = (page: Page, label: string) =>
  page.locator('#main dl').filter({ has: page.getByText(label, { exact: true }) });

async function pay(page: Page, button: ReturnType<Page['getByRole']>, sum: string) {
  await button.click();
  await expect(page.getByTestId('sum')).toHaveText(`${sum} ils`);
  await page.getByTestId('pay').click();
  await page.waitForURL(/\/app\/billing\?status=success/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await expect(page.getByTestId('billing-returned')).toContainText('התשלום התקבל');
}

test('Stripe: a pack, a plan, its card page, the monthly charge and canceling', async ({ page }) => {
  test.setTimeout(120_000);
  const email = `stripe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  await page.goto('/signup');
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await page.goto('/app/billing');
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await expect(page.getByTestId('stripe-test')).toBeVisible();
  await expect(page.getByText('התשלום מתבצע בשקלים').first()).toBeVisible();

  await pay(page, page.locator('[data-pack="100"]').getByRole('button', { name: 'קנייה' }), '16');
  await expect(kpi(page, 'קרדיטים לוואטסאפ')).toContainText('100');
  await pay(page, page.getByRole('button', { name: 'שדרוג ל־Pro' }), '49');
  await expect(page.getByTestId('current-plan')).toContainText('Pro');
  await expect(kpi(page, 'קרדיטים לוואטסאפ')).toContainText('150');
  if (process.env.PW_SHOTS)
    await page.screenshot({
      path: `${process.env.PW_SHOTS}/stripe-${test.info().project.name}.png`,
      fullPage: true,
    });

  // the pack and the plan's first month, each with its invoice
  await expect(page.getByTestId('payments').getByRole('link', { name: /^חשבונית/ })).toHaveCount(2);

  await page.getByRole('button', { name: 'כרטיס וחשבוניות' }).click();
  await expect(page.getByTestId('portal')).toBeVisible();

  const { id } = await subscriptionOf(email);
  expect((await renew(id, '?fail')).answer).toEqual({ status: 200, body: 'past due' });
  expect((await renew(id)).answer).toEqual({ status: 200, body: 'renewed' });
  await page.goto('/app/billing');
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await expect(kpi(page, 'קרדיטים לוואטסאפ')).toContainText('200');

  await page.getByTestId('current-plan').getByRole('button', { name: 'ביטול המנוי' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'ביטול המנוי' }).click();
  await expect.poll(async () => (await subscriptionOf(email)).cancel_at_period_end).toBe(true);
});
