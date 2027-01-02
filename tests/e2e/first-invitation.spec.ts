import { expect, test } from '@playwright/test';
import { HERO_DESIGNS, demoSlug } from '../../src/features/site/home/HeroDesigns';

// The way most new hosts come: an ad, on a phone. The home page's first screen → a design's live demo →
// "create one like this" → signing up → that design → its details → the editor → published.

test.skip(({ viewport }) => (viewport?.width ?? 0) >= 640, 'the first screen’s designs are for phones');

const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` });
};

test('from the home page to a published invitation, on a phone', async ({ page }) => {
  test.setTimeout(150_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await page.getByTestId('cookie-banner').getByRole('button', { name: 'אישור הכל' }).click();

  // the button and the first designs are on the screen before any scrolling; nothing is wider than it
  await expect(page.getByRole('main').getByRole('link', { name: 'יצירת הזמנה בחינם' })).toBeInViewport({
    ratio: 1,
  });
  const design = page.locator('#hero-designs').getByRole('link', { name: 'חתונה' });
  await expect(design).toBeInViewport({ ratio: 0.9 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  // its live demo: the button comes in once the envelope is open
  await design.click();
  await page.waitForURL(/\/i\/demo-kalanit/);
  const cta = page.getByTestId('demo-cta');
  await expect(cta).toBeHidden();
  await page.locator('.cover-tap').click();
  await expect(cta).toBeVisible({ timeout: 15_000 });
  await expect(cta).toHaveText(/יוצרים הזמנה כזאת בחינם/);
  await shot(page, 'demo');
  await cta.click();

  // signing up comes back to this very design
  await page.waitForURL(/\/signup\?next=/);
  await page.fill(
    'input[name=email]',
    `first-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
  );
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations\/new\?template=kalanit/);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'כלנית' })).toBeVisible();
  await shot(page, 'preview');
  await dialog.getByRole('button', { name: /^(מילוי ידני|שימוש בעיצוב הזה)$/ }).click();

  await dialog.getByRole('button', { name: 'המשך' }).click();
  await dialog.getByLabel('שם 1').fill('נועה');
  await dialog.getByLabel('שם 2').fill('איתי');
  await dialog.getByLabel('תאריך').fill('2027-06-17');
  await shot(page, 'details');
  // the hour is filled in until the host changes it
  await expect(dialog.getByLabel('שעה')).toHaveValue('19:00');
  await dialog.getByRole('button', { name: 'המשך' }).click();
  await shot(page, 'language');
  await dialog.getByRole('button', { name: 'יצירת ההזמנה' }).click();

  await page.waitForURL(/\/app\/invitations\/[0-9a-f-]{36}\/edit$/, { timeout: 30_000 });
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  // what they made, before any form; a tap on its text opens that text's field
  const made = page.frameLocator('iframe[title="תצוגה מקדימה של ההזמנה"]').locator('h1.names');
  await expect(made).toBeVisible({ timeout: 30_000 });
  await expect(made).toContainText('נועה');
  await expect(page.getByText('ההזמנה שלכם מוכנה').first()).toBeVisible();
  await page.waitForTimeout(1200);
  await shot(page, 'editor');
  await made.click();
  await expect(page.getByRole('heading', { level: 2, name: 'המסך הראשי' })).toBeVisible();

  // what is missing is one tap away, then it is out
  await page.getByTitle('פרסום').click();
  await shot(page, 'publish-missing');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /שם המקום/ })
    .click();
  await page.getByRole('textbox', { name: 'שם המקום' }).fill('אחוזת הגפן');
  await page.getByRole('textbox', { name: 'כתובת', exact: true }).fill('דרך הכרמים 12, זכרון יעקב');
  await shot(page, 'venue');
  await expect(page.getByRole('status').filter({ hasText: 'כל השינויים נשמרו' })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByTitle('פרסום').click();
  const publish = page.getByRole('dialog').getByRole('button', { name: 'פרסום', exact: true });
  await expect(publish).toBeEnabled({ timeout: 15_000 });
  await shot(page, 'publish');
  await publish.click();
  await page.waitForTimeout(2500);
  await shot(page, 'published');
  await expect(page.getByText(/ההזמנה (באוויר|פורסמה)/).first()).toBeVisible({ timeout: 20_000 });
});

test('the designs of the first screen each have a demo with the button; a host’s own invitation has none', async ({
  page,
}) => {
  for (const { id, type } of HERO_DESIGNS) {
    const res = await page.request.get(`/i/${demoSlug(id, type)}?lang=he`);
    expect(res.status(), id).toBe(200);
    expect(await res.text()).toContain('data-testid="demo-cta"');
  }
  // inside the site's own phone it stays away
  await page.goto('/');
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await page.locator('#sample').scrollIntoViewIfNeeded();
  const framed = page.frameLocator('#sample iframe');
  await expect(framed.getByTestId('demo-cta')).toBeHidden({ timeout: 15_000 });
});
