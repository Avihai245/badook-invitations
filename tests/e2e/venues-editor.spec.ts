import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// The places of an invitation in the editor: a venue and the "where" place at the event's time move
// with it (guests never see one time at the top and another at the venue), "where" has a day and times
// of its own to set, a venue's end time shows, selecting the venues section (or playing its motion)
// brings it into the preview, and a publish issue on a venue's name in the other language puts the
// cursor in that name's box, in that language. Desktop, in Hebrew (the editor's default).

async function open(page: Page, url: string) {
  const res = await page.goto(url);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  return res;
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    // template media isn't produced in the local stack
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function signUp(page: Page) {
  await open(page, '/signup');
  await page.fill(
    'input[name=email]',
    `venues-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`,
  );
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
}

/** Any valid document: sent against an old version, the answer is the stored draft (409). */
const PROBE = JSON.parse(readFileSync('docs/invitations/fixtures/example-wedding-he-en.json', 'utf8'));

/**
 * A wedding (Hebrew + English) at 19:30 with two venues — the event's own, and the ceremony at 18:45
 * whose Hebrew name is missing — and a "where" section with the event's place, as the editor adds it.
 */
async function createInvitation(page: Page): Promise<string> {
  const id = await page.evaluate(async () => {
    const res = await fetch('/api/invitations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        templateId: 'sahar-bordeaux',
        eventType: 'wedding',
        locales: ['he', 'en'],
        defaultLocale: 'he',
        hosts: { primary: { he: 'נועה', en: 'Noa' }, secondary: { he: 'איתי', en: 'Itay' } },
        date: '2027-06-17',
        startTime: '19:30',
        timezone: 'Asia/Jerusalem',
      }),
    });
    return ((await res.json()) as { id: string }).id;
  });
  const stored = await page.evaluate(
    async ({ id, probe }) => {
      const res = await fetch(`/api/invitations/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ draft: probe, updatedAt: '2000-01-01T00:00:00.000Z' }),
      });
      return { status: res.status, body: (await res.json()) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
    },
    { id, probe: PROBE },
  );
  expect(stored.status, 'the stored draft').toBe(409);
  const status = await page.evaluate(
    async ({ id, draft, updatedAt }) => {
      const venues = draft.sections.find((s: { type: string }) => s.type === 'venues');
      const main = venues.data.items[0];
      main.name = { he: 'אחוזת הגפן', en: 'Ahuzat HaGefen' };
      main.address = { he: 'דרך הכרמים 12, זכרון יעקב', en: "12 Derech HaKramim, Zikhron Ya'akov" };
      venues.data.items.push({
        ...main,
        id: 'venue-ceremony',
        label: { he: 'החופה', en: 'The ceremony' },
        name: { en: 'The Great Synagogue' },
        startTime: '18:45',
      });
      const footer = draft.sections.findIndex((s: { type: string }) => s.type === 'footer');
      draft.sections.splice(footer, 0, {
        id: 'where',
        type: 'where',
        enabled: true,
        data: { venue: { ...main, id: 'venue-1', label: { he: 'איפה', en: 'Where' } }, note: null },
      });
      const res = await fetch(`/api/invitations/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ draft, updatedAt }),
      });
      return res.status;
    },
    { id, draft: stored.body.draft, updatedAt: stored.body.updatedAt },
  );
  expect(status, 'the places are saved').toBe(200);
  return id;
}

const saved = (page: Page) =>
  expect(page.locator('[role=status]', { hasText: 'כל השינויים נשמרו' }).first()).toBeAttached({
    timeout: 20_000,
  });

