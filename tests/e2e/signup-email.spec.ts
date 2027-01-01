import { expect, test } from '@playwright/test';
import { open } from '../support/phase5b';

// A mistyped mail provider is caught before the account is made: its confirmation email could never come.
test('signing up with a mistyped mail provider offers the right address, and one press fixes it', async ({
  page,
}) => {
  const name = `typo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await open(page, '/signup');
  await page.fill('input[name=email]', `${name}@gamil.com`);
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  const suggestion = page.getByTestId('email-suggestion');
  await expect(suggestion).toContainText(`${name}@gmail.com`);
  await page.screenshot({ path: test.info().outputPath('signup-suggestion.png') });
  await suggestion.getByRole('button', { name: 'כן, לתקן' }).click();
  await expect(page.locator('input[name=email]')).toHaveValue(`${name}@gmail.com`);
  await expect(suggestion).toHaveCount(0);
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
});
