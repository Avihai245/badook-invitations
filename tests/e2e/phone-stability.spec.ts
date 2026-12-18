import { expect, test, type Page } from '@playwright/test';
import { Client } from 'pg';

// What the owner reported from a phone, held by tests (it had none): fields don't zoom the page on
// focus (16px on touch screens), the editor reopens the same section after a reload instead of the
// cover, a form dialog keeps what was typed when the dimmed margin is tapped (that's how a phone puts
// the keyboard away), and the hero's location line and the closing line keep the hosts' own line
// breaks (the place, and its address under it).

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

async function open(page: Page, url: string) {
  await page.goto(url);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
}

async function signUpWithInvitation(page: Page) {
  await page.goto('/signup');
  await page.fill(
    'input[name=email]',
    `phone-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
  );
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  return page.evaluate(async () => {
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
    return (await res.json()) as { id: string; slug: string };
  });
}

/** Every visible text field on the page reads at 16px or more (iOS zooms in on anything smaller). */
async function fieldSizes(page: Page) {
  return page
    .locator(
      'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]), textarea, select',
    )
    .evaluateAll((els) =>
      els
        .filter((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
        })
        .map((e) => ({
          name: e.getAttribute('aria-label') || e.getAttribute('name') || e.id || e.tagName,
          px: parseFloat(getComputedStyle(e).fontSize),
        })),
    );
}

test.describe('on a phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'the phone project only');

  test('fields are 16px: sign-in and the editor', async ({ page }) => {
    await open(page, '/login');
    const signIn = await fieldSizes(page);
    expect(signIn.length).toBeGreaterThan(0);
    expect(signIn.filter((f) => f.px < 16)).toEqual([]);

    const { id } = await signUpWithInvitation(page);
    await open(page, `/app/invitations/${id}/edit`);
    await page.getByRole('navigation', { name: 'מצב העורך' }).getByRole('button', { name: 'עריכה' }).click();
    await expect(page.locator('textarea, input[type=text]').first()).toBeVisible();
    const editor = await fieldSizes(page);
    expect(editor.length).toBeGreaterThan(0);
    expect(editor.filter((f) => f.px < 16)).toEqual([]);
  });

  test('the editor reopens the same section after a reload', async ({ page }) => {
    const { id } = await signUpWithInvitation(page);
    const [row] = await sql<{ ids: string[] }>(
      `select array(select s->>'id' from jsonb_array_elements(draft->'sections') s
                    where s->>'type' <> 'hero') as ids
         from invitations where id = $1`,
      [id],
    );
    const ids = row?.ids ?? [];
    const section = ids[1] ?? ids[0] ?? '';
    expect(section).toBeTruthy();
    await open(page, `/app/invitations/${id}/edit`);
    const key = `badook:editor-position:${id}`;
    // the host had that section open when the phone dropped the tab
    await page.evaluate(({ k, s }) => sessionStorage.setItem(k, JSON.stringify({ kind: 'section', id: s })), {
      k: key,
      s: section,
    });
    await page.reload();
    await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
    // the editor opened it (and keeps it as where the host is), not the cover
    await expect.poll(() => page.evaluate((k) => sessionStorage.getItem(k), key)).toContain(section);
  });

  test('a form dialog keeps what was typed when the dimmed margin is tapped', async ({ page }) => {
    const { id } = await signUpWithInvitation(page);
    // a list with someone on it (an empty list shows its guide instead of the actions)
    const added = await page.evaluate(async (invitationId) => {
      const res = await fetch(`/api/invitations/${invitationId}/guests`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ guests: [{ name: 'יוסי כהן', phone: '050-1234567' }] }),
      });
      return res.status;
    }, id);
    expect(added).toBe(200);
    await open(page, `/app/invitations/${id}/guests`);
    await page.getByTestId('guests-actions').getByRole('button', { name: 'הוספת מוזמנים' }).click();
    await page.getByRole('menuitem', { name: 'הוספה ידנית' }).click();
    const dialog = page.getByRole('dialog', { name: 'הוספת מוזמן' });
    await expect(dialog).toBeVisible();
    const name = dialog.getByRole('textbox').first();
    await name.fill('דנה לוי');
    // the margin above the dialog: what a thumb taps to put the keyboard away
    await page.mouse.click(8, 8);
    await expect(dialog).toBeVisible();
    await expect(name).toHaveValue('דנה לוי');
  });
});

test('the hero location line and the closing line keep their line breaks', async ({ page }) => {
  const { id, slug } = await signUpWithInvitation(page);
  // the hosts' text: the place, and its address under it
  await sql(
    `update invitations set
       published = jsonb_set(draft, '{sections}', (
         select jsonb_agg(case
           when s->>'type' = 'hero' then jsonb_set(s, '{data,locationLine}', $2::jsonb)
           when s->>'type' = 'footer' then jsonb_set(s, '{data,closingLine}', $3::jsonb)
           else s end order by o)
         from jsonb_array_elements(draft->'sections') with ordinality t(s, o))),
       status = 'published', published_at = now()
     where id = $1`,
    [
      id,
      JSON.stringify({ he: 'אחוזת הגפן\nדרך הכרמים 12, זכרון יעקב' }),
      JSON.stringify({ he: 'מחכים לראותכם\nבאהבה, נועה ואיתי' }),
    ],
  );
  await open(page, `/i/${slug}?lang=he&open=1`);
  const loc = page.locator('.hero-loc').first();
  await expect(loc).toContainText('אחוזת הגפן');
  // two lines on the page, not one run-on line
  expect(await loc.evaluate((e) => (e as HTMLElement).innerText)).toBe(
    'אחוזת הגפן\nדרך הכרמים 12, זכרון יעקב',
  );
  const closing = page.locator('.f-close').first();
  await closing.scrollIntoViewIfNeeded();
  expect(await closing.evaluate((e) => (e as HTMLElement).innerText)).toContain('מחכים לראותכם\nבאהבה');
});
