import { expect, test } from '@playwright/test';

// The home page: the pitch over a background video, the live sample in a phone (with and without a
// background video), the designs, pricing and questions; signed-in hosts go straight to their invitations.

test('a visitor sees the pitch and the way in; a signed-in host goes to the invitations', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await expect(
    page.getByRole('heading', { level: 1, name: 'הזמנות דיגיטליות שמרגשות את האורחים' }),
  ).toBeVisible();
  // the first screen and the closing band lead to signing up
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: 'יצירת הזמנה בחינם' })).toHaveAttribute('href', '/signup');
  await expect(main.getByRole('link', { name: 'יצירת הזמנה', exact: true })).toHaveAttribute(
    'href',
    '/signup',
  );
  // sign in: in the header on wide screens, in the menu on phones
  const header = page.getByRole('banner');
  const inMenu = !(await header.getByRole('link', { name: 'כניסה' }).first().isVisible());
  if (inMenu) await header.getByRole('button', { name: 'תפריט' }).click();
  await expect(header.getByRole('link', { name: 'כניסה' }).filter({ visible: true })).toHaveAttribute(
    'href',
    '/login',
  );
  if (inMenu) await page.keyboard.press('Escape');
  // every design, as its invitation's first screen; "all designs" comes back to the gallery after signing up
  await expect(page.getByRole('heading', { level: 2, name: 'עיצובים לכל אירוע' })).toBeVisible();
  await expect(main.getByRole('link', { name: 'לכל העיצובים' })).toHaveAttribute(
    'href',
    '/signup?next=%2Fapp%2Finvitations%2Fnew%3Fgallery%3D1',
  );
  for (const name of [
    'סהר בורדו',
    'ניירת זהב',
    'חוף קיסריה',
    'רמון בשקיעה',
    // the second and third rows: the special designs
    'פריחת לילה',
    'ניאון',
    'מרקש',
    'חד־קרן',
    'גטסבי',
    'קלף',
    'בלט',
    'בציר',
  ])
    await expect(main.getByText(name, { exact: true })).toBeAttached();
  // the plans, with their prices
  const pricing = page.locator('#pricing');
  await expect(pricing.getByRole('heading', { level: 3, name: 'Pro' })).toBeAttached();
  await expect(pricing.locator('[data-plan="pro"]')).toContainText('49');
  await expect(pricing.locator('[data-plan="business"]')).toContainText('149');
  await expect(pricing.locator('[data-plan="free"]')).toContainText('עד 150 מוזמנים בכל הזמנה');
  // what a capability does, in words; then what an invitation costs here and elsewhere, no service named
  await expect(pricing.locator('[data-plan="pro"]')).toContainText('האורחים סורקים קוד QR');
  await expect(pricing.locator('[data-plan="business"]')).toContainText('כל מה שב־Pro, ועוד:');
  const compare = pricing.getByTestId('price-compare');
  await expect(compare).toContainText('בחינם');
  await expect(compare).toContainText('החל מ־');
  await expect(compare.getByRole('row')).toHaveCount(14);

  await main.getByRole('link', { name: 'יצירת הזמנה בחינם' }).click();
  await page.waitForURL(/\/signup$/);
  await page.fill(
    'input[name=email]',
    `home-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
  );
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await page.goto('/');
  await page.waitForURL(/\/app\/invitations$/);
});

test('the sample invitation in a phone: without and with the YouTube video; external content can be turned off', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  // the first screen's link goes to the sample (on a phone its designs are there instead)
  const toSample = page.getByRole('link', { name: 'לצפייה בהזמנה לדוגמה' });
  if ((page.viewportSize()?.width ?? 0) < 640) await expect(toSample).toHaveCount(0);
  else await expect(toSample).toHaveAttribute('href', '#sample');
  // the first screen's background: its still, then the player by itself (nobody touched the page),
  // from 3:27 (YouTube's privacy-enhanced mode)
  await expect(page.getByTestId('site-hero-video')).toHaveAttribute(
    'src',
    /youtube-nocookie\.com\/embed\/5GvcO2lufGU\?.*cc_load_policy=0.*start=207/,
  );

  const banner = page.getByTestId('cookie-banner');
  await expect(banner).toBeVisible();
  const sample = page.locator('#sample');
  await sample.scrollIntoViewIfNeeded();
  const phone = sample.locator('iframe');
  await expect(phone).toHaveAttribute('src', '/i/noa-and-itay-classic?lang=he');
  await expect(phone).toHaveAttribute('title', 'הזמנה לדוגמה בטלפון · בלי סרטון');
  // exactly a phone's screen, whatever the visitor's screen
  expect(await phone.evaluate((el) => [el.clientWidth, el.clientHeight])).toEqual([390, 844]);
  expect((await page.request.get('/i/noa-and-itay-classic?lang=he')).status()).toBe(200);

  // with a video: the same invitation, playing the video from 3:27
  await sample.getByRole('radio', { name: 'עם סרטון ברקע' }).click();
  await expect(sample.getByTestId('sample-points')).toContainText('3:27');
  await expect(sample.locator('iframe')).toHaveAttribute('src', '/i/noa-and-itay-video?lang=he&open=1');
  expect((await page.request.get('/i/noa-and-itay-video?lang=he')).status()).toBe(200);
  const invitation = page.frameLocator('#sample iframe');
  await expect(invitation.locator('.hero-embed iframe')).toHaveAttribute(
    'src',
    /youtube-nocookie\.com\/embed\/5GvcO2lufGU\?.*start=207/,
  );

  // "essential only" turns external content off: a still instead of both videos…
  await banner.getByRole('button', { name: 'רק חיוניות' }).click();
  await expect(banner).toBeHidden();
  await expect(page.getByTestId('site-hero-video')).toHaveCount(0);
  await expect(sample.getByText('כיביתם תוכן חיצוני, ולכן הסרטון מיוטיוב לא מוצג כאן.')).toBeVisible();
  // …until the visitor allows it again
  await sample.getByRole('button', { name: 'אישור והצגת הסרטון' }).click();
  await expect(sample.locator('iframe')).toHaveAttribute('src', '/i/noa-and-itay-video?lang=he&open=1');
  await expect(page.getByTestId('site-hero-video')).toHaveAttribute('src', /embed\/5GvcO2lufGU\?.*start=207/);
});

test('the demo video plays by itself as the page opens; with reduced motion it stays on its poster', async ({
  page,
}, testInfo) => {
  const file = testInfo.project.name === 'mobile' ? /badook-demo-portrait/ : /badook-demo\./;
  const state = () =>
    page
      .getByTestId('demo-video')
      .locator('video')
      .evaluate((v: HTMLVideoElement) => ({ src: v.currentSrc, on: !v.paused && v.currentTime > 0 }));
  await page.goto('/');
  // on a phone it can start below the fold, where browsers hold a muted video until it shows
  await expect.poll(async () => (await state()).src).toMatch(file);
  await page.getByTestId('demo-video').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect.poll(async () => (await state()).on).toBe(true);
  await expect(page.getByTestId('demo-video').locator('img').first()).toHaveClass(/opacity-0/);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  expect(await state()).toEqual({ src: '', on: false });
});

test('the first screen: its video can be paused from the first screen, clear of the accessibility button', async ({
  page,
}, testInfo) => {
  const phone = testInfo.project.name === 'mobile';
  await page.goto('/');
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await page.getByTestId('cookie-banner').getByRole('button', { name: 'אישור הכל' }).click();
  const pause = page.getByRole('button', { name: 'עצירת סרטון הרקע' });
  await expect(pause).toBeInViewport();
  // on a phone the first screen's content runs past its bottom: no scroll cue down there
  const cue = page.getByRole('link', { name: 'לגלול להמשך' });
  if (phone) await expect(cue).toBeHidden();
  else await expect(cue).toBeInViewport();
  // the accessibility button floats halfway down the left edge: the pause button never goes under it
  const a11y = page.getByTestId('a11y-button');
  for (const y of [0, 200, 300, 400, 450, 500, 600]) {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    const [p, a] = [await pause.boundingBox(), await a11y.boundingBox()];
    if (!p || !a) continue;
    const apart =
      p.x >= a.x + a.width || a.x >= p.x + p.width || p.y >= a.y + a.height || a.y >= p.y + p.height;
    expect(apart, `the pause button under the accessibility button at scrollY ${y}`).toBe(true);
  }
});

test('what is new: AI seating, the event’s Instagram and the way to the table, reached from the first screen', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await page.getByTestId('cookie-banner').getByRole('button', { name: 'אישור הכל' }).click();
  // (not on a phone's first screen: there the menu leads to it)
  if ((page.viewportSize()?.width ?? 0) < 640) {
    const header = page.getByRole('banner');
    await header.getByRole('button', { name: 'תפריט' }).click();
    await header.getByRole('link', { name: 'מה חדש' }).filter({ visible: true }).click();
  } else await page.getByRole('main').getByRole('link', { name: 'חדש: סידור שולחנות' }).click();
  const news = page.locator('#new');
  await expect(news.getByRole('heading', { level: 2, name: 'כזה אירוע עוד לא ראיתם' })).toBeInViewport();
  for (const [key, name] of [
    ['seating', 'סידור שולחנות ב־AI'],
    ['gallery', 'אינסטגרם לאירוע'],
    ['way', 'ניווט לשולחן'],
  ] as const) {
    const card = news.locator(`[data-news="${key}"]`);
    await card.scrollIntoViewIfNeeded();
    await expect(card).toContainText(name);
    await expect(card).toContainText('כלול ב־Pro');
    // its scene plays while it is on the screen
    await expect(card.locator('.nx-scene')).toHaveAttribute('data-play', '');
  }
  // the cards never make the page wider than the screen
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await expect(news.getByRole('link', { name: 'מה כלול בכל חבילה' })).toHaveAttribute('href', '#pricing');
});

test('the tour opened from the first screen gives the focus back to its button', async ({ page }) => {
  await page.goto('/');
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await page.getByTestId('cookie-banner').getByRole('button', { name: 'אישור הכל' }).click();
  const watch = page.getByTestId('demo-video').getByRole('button', { name: 'צפו עם קול' });
  const dialog = page.getByRole('dialog', { name: 'סיור מלא במערכת' });
  // from the keyboard, closed with Esc
  await watch.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(watch).toBeFocused();
  // a click or a tap, closed with its X
  await watch.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'סגירה' }).click();
  await expect(dialog).toBeHidden();
  await expect(watch).toBeFocused();
});

test('the designs show three rows at a time; the button opens three more, until all are open', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await page.getByTestId('cookie-banner').getByRole('button', { name: 'אישור הכל' }).click();
  const grid = page.locator('#designs-grid');
  const more = page.locator('#designs-more').getByRole('button', { name: 'לעוד דוגמאות' });
  const cards = grid.locator(':scope > li');
  const shown = () => cards.evaluateAll((all) => all.filter((c) => c.getClientRects().length > 0).length);
  await more.scrollIntoViewIfNeeded();
  const step = 3 * (page.viewportSize()!.width >= 1024 ? 4 : 2);
  // the rest of the cards are in, hidden
  await expect.poll(() => cards.count()).toBeGreaterThan(12);
  const total = await cards.count();
  expect(await shown()).toBe(step);
  await more.click();
  await expect.poll(shown).toBe(2 * step);
  // a card that opened gets its poster
  // (a phone shows cards 3 and 4 last of the first twelve: designs-rows.ts)
  const opened = cards.nth(step === 6 ? 8 : step);
  await opened.scrollIntoViewIfNeeded();
  await expect
    .poll(() => opened.locator('[data-poster]').evaluate((p) => p.childElementCount))
    .toBeGreaterThan(0);

  // a reload keeps what was open (the page itself starts at its top)
  await page.reload();
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  // the page holds its top until the visitor does something (home-boot.ts)
  await page.keyboard.press('Shift');
  await more.scrollIntoViewIfNeeded();
  await expect.poll(shown).toBe(2 * step);

  // the rest of the cards are in again (a phone's first two steps are in the page's own HTML)
  await expect.poll(() => cards.count()).toBe(total);

  // from the keyboard: the focus goes on to the first card that opened
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(cards.nth(2 * step).getByRole('link')).toBeFocused();
  for (let n = 3 * step; n < total; n += step) await more.click();
  expect(await shown()).toBe(total);
  await expect(more).toBeHidden();
});

test('the page opens at its top on a reload, also after a menu link; Back after a link returns to the place', async ({
  page,
}) => {
  const ready = async () => {
    await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
    await page.waitForLoadState('load');
    // the browser's own restoring comes about the load, and the sections after the first screens
    await page.waitForTimeout(1500);
  };
  const y = () => page.evaluate(() => Math.round(window.scrollY));
  const toDesigns = () =>
    page.locator('#designs-grid').evaluate((el) => el.scrollIntoView({ behavior: 'instant' }));
  await page.goto('/');
  await ready();
  await toDesigns();
  await expect.poll(y).toBeGreaterThan(1000);
  await page.reload();
  await ready();
  expect(await y()).toBe(0);

  await page
    .locator('a[href$="#pricing"]')
    .first()
    .evaluate((a: HTMLElement) => a.click());
  await expect.poll(y).toBeGreaterThan(1000);
  await page.reload();
  await ready();
  expect(await y()).toBe(0);
  expect(new URL(page.url()).hash).toBe('');

  await toDesigns();
  await page.waitForTimeout(500);
  await page.locator('footer a[href="/terms"]').evaluate((a: HTMLElement) => a.click());
  await page.waitForURL('**/terms');
  await page.goBack();
  await expect(page.locator('#designs-grid')).toBeInViewport();

  // an address opened with a #section still lands on it
  await page.goto('about:blank');
  await page.goto('/#pricing');
  await expect(page.locator('#pricing')).toBeInViewport();
});

test('Back with "how it works" on screen hydrates cleanly and draws its designs', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  const how = page.locator('#how');
  await how.scrollIntoViewIfNeeded();
  const fan = how.locator('[data-poster]');
  await expect(fan).toHaveCount(3);
  const drawn = () => fan.evaluateAll((posters) => posters.map((p) => p.childElementCount > 0));
  // (filled once the section has hydrated, which React does after the rest of the page, when idle)
  await expect.poll(drawn, { timeout: 15_000 }).toEqual([true, true, true]);
  // Back after a link comes back here: the posters are near the screen while the section hydrates — after
  // the rest of the page (its own <Suspense>); a poster filled before that broke its hydration (#418)
  // and React drew the section again with empty posters
  await page.locator('footer a[href="/terms"]').evaluate((a: HTMLElement) => a.click());
  await page.waitForURL('**/terms');
  await page.goBack();
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  // the section has hydrated: its scenes on screen play (Play sets data-play from an effect)
  await how.scrollIntoViewIfNeeded();
  await expect(how.locator('[data-play]').first()).toBeAttached({ timeout: 15_000 });
  await expect.poll(drawn, { timeout: 15_000 }).toEqual([true, true, true]);
  expect(errors.filter((m) => /#418|hydrat/i.test(m))).toEqual([]);
});

test('on a phone: the menu closes on a tap outside it or a scroll; a feature picked low in the list shows its scene', async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'mobile',
    'the menu and the stacked feature list are for narrow screens',
  );
  await page.goto('/');
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await page.getByTestId('cookie-banner').getByRole('button', { name: 'אישור הכל' }).click();
  const header = page.getByRole('banner');
  const menu = page.locator('#site-menu');
  // a tap on the page below it (the first screen's figures: nothing to follow there)
  await header.getByRole('button', { name: 'תפריט' }).click();
  await expect(menu).toBeVisible();
  await page.getByRole('main').getByText('עברית ואנגלית', { exact: true }).first().click();
  await expect(menu).toBeHidden();
  // the page scrolled away from it (the header is sticky: it would ride along over the content)
  await header.getByRole('button', { name: 'תפריט' }).click();
  await expect(menu).toBeVisible();
  await page.evaluate(() => window.scrollBy(0, 600));
  await expect(menu).toBeHidden();

  // the features: the phone is stacked above the list, so a pick low in the list brings it into view
  const tab = page.getByRole('tab', { name: /שמרו את התאריך/ });
  // down to it like a visitor, so the sections on the way are laid out at their real size: many
  // screens on a phone, so a step at once rather than toPass's growing waits
  await expect(async () => {
    await page.evaluate(() => window.scrollBy(0, 500));
    await expect(tab).toBeInViewport({ timeout: 100 });
  }).toPass({ timeout: 30_000, intervals: [50] });
  const panel = page.locator('#hx-spot-panel');
  await expect(panel).not.toBeInViewport({ ratio: 0.9 });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(panel).toBeInViewport({ ratio: 0.9 });
});

test('on a phone: the sign-up button stays at the bottom while scrolling, between the first screen and the closing section', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await page.getByTestId('cookie-banner').getByRole('button', { name: 'אישור הכל' }).click();
  const bar = page.getByTestId('signup-bar');
  // the first screen has the same button
  await expect(bar).toBeHidden();
  await page.locator('#sample').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, window.innerHeight * 1.5));
  if (testInfo.project.name !== 'mobile') {
    await expect(page.locator('html[data-signup-bar]')).toBeAttached();
    await expect(bar).toBeHidden();
    return;
  }
  await expect(bar).toBeVisible();
  await expect(bar).toBeInViewport({ ratio: 1 });
  // the closing section has its own button, and the footer under it stays clear
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(bar).toBeHidden({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  // a jump back up, over the closing section
  await page.evaluate(() => window.scrollTo(0, window.innerHeight * 1.5));
  await expect(bar).toBeVisible();
  await bar.getByRole('link', { name: 'יוצרים הזמנה בחינם' }).click();
  await expect(page).toHaveURL(/\/signup$/);
});
