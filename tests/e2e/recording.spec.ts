import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { stubExternalMedia } from '../support/external';

// Session recordings (docs/session-recording.md) on the local stack: nothing loads before a yes, and what
// Clarity's own script sends carries no guest's name, phone or key. Clarity's servers are answered here, and
// its script is the npm package's (`npm pack clarity-js`, build/clarity.min.js). The home page is
// prerendered, so build with the same two values:
//   INVITES_CLARITY_ID=testproject INVITES_CLARITY_EFFECTIVE=2026-12-31 npm run build
//   PW_RECORDING=1 PW_CLARITY_JS=<clarity.min.js> npx playwright test tests/e2e/recording.spec.ts

test.skip(
  !process.env.PW_RECORDING || !process.env.PW_CLARITY_JS || !!process.env.PW_BASE_URL,
  'needs the local stack with PW_RECORDING=1 and PW_CLARITY_JS',
);

/** Clarity's tag (it asks for the script and calls start with the project's settings) and its server. */
async function clarity(context: BrowserContext) {
  const seen = { tags: 0, sent: [] as string[], all: () => seen.sent.join('\n') };
  await stubExternalMedia(context);
  await context.route(/clarity\.ms/, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/tag/testproject') {
      seen.tags++;
      return route.fulfill({
        contentType: 'text/javascript',
        body: `(function(c,l,a,r,i,t,y){a[c].t=1;t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/s/clarity.js";
          y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);a[c]("start",i);a[c].q.unshift(a[c].q.pop());
        })("clarity",document,window,"script",{projectId:"testproject",upload:"https://x.clarity.ms/collect",
          expire:365,cookies:[],track:true,content:true});`,
      });
    }
    if (url.pathname === '/s/clarity.js')
      return route.fulfill({
        contentType: 'text/javascript',
        body: readFileSync(process.env.PW_CLARITY_JS!, 'utf8'),
      });
    const body = route.request().postDataBuffer();
    if (body) seen.sent.push(body[0] === 0x1f ? gunzipSync(body).toString() : body.toString());
    return route.fulfill({
      status: 204,
      headers: {
        'access-control-allow-origin': route.request().headers()['origin'] ?? '*',
        'access-control-allow-credentials': 'true',
      },
    });
  });
  return seen;
}

const ready = (page: Page) => page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
const banner = (page: Page) => page.getByTestId('cookie-banner');

// where a permission is needed first (features/site/region.ts); the last test is everywhere else
test.use({ timezoneId: 'Europe/Paris' });

test('site and app: nothing before a yes; then words of the site, never a guest’s details', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const seen = await clarity(context);
  await page.goto('/');
  await ready(page);
  await expect(banner(page)).toContainText('Microsoft Clarity');
  await page.waitForTimeout(800);
  expect(seen.tags).toBe(0);
  await banner(page).getByRole('button', { name: 'אישור הכל' }).click();
  await expect.poll(() => seen.all(), { timeout: 15_000 }).toContain('testproject');
  // the site's own words are readable
  const heading = (await page.locator('h2').first().innerText()).split('\n')[0]!.trim();
  await expect.poll(() => seen.all(), { timeout: 15_000 }).toContain(heading);

  await page.goto('/signup');
  await ready(page);
  await page.fill(
    'input[name=email]',
    `rec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`,
  );
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  const id = await page.evaluate(async () => {
    const json = (url: string, body: unknown) =>
      fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => r.json());
    const made = await json('/api/invitations', {
      templateId: 'sahar-bordeaux',
      eventType: 'wedding',
      locales: ['he'],
      defaultLocale: 'he',
      hosts: { primary: { he: 'נועה' }, secondary: { he: 'איתי' } },
      date: '2027-06-17',
      startTime: '19:30',
      timezone: 'Asia/Jerusalem',
    });
    const event = (made.id ?? made.invitation?.id) as string;
    await json(`/api/invitations/${event}/guests`, {
      guests: [{ name: 'זלמנוביץ׳ שפרינצה', phone: '0521234567' }],
    });
    return event;
  });
  seen.sent.length = 0;
  await page.goto(`/app/invitations/${id}/guests`);
  await ready(page);
  await expect(page.getByText('זלמנוביץ׳ שפרינצה').filter({ visible: true }).first()).toBeVisible();
  await page.mouse.wheel(0, 300);
  await expect.poll(() => seen.all(), { timeout: 15_000 }).toContain('/guests');
  await page.waitForTimeout(2500);
  // a move inside the app is a new page of the same visit
  await page.goto(`/app/invitations/${id}`);
  await page.waitForTimeout(2500);
  const all = seen.all();
  for (const secret of ['שפרינצה', 'זלמנוביץ', '1234567', 'a-good-password', '@example.com'])
    expect(all, secret).not.toContain(secret);
  expect(seen.tags).toBeGreaterThan(1);
});

test('an invitation: asks after the cover, records after a yes, without the guest’s key', async ({
  page,
  context,
}) => {
  const seen = await clarity(context);
  await page.goto('/i/noa-and-itay?open=1&g=SECRETKEY123');
  const notice = page.getByTestId('guest-recording');
  await expect(notice).toBeVisible({ timeout: 15_000 });
  expect(seen.tags).toBe(0);
  await notice.getByRole('button', { name: 'אישור' }).click();
  await expect(notice).toHaveCount(0);
  await expect.poll(() => seen.all(), { timeout: 15_000 }).toContain('/i/noa-and-itay');
  await page.waitForTimeout(2500);
  expect(seen.all()).not.toContain('SECRETKEY123');
  await page.reload();
  await page.waitForTimeout(4000);
  await expect(notice).toHaveCount(0);
});

test('a guest who says no is not asked again and not recorded', async ({ page, context }) => {
  const seen = await clarity(context);
  await page.goto('/i/noa-and-itay?open=1');
  const notice = page.getByTestId('guest-recording');
  await notice.getByRole('button', { name: 'לא, תודה' }).click({ timeout: 15_000 });
  await page.reload();
  await page.waitForTimeout(4000);
  await expect(notice).toHaveCount(0);
  expect(seen.tags).toBe(0);
});

test.describe('in Israel', () => {
  test.use({ timezoneId: 'Asia/Jerusalem' });

  test('records from the first moment, the site and an invitation, and the notice only informs', async ({
    page,
    context,
  }) => {
    const seen = await clarity(context);
    await page.goto('/');
    await expect.poll(() => seen.all(), { timeout: 15_000 }).toContain('testproject');
    await expect(banner(page)).toContainText('האתר משתמש בעוגיות');
    await expect(banner(page).getByRole('button')).toHaveCount(1);
    if (process.env.PW_SHOTS)
      await page.screenshot({ path: `${process.env.PW_SHOTS}/site-${test.info().project.name}.png` });

    seen.sent.length = 0;
    await page.goto('/i/noa-and-itay?open=1&g=SECRETKEY123');
    await expect.poll(() => seen.all(), { timeout: 15_000 }).toContain('/i/noa-and-itay');
    const notice = page.getByTestId('guest-recording');
    await expect(notice).toBeVisible({ timeout: 15_000 });
    if (process.env.PW_SHOTS)
      await page.screenshot({ path: `${process.env.PW_SHOTS}/guest-${test.info().project.name}.png` });
    await notice.getByRole('button').click();
    await expect(notice).toHaveCount(0);
    await page.waitForTimeout(2500);
    expect(seen.all()).not.toContain('SECRETKEY123');
    await page.reload();
    await page.waitForTimeout(4000);
    await expect(notice).toHaveCount(0);
  });
});
