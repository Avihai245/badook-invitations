import { expect, test, type Page } from '@playwright/test';
import { Client } from 'pg';
import { takesReplies } from '../support/phase5b';

// Two gaps the button-by-button walk found: archiving a live invitation took it offline in one tap
// (now it asks first, from the settings and from the list's menu; restoring stays one tap), and the
// guests' count explanation (ⓘ) opened only on hover, so a tap on a phone showed nothing.

const admin = new URL(
  process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/postgres',
);
const DB_URL = Object.assign(new URL(admin), {
  pathname: `/${process.env.PW_DB_NAME || 'badook_e2e'}`,
}).toString();

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: DB_URL });
  await c.connect();
  try {
    return (await c.query(text, params)).rows as T[];
  } finally {
    await c.end();
  }
}

const status = async (id: string) =>
  (await sql<{ status: string }>(`select status from invitations where id = $1`, [id]))[0]?.status;

async function open(page: Page, url: string) {
  await page.goto(url);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
}

async function signUpWithInvitation(page: Page) {
  await page.goto('/signup');
  await page.fill(
    'input[name=email]',
    `archive-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
  );
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  const id = await page.evaluate(async () => {
    const res = await fetch('/api/invitations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        templateId: 'sahar-bordeaux',
        eventType: 'wedding',
        locales: ['he'],
        defaultLocale: 'he',
        hosts: { primary: { he: 'נועה' }, secondary: { he: 'איתי' } },
        date: '2027-06-17',
        startTime: '19:30',
        timezone: 'Asia/Jerusalem',
      }),
    });
    return ((await res.json()) as { id: string }).id;
  });
  await sql(`update invitations set status = 'published', published_at = now() where id = $1`, [id]);
  return id;
}

test.describe('archiving asks first', () => {
  test('from the settings: cancel keeps it live, confirm archives, restore is one tap', async ({ page }) => {
    const id = await signUpWithInvitation(page);
    await open(page, `/app/invitations/${id}/settings`);

    const archiveButton = page.getByRole('main').getByRole('button', { name: 'העברה לארכיון', exact: true });
    await archiveButton.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('להעביר את');
    await expect(dialog).toContainText('האורחים לא יוכלו לפתוח אותה');
    await dialog.getByRole('button', { name: 'ביטול' }).click();
    await expect(dialog).toBeHidden();
    expect(await status(id)).toBe('published');

    await archiveButton.click();
    await page.getByTestId('archive-confirm').click();
    await expect(page.getByText('ההזמנה הועברה לארכיון').first()).toBeVisible();
    await expect.poll(() => status(id)).toBe('archived');

    // restoring: no question asked
    await page.getByRole('main').getByRole('button', { name: 'החזרה מהארכיון' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(() => status(id)).not.toBe('archived');
  });

  test("from the list's menu", async ({ page }) => {
    const id = await signUpWithInvitation(page);
    await open(page, '/app/invitations?all=1');
    await page.getByRole('button', { name: 'אפשרויות נוספות' }).first().click();
    await page.getByRole('menuitem', { name: 'העברה לארכיון' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('להעביר את');
    expect(await status(id)).toBe('published');
    await page.getByTestId('archive-confirm').click();
    await expect.poll(() => status(id)).toBe('archived');
  });
});

test.describe('the guests count explanation', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('opens on a tap', async ({ page }) => {
    const id = await signUpWithInvitation(page);
    await takesReplies(id);
    const added = await page.evaluate(async (invitationId) => {
      const res = await fetch(`/api/invitations/${invitationId}/guests`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ guests: [{ name: 'דנה לוי', phone: '050-1234567' }] }),
      });
      return res.status;
    }, id);
    expect(added).toBe(200);
    await open(page, `/app/invitations/${id}/guests`);
    await expect(page.getByTestId('guests-count-info')).toHaveAccessibleName('הסבר: סיכום הגעה');
    await page.getByTestId('guests-count-info').tap();
    await expect(page.getByText('הספירה כאן היא של אנשים')).toBeVisible();
  });
});
