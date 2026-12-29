import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signUpAs, unique } from '../support/admin';
import { hydrated, sql } from '../support/phase5b';

// The venue's gift, end to end: Badook Events opens it for a closed deal, the customer opens the link,
// signs up and takes it — for a new event or one they have — and that event has seating, planning and
// 300 guests. Nobody else can take it afterwards.

const KEY = 'e2e-partner-key-0123456789abcdef0123';
const headers = { authorization: `Bearer ${KEY}` };
test.skip(!!process.env.PW_BASE_URL, 'the key is the local stack’s');

async function openGift(request: APIRequestContext) {
  const tag = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const venueId = `be-biz-${tag}`;
  const venue = await request.put(`/api/partner/v1/venues/${venueId}`, {
    headers,
    data: { name: 'גן האירועים' },
  });
  expect(venue.status()).toBe(201);
  const data = { dealId: `be-lead-${tag}`, venueId };
  const res = await request.post('/api/partner/v1/gifts', { headers, data });
  expect(res.status()).toBe(201);
  const { gift } = (await res.json()) as { gift: { url: string; claimed: boolean } };
  const status = async () =>
    ((await (await request.post('/api/partner/v1/gifts', { headers, data })).json()) as { gift: typeof gift })
      .gift;
  return { path: new URL(gift.url).pathname, url: gift.url, status };
}

async function shot(page: Page, name: string) {
  if (process.env.GIFT_SHOTS) await page.screenshot({ path: `${process.env.GIFT_SHOTS}/${name}.png` });
}
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

const createEvent = async (email: string) =>
  (
    await sql<{ id: string }>(
      `insert into public.invitations (owner_id, template_id, slug, event_type, draft)
       select u.id, i.template_id, 'gift-' || substr(gen_random_uuid()::text, 1, 13), 'wedding',
         jsonb_set(i.draft, '{event,date}', to_jsonb(to_char(now() + interval '60 days', 'YYYY-MM-DD')))
       from auth.users u, public.invitations i where u.email = $1 and i.slug = 'noa-and-itay' returning id`,
      [email],
    )
  )[0]!.id;

test('a new customer: the link, signing up, and the next event has the gift', async ({
  page,
  request,
}, info) => {
  const gift = await openGift(request);
  await page.goto(gift.path);
  await hydrated(page);
  await expect(page.getByTestId('gift-card')).toContainText('גן האירועים');
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
  await noOverflow(page);
  await shot(page, `gift-open-${info.project.name}`);

  await page.getByTestId('gift-start').click();
  await page.waitForURL(/\/signup\?next=/);
  await hydrated(page);
  const email = unique('gift');
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/gift\//);
  await hydrated(page);
  await noOverflow(page);
  await shot(page, `gift-take-${info.project.name}`);
  await page.getByTestId('gift-new').click();
  await page.waitForURL(/\/app\/invitations\/new/);
  expect(await gift.status()).toMatchObject({ url: gift.url, claimed: true });

  const id = await createEvent(email);
  await page.goto(`/app/invitations/${id}`);
  await hydrated(page);
  await expect(page.getByTestId('gift-notice')).toContainText('גן האירועים');
  await noOverflow(page);
  await shot(page, `gift-event-${info.project.name}`);
  // the guest list takes 300, not the free plan's 150
  const add = (n: number, from: number) =>
    page.request.post(`/api/invitations/${id}/guests`, {
      data: { guests: Array.from({ length: n }, (_, i) => ({ name: `אורח ${from + i}` })) },
    });
  expect((await add(300, 0)).status()).toBe(200);
  const over = await add(1, 300);
  expect(over.status()).toBe(402);
  expect(await over.json()).toMatchObject({ code: 'guest_limit', max: 300 });
  // the replies come with it (free events have none)
  await page.goto(`/app/invitations/${id}/guests`);
  await hydrated(page);
  await expect(page.getByText('אורח 0', { exact: true }).first()).toBeAttached();
  await expect(page.getByTestId('guests-rsvp-locked')).toHaveCount(0);
  // seating and planning open as tools, not as an offer
  await page.goto(`/app/invitations/${id}/seating`);
  await hydrated(page);
  await expect(page.getByRole('button', { name: 'היסטוריה' })).toBeVisible();
  await shot(page, `gift-seating-${info.project.name}`);
  // the link brings its owner back to the event
  await page.goto(gift.path);
  await page.waitForURL(/\/app\/gift\//);
  await expect(page.locator(`a[href="/app/invitations/${id}"]`).first()).toBeVisible();
});

test('a customer with an event: the gift goes to it, once', async ({ page, request, browser }) => {
  const email = unique('gift-has');
  await signUpAs(page, email);
  const id = await createEvent(email);
  const gift = await openGift(request);
  await page.goto(gift.path);
  await page.waitForURL(/\/app\/gift\//);
  await hydrated(page);
  // the free plan's one event is this one: no room for a new one
  await expect(page.getByTestId('gift-new')).toHaveCount(0);
  await page.getByTestId('gift-existing').click();
  await page.waitForURL(new RegExp(`/app/invitations/${id}$`));
  await expect(page.getByTestId('gift-notice')).toBeVisible();

  const other = await browser.newContext({ locale: 'he-IL' });
  const visitor = await other.newPage();
  await visitor.goto(gift.url);
  await expect(visitor.getByTestId('gift-card')).toContainText('כבר נלקחה');
  await expect(visitor.getByTestId('gift-start')).toHaveCount(0);
  await other.close();
  expect((await page.request.get('/gift/not-a-gift')).status()).toBe(404);
});
