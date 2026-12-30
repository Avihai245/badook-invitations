import { expect, test, type Page } from '@playwright/test';

// The button in the sign-up and password reset emails (/auth/confirm): signs in by itself in a browser
// that never saw the sign-up, survives a scanner that only fetches the address, and a second opening.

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
