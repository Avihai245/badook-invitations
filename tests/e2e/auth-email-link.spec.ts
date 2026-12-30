import { expect, test, type Browser, type Page } from '@playwright/test';

// The button in the sign-up and password reset emails (/auth/confirm): signs in by itself in a browser
// that never saw the sign-up, survives a scanner that only fetches the address, and a second opening.
// And "Continue with Google", left out only where Google refuses (Instagram's browser on Android).

const LOCAL = !process.env.PW_BASE_URL;
const SHIM = `http://127.0.0.1:${process.env.PW_SHIM_PORT || 54329}`;

async function emailLink(page: Page, type: 'signup' | 'recovery', next = '') {
  const headers = { apikey: 'local-secret', authorization: 'Bearer local-secret' };
  const email = `link-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  await page.request.post(`${SHIM}/auth/v1/admin/users`, {
    headers,
    data: { email, password: 'a-good-password', email_confirm: true },
  });
  const res = await page.request.post(`${SHIM}/auth/v1/admin/generate_link`, {
    headers,
    data: { email, type },
  });
  const { hashed_token } = (await res.json()) as { hashed_token: string };
  return `/auth/confirm?token_hash=${hashed_token}&type=${type}${next && `&next=${encodeURIComponent(next)}`}`;
}

test.describe('the button in our emails', () => {
  test.skip(!LOCAL, 'the links are made by the local stand-in');

  test('signs in by itself, and goes on to where the visitor was going', async ({ page }) => {
    const link = await emailLink(page, 'signup', '/app/account');
    // a mail scanner fetches the address first: the link still works after it
    expect((await page.request.get(link)).status()).toBe(200);
    await page.goto(link);
    await page.waitForURL(/\/app\/account$/);
    // the email opened again, signed in already
    await page.goto(link);
    await page.waitForURL(/\/app\/account$/);
    // and in a browser that isn't: a message, and the way in
    await page.context().clearCookies();
    await page.goto(link);
    await page.waitForURL(/\/login\?error=link_expired/);
  });

  test('a password reset goes on to choosing the password', async ({ page }) => {
    await page.goto(await emailLink(page, 'recovery'));
    await page.waitForURL(/\/auth\/update-password$/);
    await expect(page.locator('input[name=password]')).toBeVisible();
  });
});

test.describe('Continue with Google in Instagram’s browser', () => {
  const google = async (browser: Browser, userAgent: string, path: string) => {
    const context = await browser.newContext({ userAgent, locale: 'he-IL' });
    const page = await context.newPage();
    await page.goto(path);
    await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
    await expect(page.locator('input[name=email]')).toBeVisible();
    const shown = {
      button: await page.getByRole('button', { name: 'המשך עם Google' }).count(),
      hint: await page.getByTestId('google-elsewhere').count(),
    };
    await context.close();
    return shown;
  };
  const ANDROID =
    'Mozilla/5.0 (Linux; Android 10; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/159.0.0.0 Mobile Safari/537.36 Instagram 461.0.0.0.0 Android (37/17; 480dpi)';
  const IPHONE =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/23B85 Instagram 460.0.0.34.63 (iPhone16,2; iOS 26_1) Safari/604.1';

  test('left out on Android only', async ({ browser }) => {
    test.skip(!LOCAL, 'Google is switched on in the local stand-in');
    expect(await google(browser, ANDROID, '/signup')).toEqual({ button: 0, hint: 0 });
    expect(await google(browser, ANDROID, '/login')).toEqual({ button: 0, hint: 1 });
    expect(await google(browser, IPHONE, '/signup')).toEqual({ button: 1, hint: 0 });
  });
});
