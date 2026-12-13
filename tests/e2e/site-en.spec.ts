import { expect, test, type Locator, type Page } from '@playwright/test';

// The English site: a visitor who lands on /en stays in English, section links from the inner pages
// land on their section, the tab's title of a "not found", one date format, a jump to a section that
// lands on it, and the accessibility tab clear of the start of the lines on a phone.

const hydrated = (page: Page) => page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
const phone = () => test.info().project.name === 'mobile';
/** The visitor's UI language, as the language switch sets it (for the whole site). */
const uiLang = (page: Page, value: 'he' | 'en') =>
  page
    .context()
    .addCookies([{ name: 'ui_lang', value, url: new URL('/', test.info().project.use.baseURL).href }]);

/** Where a section's top is on the screen (64: just under the sticky header). */
const topOf = (page: Page, id: string) =>
  page.locator(`#${id}`).evaluate((el) => Math.round(el.getBoundingClientRect().top));

/** A link of the header: in the menu on a phone. */
async function headerLink(page: Page, name: string): Promise<Locator> {
  const header = page.getByRole('banner');
  if (!phone()) return header.getByRole('navigation').getByRole('link', { name, exact: true });
  await header.getByRole('button', { name: 'Menu', exact: true }).click();
  return page.locator('#site-menu').getByRole('link', { name, exact: true });
}

const apart = (p: { x: number; y: number; width: number; height: number }, a: typeof p) =>
  p.x >= a.x + a.width || a.x >= p.x + p.width || p.y >= a.y + a.height || a.y >= p.y + p.height;

test('a visitor who opens /en first stays in English; a language already chosen stays', async ({
  page,
  context,
}) => {
  await page.goto('/en');
  await hydrated(page);
  const lang = async () => (await context.cookies()).find((c) => c.name === 'ui_lang')?.value;
  expect(await lang()).toBe('en');
  await page.getByTestId('cookie-banner').getByRole('button', { name: 'Essential only' }).click();
  await page.getByRole('link', { name: 'Create an invitation for free' }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  // the policies too, and their logo leads to the English home page
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible();
  await expect(page.getByRole('banner').locator('a[href="/en"]')).toHaveCount(1);

  // a visitor who chose Hebrew is sent to the Hebrew page, and keeps Hebrew
  await uiLang(page, 'he');
  await page.goto('/en');
  await expect(page).toHaveURL(/\/$/);
  expect(await lang()).toBe('he');
});

test('section links on an English inner page land on the English home page’s section', async ({ page }) => {
  await uiLang(page, 'en');
  await page.goto('/privacy');
  await hydrated(page);
  await page.getByTestId('cookie-banner').getByRole('button', { name: 'Essential only' }).click();
  // the header leads straight to /en#pricing
  await (await headerLink(page, 'Pricing')).click();
  await expect(page).toHaveURL(/\/en#pricing$/);
  await hydrated(page);
  await expect.poll(() => topOf(page, 'pricing')).toBeGreaterThanOrEqual(56);
  await expect.poll(() => topOf(page, 'pricing')).toBeLessThanOrEqual(72);

  // the footer's /#faq goes through the Hebrew page, which sends it on with its #section
  await page.goto('/privacy');
  await hydrated(page);
  await page.getByRole('contentinfo').getByRole('link', { name: 'FAQ', exact: true }).click();
  await expect(page).toHaveURL(/\/en#faq$/);
  await hydrated(page);
  await expect.poll(() => topOf(page, 'faq')).toBeLessThanOrEqual(72);
});

test('the menu’s sections, one after the other, land each just under the header', async ({ page }) => {
  await page.goto('/en');
  await hydrated(page);
  await page.getByTestId('cookie-banner').getByRole('button', { name: 'Essential only' }).click();
  for (const [name, id] of [
    ['Live sample', 'sample'],
    ['How it works', 'how'],
    ['Designs', 'designs'],
    ['Pricing', 'pricing'],
    ['FAQ', 'faq'],
  ] as const) {
    await (await headerLink(page, name)).click();
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    // still there once the sections above it have been drawn
    await page.waitForTimeout(800);
    const top = await topOf(page, id);
    expect(top, `#${id} on screen`).toBeLessThanOrEqual(72);
    expect(top, `#${id} on screen`).toBeGreaterThanOrEqual(id === 'sample' ? -1 : 56);
  }
});

test('English: a “not found” has an English tab title; the scenes write the date day first', async ({
  page,
}) => {
  await uiLang(page, 'en');
  const res = await page.goto('/legal/no-such-document/1');
  expect(res?.status()).toBe(404);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveTitle('Page not found · Badook');

  await page.goto('/en');
  const how = page.locator('#how');
  await expect(how).toContainText('17.06.2027');
  await expect(how).not.toContainText('06.17.2027');
});

test('the accessibility tab: in English at the end edge, clear of the lines and the video button', async ({
  page,
}) => {
  await page.goto('/en');
  await hydrated(page);
  await page.getByTestId('cookie-banner').getByRole('button', { name: 'Accept all' }).click();
  const a11y = page.getByTestId('a11y-button');
  const width = page.viewportSize()!.width;
  const box = (await a11y.boundingBox())!;
  if (phone()) expect(Math.round(box.x + box.width)).toBe(width);
  // on a tablet or a computer too it floats at the end edge, where English lines end
  else expect(width - (box.x + box.width)).toBeLessThan(40);

  // the first screen's pause button never goes under it
  const pause = page.getByRole('button', { name: 'Pause the background video' });
  for (const y of [0, 200, 300, 400, 450, 500, 600]) {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    const [p, a] = [await pause.boundingBox(), await a11y.boundingBox()];
    if (!p || !a) continue;
    expect(apart(p, a), `the pause button under the accessibility button at scrollY ${y}`).toBe(true);
  }

  if (!phone()) return;
  // the footer's links start at the left: the tab, halfway down, covers none of them
  const footer = page.getByRole('contentinfo');
  for (const name of ['FAQ', 'Pricing', 'Privacy policy']) {
    const link = footer.getByRole('link', { name, exact: true });
    await link.evaluate((el) => {
      const r = el.getBoundingClientRect();
      window.scrollBy(0, r.top + r.height / 2 - window.innerHeight / 2);
    });
    const [l, a] = [(await link.boundingBox())!, (await a11y.boundingBox())!];
    expect(apart(l, a), `${name} under the accessibility tab`).toBe(true);
  }

  // in Hebrew it stays at the left edge
  await uiLang(page, 'he');
  await page.goto('/');
  await hydrated(page);
  expect((await page.getByTestId('a11y-button').boundingBox())!.x).toBe(0);
});