test.describe('the places in the editor', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 1024, 'the editor on a computer');

  test('times follow the event, "where" has its own, the venues come into view, an issue lands in its box', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const errors = collectErrors(page);
    await signUp(page);
    const id = await createInvitation(page);
    await open(page, `/app/invitations/${id}/edit`);
    const frame = page.frameLocator('iframe[title="תצוגה מקדימה של ההזמנה"]');
    await expect(frame.locator('h1.names')).toContainText('נועה', { timeout: 30_000 });
    // a venue's time line (the one with the clock), and the "where" section's day-and-time line
    const venueTime = (n: number) => frame.locator('.vn > section').nth(n).locator('.v-when').nth(1);
    const whereWhen = frame.locator('section.wr .v-when');
    await expect(venueTime(0)).toHaveText('19:30');
    await expect(venueTime(1)).toHaveText('18:45');
    await expect(whereWhen).toContainText('19:30');

    // ── the event's start time: the places at it move along, the ceremony keeps its own ──
    await page.getByRole('tab', { name: 'הגדרות' }).click();
    await page.getByRole('button', { name: 'פרטי האירוע', exact: true }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'פרטי האירוע' })).toBeVisible();
    await page.getByLabel('שעת התחלה').fill('21:00');
    await expect(venueTime(0)).toHaveText('21:00');
    await expect(venueTime(1)).toHaveText('18:45');
    await expect(whereWhen).toContainText('21:00');
    await expect(whereWhen).not.toContainText('19:30');
    await saved(page);

    // ── selecting the venues section brings it into the preview ──
    await page.getByRole('tab', { name: 'סקשנים' }).click();
    await page.getByRole('button', { name: 'מקום האירוע', exact: true }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'מקום האירוע' })).toBeVisible();
    const venuesTop = () => frame.locator('.vn').evaluate((el) => Math.round(el.getBoundingClientRect().top));
    await expect.poll(venuesTop, { timeout: 10_000 }).toBeLessThan(80);
    expect(await venuesTop()).toBeGreaterThan(-80);

    // the venue's form has the new time; its end time shows on the invitation
    const items = page.locator('li:has(button[aria-label="גרירה לשינוי הסדר"])');
    await items.first().locator('button[aria-controls]').click();
    await expect(items.first().getByLabel('שעת התחלה')).toHaveValue('21:00');
    await items.first().getByLabel('שעת סיום').fill('23:45');
    await expect(venueTime(0)).toContainText('21:00 – 23:45');

    // ── "play the motion" plays the venues where they are, not the top of the page ──
    await frame.locator('h1.names').evaluate(() => window.scrollTo(0, 0));
    await page.getByRole('button', { name: 'הצגת התנועה בתצוגה המקדימה' }).first().click();
    await expect.poll(venuesTop, { timeout: 10_000 }).toBeLessThan(400);
    expect(await frame.locator('h1.names').evaluate(() => window.scrollY)).toBeGreaterThan(300);

    // ── "where": its own day and times, which the section shows ──
    await page.getByRole('button', { name: 'איפה', exact: true }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'איפה' })).toBeVisible();
    await expect(page.getByLabel('שעת התחלה')).toHaveValue('21:00');
    await expect(page.getByLabel('תאריך', { exact: true })).toHaveValue('');
    await page.getByLabel('שעת התחלה').fill('20:45');
    await page.getByLabel('שעת סיום').fill('23:30');
    await expect(whereWhen).toContainText('20:45 – 23:30');
    await saved(page);

    // ── a missing Hebrew venue name, from the publish dialog while editing English: the cursor lands
    // in that name's box, in Hebrew (not on the language tabs beside its label) ──
    await page.getByRole('button', { name: 'מקום האירוע', exact: true }).click();
    await page
      .getByRole('radiogroup', { name: 'שפת התצוגה' })
      .getByRole('radio', { name: 'English' })
      .click();
    await expect(frame.locator('html')).toHaveAttribute('lang', 'en');
    await page.getByRole('button', { name: 'פרסום', exact: true }).click();
    const dialog = page.getByRole('dialog');
    const issue = dialog.getByRole('button', { name: /חסר תרגום לעברית ב"שם המקום"/ });
    await expect(issue).toBeVisible();
    await issue.click();
    await expect(dialog).toBeHidden();
    const name = items.nth(1).getByRole('textbox', { name: 'שם המקום' });
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute('lang', 'he');
    await page.keyboard.type('בית הכנסת הגדול');
    await expect(frame.locator('.vn > section').nth(1).locator('.v-name')).toHaveText('בית הכנסת הגדול');
    await saved(page);

    expect(errors).toEqual([]);
  });
});
