import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { stubExternalMedia } from '../support/external';
import { setPlan, sql } from '../support/phase5b';

// Marketing measurement (docs/marketing-tracking.md) on the local stack with a made-up container: nothing
// loads before the visitor allows it, on guests' pages or under Global Privacy Control; every step of the
// funnel reaches the data layer once, and Google Analytics' own queue once. The home page is prerendered, so build with the same two values:
//   INVITES_GTM_ID=GTM-TEST000 INVITES_GA_ID=G-TEST000000 INVITES_MARKETING_EFFECTIVE=2026-12-31 npm run build
//   PW_MARKETING=1 npx playwright test tests/e2e/marketing.spec.ts

test.skip(
  !process.env.PW_MARKETING || !!process.env.PW_BASE_URL,
  'needs the local stack with PW_MARKETING=1',
);

type Sent = { event: string; id: string; params: Record<string, unknown>; path: string };

/** Google's script answered here: it reports each of the site's events back, across pages. */
async function container(context: BrowserContext) {
  const seen = { loads: 0, events: [] as Sent[], other: [] as string[], ga: [] as unknown[][] };
  await stubExternalMedia(context);
  await context.exposeFunction('__sent', (e: Sent) => void seen.events.push(e));
  await context.exposeFunction('__ga', (call: unknown[]) => void seen.ga.push(call));
  await context.route(/googletagmanager\.com|facebook\.(com|net)|google-analytics\.com/, (route) => {
    const url = route.request().url();
    if (url === 'https://www.googletagmanager.com/gtag/js?id=G-TEST000000&l=gaLayer')
      return route.fulfill({
        contentType: 'text/javascript',
        body: `(() => {
          const layer = window.gaLayer, push = layer.push.bind(layer);
          const read = (c) => window.__ga(JSON.parse(JSON.stringify(Array.from(c))));
          layer.forEach(read);
          layer.push = (...a) => { a.forEach(read); return push(...a); };
        })()`,
      });
    if (!url.startsWith('https://www.googletagmanager.com/gtm.js?id=GTM-TEST000')) {
      seen.other.push(url);
      return route.abort();
    }
    seen.loads++;
    return route.fulfill({
      contentType: 'text/javascript',
      body: `(() => {
        const layer = window.dataLayer, push = layer.push.bind(layer);
        const read = (e) => { if (e && /^inv_/.test(e.event || ''))
          window.__sent({ event: e.event, id: e.inv_event_id, params: e.inv_params, path: location.pathname }); };
        layer.forEach(read);
        layer.push = (...a) => { a.forEach(read); return push(...a); };
      })()`,
    });
  });
  return seen;
}

const ready = (page: Page) => page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
const banner = (page: Page) => page.getByTestId('cookie-banner');
const names = (events: Sent[]) => events.map((e) => e.event);

// where a permission is needed first (features/site/region.ts); the last test is everywhere else
const EUROPE = { timezoneId: 'Europe/Paris' };
const ISRAEL = { timezoneId: 'Asia/Jerusalem' };
test.use(EUROPE);

test('nothing loads before permission, when refused, or under Global Privacy Control', async ({
  page,
  context,
  browser,
}) => {
  const seen = await container(context);
  await page.goto('/');
  await ready(page);
  await expect(banner(page)).toContainText('עוגיות שיווק');
  await page.locator('#pricing').scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  expect(seen.loads).toBe(0);
  await banner(page).getByRole('button', { name: 'רק חיוניות' }).click();
  await page.goto('/signup');
  await ready(page);
  await expect(banner(page)).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(seen).toEqual({ loads: 0, events: [], other: [], ga: [] });

  const gpc = await browser.newContext({ baseURL: new URL(page.url()).origin, ...EUROPE });
  const quiet = await container(gpc);
  await gpc.addInitScript(() =>
    Object.defineProperty(navigator, 'globalPrivacyControl', { get: () => true }),
  );
  const other = await gpc.newPage();
  await other.goto('/');
  await ready(other);
  await other
    .getByTestId('cookie-banner')
    .getByRole('button', { name: /אישור הכל|Accept all/ })
    .click();
  await other.waitForTimeout(500);
  expect(quiet.loads).toBe(0);
  await gpc.close();
});

