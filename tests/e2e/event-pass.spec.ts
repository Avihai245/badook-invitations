import { expect, test, type Page } from '@playwright/test';
import { signUpAs, unique } from '../support/admin';
import { hydrated, sql } from '../support/phase5b';

// The package for one event (INVITES_EVENT_PASS). Switched off, as it is by default: no word of it, and the
// API refuses it. Switched on, against Stripe's stand-in: a free host buys it for one of two events, that
// event alone has what Pro has, and a refund closes it.
//   npx playwright test event-pass
//   PW_STRIPE=1 PW_EVENT_PASS=1 npx playwright test event-pass

const on = !!process.env.PW_EVENT_PASS;
const shot = async (page: Page, name: string) => {
  if (process.env.PW_SHOTS)
    await page.screenshot({
      path: `${process.env.PW_SHOTS}/${name}-${test.info().project.name}.png`,
      fullPage: true,
    });
};
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

const createEvent = async (email: string, days: number) =>
  (
    await sql<{ id: string }>(
      `insert into public.invitations (owner_id, template_id, slug, event_type, draft)
       select u.id, i.template_id, 'pass-' || substr(gen_random_uuid()::text, 1, 13), 'wedding',
         jsonb_set(i.draft, '{event,date}', to_jsonb(to_char(now() + make_interval(days => $2), 'YYYY-MM-DD')))
       from auth.users u, public.invitations i where u.email = $1 and i.slug = 'noa-and-itay' returning id`,
      [email, days],
    )
  )[0]!.id;
const addGuests = (page: Page, id: string, n: number) =>
  page.request.post(`/api/invitations/${id}/guests`, {
    data: { guests: Array.from({ length: n }, (_, i) => ({ name: `אורח ${i}` })) },
  });

test('switched off: the package is nowhere, and can’t be bought', async ({ page }) => {
  test.skip(on, 'the switch is on');
  const email = unique('pass');
  await page.goto('/');
  await expect(page.locator('#pricing [data-plan]')).toHaveCount(3);
  await signUpAs(page, email);
  const id = await createEvent(email, 60);
  await page.goto('/app/billing');
  await hydrated(page);
  await expect(page.locator('[data-plan]')).toHaveCount(3);
  await expect(page.locator('#main')).not.toContainText('חבילה לאירוע');
  const res = await page.request.post('/api/billing/checkout', {
    data: { product: 'event', invitationId: id },
  });
  expect(res.status()).toBe(409);
  expect(await res.json()).toMatchObject({ code: 'not_offered' });
});

test('switched on: bought for one event, and only that event has it, until a refund', async ({ page }) => {
  test.skip(!on || !process.env.PW_STRIPE, 'needs PW_STRIPE=1 PW_EVENT_PASS=1');
  test.setTimeout(120_000);
  const email = unique('pass');
  await page.goto('/');
  await expect(page.locator('#pricing [data-plan]')).toHaveCount(4);
  await page.locator('#pricing').scrollIntoViewIfNeeded();
  await noOverflow(page);
  if (process.env.PW_SHOTS)
    await page
      .locator('#pricing')
      .screenshot({ path: `${process.env.PW_SHOTS}/pass-pricing-${test.info().project.name}.png` });
  await signUpAs(page, email);
  // no invitation yet: that comes first
  await page.goto('/app/billing');
  await hydrated(page);
  await expect(page.locator('[data-plan="event"]').getByRole('link', { name: 'יצירת הזמנה' })).toBeVisible();

  const other = await createEvent(email, 90);
  const mine = await createEvent(email, 60);
  expect((await addGuests(page, mine, 151)).status()).toBe(402);
  await page.goto('/app/billing');
  await hydrated(page);
  await noOverflow(page);
  await shot(page, 'pass-billing');
  const card = page.locator('[data-plan="event"]');
  await card.getByLabel('לאיזה אירוע?').selectOption(mine);
  await card.getByRole('button', { name: 'קנייה לאירוע הזה' }).click();
  const review = page.getByTestId('purchase-review');
  await expect(review).toContainText('משלמים פעם אחת');
  await shot(page, 'pass-review');
  await page.getByRole('button', { name: 'המשך לתשלום' }).click();
  await expect(page.getByTestId('sum')).toHaveText('99 ils');
  await page.getByTestId('pay').click();
  await page.waitForURL(/\/app\/billing\?status=success/);
  await hydrated(page);
  await expect(page.getByTestId('event-passes').getByRole('link')).toHaveCount(1);
  await expect(page.getByTestId('current-plan')).toContainText('300');
  // the other event can still have one of its own
  await expect(page.locator('[data-plan="event"]').getByRole('button')).toBeEnabled();
  await shot(page, 'pass-bought');

  await page.goto(`/app/invitations/${mine}`);
  await hydrated(page);
  await expect(page.getByTestId('pass-notice')).toBeVisible();
  await noOverflow(page);
  await shot(page, 'pass-event');
  expect((await addGuests(page, mine, 151)).status()).toBe(200);
  expect((await addGuests(page, other, 151)).status()).toBe(402);
  await page.goto(`/app/invitations/${other}`);
  await hydrated(page);
  await expect(page.getByTestId('pass-notice')).toHaveCount(0);

  await sql(
    'select public.event_pass_revoke(checkout_id) from public.event_passes where invitation_id = $1',
    [mine],
  );
  await page.goto(`/app/invitations/${mine}`);
  await expect(page.getByTestId('pass-notice')).toHaveCount(0);
  await page.goto('/app/billing');
  await expect(page.getByTestId('event-passes')).toHaveCount(0);
});
