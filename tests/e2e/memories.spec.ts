import { expect, test, type Browser, type Page } from '@playwright/test';
import { galleryOn, hydrated, newHost, open, PHONE, publish, seedPhotos, sql } from '../support/phase5b';

// Canceling a plan after the event, against Stripe's stand-in (tests/support/mock-stripe.mjs): the offer to
// keep the event's memories, taken (the monthly charge becomes theirs, nothing paid that day, the guests
// still see the photos after the plan ended and can't add any), stopped, or left aside.
//   PW_STRIPE=1 npx playwright test memories

test.skip(!process.env.PW_STRIPE, 'needs the Stripe stand-in (PW_STRIPE=1)');
const MOCK = `http://127.0.0.1:${process.env.PW_STRIPE_PORT || 55060}`;

interface State {
  customers: Record<string, { email: string }>;
  subscriptions: Record<
    string,
    { id: string; customer: string; status: string; cancel_at_period_end: boolean }
  >;
}
const subscriptionOf = async (email: string) => {
  const s = (await (await fetch(`${MOCK}/test/state`)).json()) as State;
  return Object.values(s.subscriptions).find((x) => s.customers[x.customer]!.email === email)!;
};

const shot = async (page: Page, name: string, fullPage = false) => {
  if (!process.env.PW_SHOTS) return;
  await page.waitForTimeout(500);
  await page.screenshot({
    path: `${process.env.PW_SHOTS}/${name}-${test.info().project.name}.png`,
    fullPage,
  });
};
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

/** A host who bought Pro on Stripe, with a published event that has photos; `daysAgo` it took place. */
async function afterEvent(page: Page, daysAgo: number) {
  const host = await newHost(page, 'memories', 'pro');
  await publish(host.id);
  const link = await galleryOn(page, host.id);
  await seedPhotos(host.id, [{ color: [150, 80, 90] }, { color: [70, 100, 150] }, { color: [90, 130, 90] }]);
  await sql(
    `update invitations set published = jsonb_set(published, '{event,date}', to_jsonb(d)),
       draft = jsonb_set(draft, '{event,date}', to_jsonb(d))
     from (select to_char(now() - make_interval(days => $2), 'YYYY-MM-DD') as d) x where id = $1`,
    [host.id, daysAgo],
  );
  await sql(`delete from accounts where user_id = (select id from auth.users where email = $1)`, [
    host.email,
  ]);
  await open(page, '/app/billing');
  await page.getByRole('button', { name: 'שדרוג ל־Pro' }).click();
  await page.getByTestId('pay').click();
  await page.waitForURL(/\/app\/billing\?status=success/);
  await hydrated(page);
  await expect(page.getByTestId('current-plan')).toContainText('Pro');
  return { ...host, link };
}

const cancel = (page: Page) =>
  page.getByTestId('current-plan').getByRole('button', { name: 'ביטול המנוי' }).click();

/** The paid month is over. */
const monthLater = (email: string) =>
  sql(
    `update accounts set plan_renews_at = now() - interval '1 minute'
     where user_id = (select id from auth.users where email = $1)`,
    [email],
  );

async function guest(browser: Browser, link: string) {
  const context = await browser.newContext(PHONE);
  const page = await context.newPage();
  await page.goto(new URL(link).pathname + new URL(link).search);
  return page;
}

test('the memories are kept: no charge that day, the photos stay open to look at, and it can be stopped', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const host = await afterEvent(page, 3);
  await expect(page.getByTestId('memories-card')).toHaveCount(0); // never before canceling

  await cancel(page);
  const offer = page.getByRole('dialog');
  await expect(offer.getByTestId('memories-events')).toContainText('3 תמונות וסרטונים');
  await expect(offer.getByRole('button', { name: 'ביטול בלי לשמור' })).toBeVisible();
  await noOverflow(page);
  await shot(page, 'offer');
  await offer.getByRole('button', { name: /^שמירת הזיכרונות ב־.*22\.90/ }).click();
  const confirm = page.getByRole('dialog', { name: 'אישור שמירת הזיכרונות' });
  await expect(confirm).toContainText('היום לא מחויבים');
  await shot(page, 'confirm');
  const terms = confirm.getByRole('checkbox');
  if (await terms.count()) await terms.first().check();
  await confirm.getByRole('button', { name: 'אישור', exact: true }).click();
  await expect(page.getByTestId('memories-card')).toContainText('החיוב הבא');
  expect(await subscriptionOf(host.email)).toMatchObject({ status: 'active', cancel_at_period_end: false });
  await noOverflow(page);
  await page.getByTestId('memories-card').scrollIntoViewIfNeeded();
  await shot(page, 'card');

  // the plan ended: its guests still see the photos, and can't add to them
  await monthLater(host.email);
  const phone = await guest(browser, host.link);
  await expect(phone.getByTestId('gallery-posts').locator('img').first()).toBeVisible();
  await expect(phone.locator('input[type=file]')).toHaveCount(0);
  await shot(phone, 'guest');
  await phone.context().close();

  await open(page, '/app/billing');
  await expect(page.getByTestId('current-plan')).not.toContainText('Pro');
  await page.getByTestId('memories-card').getByRole('button', { name: 'הפסקת השמירה' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'הפסקת השמירה' }).click();
  await expect(page.getByTestId('memories-card')).toContainText('לא יהיו חיובים נוספים');
  const s = await subscriptionOf(host.email);
  expect(s.cancel_at_period_end || s.status === 'canceled').toBe(true);
});

test('canceling without keeping them is one press, and the guests’ photos close with the plan', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const host = await afterEvent(page, 3);
  await cancel(page);
  await page.getByRole('dialog').getByRole('button', { name: 'ביטול בלי לשמור' }).click();
  await expect.poll(async () => (await subscriptionOf(host.email)).cancel_at_period_end).toBe(true);
  await expect(page.getByTestId('memories-card')).toContainText('יכול להישאר פתוח');
  await shot(page, 'later', true);
  const before = await guest(browser, host.link);
  await expect(before.getByTestId('gallery-posts')).toBeVisible();
  await before.context().close();
  await monthLater(host.email);
  const phone = await guest(browser, host.link);
  await expect(phone.locator('body')).not.toBeEmpty();
  await expect(phone.getByTestId('gallery-posts')).toHaveCount(0);
  await phone.context().close();
});

test('before the event there is no offer: canceling is as always', async ({ page }) => {
  test.setTimeout(120_000);
  const host = await afterEvent(page, -20);
  await cancel(page);
  await expect(page.getByTestId('memories-offer')).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: 'ביטול המנוי' }).click();
  await expect.poll(async () => (await subscriptionOf(host.email)).cancel_at_period_end).toBe(true);
  await expect(page.getByTestId('memories-card')).toHaveCount(0);
});