test('the funnel: each step once, and none of it on a guest’s page', async ({ page, context }) => {
  test.setTimeout(120_000);
  const seen = await container(context);
  await page.goto('/');
  await ready(page);
  await banner(page).getByRole('button', { name: 'אישור הכל' }).click();
  await expect.poll(() => names(seen.events)).toEqual(['inv_page_view']);
  await page.locator('#pricing').scrollIntoViewIfNeeded();
  await expect.poll(() => names(seen.events)).toEqual(['inv_page_view', 'inv_view_pricing']);

  // sign-up: counted on the page it leads to
  await page.goto('/signup');
  const email = `mkt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await expect.poll(() => names(seen.events).filter((n) => n === 'inv_sign_up')).toHaveLength(1);

  // an event from the start wizard (planning needs Pro; the upgrade below is made from the free plan)
  await setPlan(email, 'pro');
  await page.goto('/app/invitations/new');
  await ready(page);
  const wizard = page.getByTestId('start-wizard');
  await wizard.locator('[data-type="wedding"]').click();
  // the invitation is ticked already; without it the event is made at once, with its plan
  await wizard.getByRole('checkbox', { name: /הזמנה דיגיטלית ומוזמנים/ }).click();
  await wizard.getByRole('checkbox', { name: /תכנון האירוע/ }).click();
  await wizard.getByRole('button', { name: 'המשך' }).click();
  await wizard.getByLabel('שם 1').fill('נועה');
  await wizard.getByLabel('שם 2').fill('איתי');
  await wizard
    .getByLabel('תאריך האירוע')
    .fill(new Date(Date.now() + 150 * 86_400_000).toISOString().slice(0, 10));
  await wizard.getByRole('button', { name: 'יוצאים לדרך' }).click();
  await page.waitForURL(/\/app\/invitations\/[0-9a-f-]{36}(\?|$)/, { timeout: 30_000 });
  await expect.poll(() => names(seen.events).filter((n) => n === 'inv_create_invitation')).toHaveLength(1);

  // a purchase, and its page opened again
  await sql(
    `update accounts set plan = 'free' where user_id = (select id from auth.users where email = $1)`,
    [email],
  );
  await page.goto('/app/billing');
  await ready(page);
  await page.getByRole('button', { name: 'שדרוג ל־Pro' }).click();
  await page.waitForURL(/test-checkout\?id=/);
  await ready(page);
  await page.getByRole('button', { name: 'תשלום (בדיקה)' }).click();
  await page.waitForURL(/\/app\/billing\?status=/);
  await expect.poll(() => names(seen.events).filter((n) => n === 'inv_purchase')).toHaveLength(1);
  await page.reload();
  await ready(page);
  await page.waitForTimeout(500);

  const of = (name: string) => seen.events.filter((e) => e.event === name);
  for (const name of [
    'inv_view_pricing',
    'inv_sign_up',
    'inv_create_invitation',
    'inv_begin_checkout',
    'inv_purchase',
  ])
    expect(of(name), name).toHaveLength(1);
  expect(of('inv_sign_up')[0]!.params).toEqual({ method: 'email', content_category: 'invitations' });
  for (const name of ['inv_begin_checkout', 'inv_purchase']) {
    expect(of(name)[0]!.params).toMatchObject({ currency: 'ILS', content_name: 'pro' });
    expect(Number(of(name)[0]!.params.value), name).toBeGreaterThan(0);
  }
  expect(of('inv_purchase')[0]!.params.value).toBe(of('inv_begin_checkout')[0]!.params.value);
  expect(new Set(seen.events.map((e) => e.id)).size).toBe(seen.events.length);
  expect(JSON.stringify(seen.events)).not.toMatch(/@example\.com|נועה|איתי/);
  expect(seen.other).toEqual([]);

  // the same steps in Google Analytics, and the event's own screen by an address without its id
  const ga = seen.ga.filter((c) => c[0] === 'event');
  for (const name of ['view_pricing', 'sign_up', 'create_invitation', 'begin_checkout', 'purchase'])
    expect(
      ga.filter((c) => c[1] === name),
      name,
    ).toHaveLength(1);
  const pages = ga
    .filter((c) => c[1] === 'page_view')
    .map((c) => (c[2] as { page_title: string }).page_title);
  expect(pages).toContain('/app/invitations/:id');
  expect(JSON.stringify(seen.ga)).not.toMatch(/@example\.com|נועה|איתי|\/app\/invitations\/[0-9a-f]{8}-/);

  // a guest's page: no container, though this browser allowed it on the site
  const loads = seen.loads;
  const gaCalls = seen.ga.length;
  await page.goto('/i/noa-and-itay');
  await page.waitForTimeout(500);
  expect(seen.loads).toBe(loads);
  expect(seen.ga).toHaveLength(gaCalls);

  // taking it back: the page comes back without it
  await page.goto('/cookies');
  await ready(page);
  await expect.poll(() => seen.loads).toBe(loads + 1);
  await page.getByRole('button', { name: 'הגדרות עוגיות' }).click();
  await banner(page).getByRole('switch', { name: 'מדידה ופרסום' }).click();
  await Promise.all([
    page.waitForEvent('load'),
    banner(page).getByRole('button', { name: 'שמירת ההגדרות' }).click(),
  ]);
  await ready(page);
  await page.waitForTimeout(500);
  expect(seen.loads).toBe(loads + 1);
});

test('the policies say what is used', async ({ page }) => {
  await page.goto('/cookies');
  await expect(page.locator('#marketing')).toContainText('הפיקסל של Meta');
  await expect(page.locator('#marketing')).toContainText('Google Analytics');
  await expect(page.getByText('אנחנו לא משתמשים בעוגיות פרסום')).toHaveCount(0);
  await expect(page.getByText('31 בדצמבר 2026').first()).toBeVisible();
  await page.goto('/privacy');
  await expect(page.locator('#cookies')).toContainText('Google (Tag Manager)');
});

test.describe('in Israel', () => {
  test.use(ISRAEL);

  test('runs from the first moment, whatever was chosen, and the notice only informs', async ({
    page,
    context,
  }) => {
    const seen = await container(context);
    // a refusal from the time the notice still asked
    await context.addCookies([
      {
        name: 'cookie_consent',
        value: encodeURIComponent(JSON.stringify({ v: 2, media: true, marketing: false, recording: false })),
        url: test.info().project.use.baseURL!,
      },
    ]);
    await page.goto('/');
    await ready(page);
    await expect.poll(() => names(seen.events)).toContain('inv_page_view');
    await expect.poll(() => seen.ga.filter((c) => c[1] === 'page_view')).toHaveLength(1);
    await expect(banner(page)).toContainText('האתר משתמש בעוגיות');
    await expect(banner(page).getByRole('button')).toHaveCount(1);
    await banner(page).getByRole('button', { name: 'הבנתי' }).click();
    await expect(banner(page)).toHaveCount(0);
    await page.reload();
    await ready(page);
    await expect.poll(() => seen.loads).toBe(2);
    await expect(banner(page)).toHaveCount(0);
    // the settings: measurement is listed as always on, external content can still be turned off
    await page.goto('/cookies');
    await ready(page);
    await page.getByRole('button', { name: 'הגדרות עוגיות' }).click();
    await expect(banner(page)).toContainText('מדידה, הקלטה ופרסום');
    await expect(banner(page).getByRole('switch')).toHaveCount(1);
  });

  test('on the sign-up page nothing covers the notice, wide screens’ side panel included', async ({
    page,
    context,
  }) => {
    await container(context);
    if (test.info().project.name === 'desktop') await page.setViewportSize({ width: 1904, height: 905 });
    for (const path of ['/login', '/signup']) {
      await page.goto(path);
      await ready(page);
      await banner(page).getByRole('link').click({ trial: true });
      await banner(page).getByRole('button', { name: 'הבנתי' }).click({ trial: true });
    }
    await page.screenshot({ path: test.info().outputPath('notice.png') });
    await banner(page).getByRole('button', { name: 'הבנתי' }).click();
    await expect(banner(page)).toHaveCount(0);
  });
});
