import { expect, test, type Page } from '@playwright/test';
import { GUIDE_FAQ, GUIDE_ARTICLES } from '@/features/guide/articles';
import { LOCAL, api, newHost } from '../support/phase5b';

// The public guides (/guides, /en/guides): the list, the search with an answer and without one, an
// article with its pictures and links, the other language, the links into the app (/app/go/<screen>),
// and a question brought from the guides to the support chat.

const ready = async (page: Page, url: string) => {
  await page.goto(url);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
};

test('the guides’ page lists every guide and 30 questions, and its search finds the right one', async ({
  page,
}) => {
  await ready(page, '/guides');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const main = page.getByRole('main');
  for (const a of GUIDE_ARTICLES)
    await expect(main.locator(`a[href="/guides/${a.slug}"]`).first(), a.slug).toBeAttached();
  expect(GUIDE_FAQ).toHaveLength(30);
  await expect(main.locator('#faq details')).toHaveCount(30);

  // nothing of the search is downloaded before someone uses it
  const field = page.getByTestId('guides-search-field');
  const index = page.waitForResponse('**/guides-data/he');
  await field.fill('אקסל');
  await index;
  const results = page.getByTestId('guides-results');
  await expect(results.locator('a').first()).toHaveAttribute('href', '/guides/import-guests');
  await field.press('Enter');
  await page.waitForURL('**/guides/import-guests');
  await expect(page.getByTestId('guide-article')).toBeVisible();

  // no answer: the assistant, with the same words
  await ready(page, '/guides?q=קקטוסים');
  await expect(page.locator('a[href^="/app/support#ask="]')).toBeVisible();
});

test('an article: its pictures load in their own size, its links work, and it has the other language', async ({
  page,
}) => {
  await ready(page, '/guides/import-guests');
  const article = page.getByTestId('guide-article');
  const pictures = article.locator('figure img');
  expect(await pictures.count()).toBeGreaterThan(1);
  for (const img of await pictures.all()) {
    await img.scrollIntoViewIfNeeded();
    await expect
      .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 300))
      .toBe(true);
    expect(await img.getAttribute('alt')).toBeTruthy();
  }
  for (const href of await article
    .locator('a[href^="/guides/"]')
    .evaluateAll((l) => l.map((a) => a.getAttribute('href')!)))
    expect((await page.request.get(href)).status(), href).toBe(200);
  // the page isn't wider than the screen
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);

  await ready(page, '/en/guides/import-guests');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Upload your guest list from Excel');
  await expect(page.locator('link[hreflang="he"]')).toHaveAttribute('href', /\/guides\/import-guests$/);
  // an address that isn't a guide: the search
  await page.goto('/guides/no-such-guide');
  await expect(page).toHaveURL(/\/guides$/);
});

test('a guide’s "open in the app" leads to that screen of the reader’s event', async ({ page }) => {
  test.skip(!LOCAL, 'signs up on the local stack');
  const host = await newHost(page, 'guides', 'pro');
  await ready(page, '/guides/import-guests');
  await page.getByTestId('guide-go').click();
  await page.waitForURL(`**/app/invitations/${host.id}/guests`);

  // the older address of a guide
  await page.goto('/app/guide/import-guests');
  await expect(page).toHaveURL(/\/guides\/import-guests$/);

  // two events: they choose which
  const second = await api<{ id: string }>(page, `/api/invitations/${host.id}/duplicate`, 'POST', {});
  expect(second.status).toBeLessThan(300);
  await page.goto('/app/go/seating');
  await expect(page.getByTestId('go-pick').getByRole('link')).toHaveCount(2);

  // a question with no guide goes to the chat, ready to send
  await page.goto(`/app/support#ask=${encodeURIComponent('איך משנים את השיר?')}`);
  await expect(page.getByTestId('support-input')).toHaveValue('איך משנים את השיר?');
});
