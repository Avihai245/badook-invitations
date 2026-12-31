import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { Client } from 'pg';
import { takesReplies } from '../support/phase5b';

// The phone flows that were only ever tested on a computer: reordering the sections by touch (a real
// touch drag on the handle), the hero's background video (uploaded, or a YouTube link), the publish
// window's deadline warning, publishing, and the share screen that follows it (link, message,
// WhatsApp, QR) — nothing on it wider than the phone.

test.skip(({ viewport }) => (viewport?.width ?? 0) >= 1024, 'the phone layout');

const admin = new URL(
  process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/postgres',
);
const DB_URL = Object.assign(new URL(admin), {
  pathname: `/${process.env.PW_DB_NAME || 'badook_e2e'}`,
}).toString();

/** the hero section of the invitation's draft, as stored */
async function storedHero(id: string): Promise<string> {
  const c = new Client({ connectionString: DB_URL });
  await c.connect();
  try {
    const { rows } = await c.query(
      `select s::text as hero from invitations i, jsonb_array_elements(i.draft->'sections') s
        where i.id = $1 and s->>'type' = 'hero'`,
      [id],
    );
    return (rows[0]?.hero as string) ?? '';
  } finally {
    await c.end();
  }
}

async function signUpWithInvitation(page: Page, tag: string) {
  await page.goto('/signup');
  await page.fill(
    'input[name=email]',
    `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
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

async function openEditor(page: Page, id: string) {
  await page.goto(`/app/invitations/${id}/edit`);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
}

const saved = (page: Page) =>
  expect(page.getByRole('status').filter({ hasText: 'כל השינויים נשמרו' })).toBeVisible({ timeout: 15_000 });

const sections = (page: Page) => page.getByRole('button', { name: /^גרירה לשינוי הסדר: / });

test('the sections reorder by a touch drag on the handle, and the order is saved', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const { id } = await signUpWithInvitation(page, 'drag');
  await openEditor(page, id);
  await page.getByRole('navigation', { name: 'מצב העורך' }).getByRole('button', { name: 'עריכה' }).click();
  const handles = sections(page);
  await expect(handles.first()).toBeVisible();
  const names = () =>
    handles.evaluateAll((els) =>
      els.map((e) => e.getAttribute('aria-label')!.replace('גרירה לשינוי הסדר: ', '')),
    );
  const before = await names();

  // the handle is small to the eye but takes a finger: from the row's edge, over its whole height —
  // and the section's name, right after it, is still the name
  const hits = await handles.first().evaluate((el) => {
    const row = el.parentElement!.getBoundingClientRect();
    const name = el.nextElementSibling as HTMLElement;
    const n = name.getBoundingClientRect();
    const rtl = getComputedStyle(el).direction === 'rtl';
    const edge = rtl ? row.right - 2 : row.left + 2;
    const intoName = rtl ? n.right - 2 : n.left + 2;
    const at = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('button');
    return {
      edgeTop: at(edge, row.top + 2) === el,
      edgeBottom: at(edge, row.bottom - 2) === el,
      name: at(intoName, row.top + row.height / 2) === name,
    };
  });
  expect(hits).toEqual({ edgeTop: true, edgeBottom: true, name: true });

  // real touch events, as a finger sends them
  const cdp = await context.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }],
    });
  // where a finger lands near a row's edge (inside the handle's touch area, not on the icon)
  const grips = await handles.evaluateAll((els) =>
    els.map((e) => {
      const row = e.parentElement!.getBoundingClientRect();
      const rtl = getComputedStyle(e).direction === 'rtl';
      return { x: rtl ? row.right - 4 : row.left + 4, y: row.top + 6, mid: row.top + row.height / 2 };
    }),
  );
  const drag = async (from: { x: number; y: number }, toY: number, holdMs: number) => {
    await touch('touchStart', from.x, from.y);
    if (holdMs) await page.waitForTimeout(holdMs);
    for (let i = 1; i <= 12; i++) {
      await touch('touchMove', from.x, from.y + ((toY - from.y) * i) / 12);
      await page.waitForTimeout(holdMs ? 30 : 8);
    }
    await touch('touchEnd');
  };

  // a quick swipe along the edge scrolls; it never moves a section
  await drag(grips[0]!, grips[3]!.mid, 0);
  await page.waitForTimeout(500);
  expect(await names()).toEqual(before);

  // press and hold, then drag: the first section to the third's place
  const now = await handles.evaluateAll((els) =>
    els.map((e) => {
      const row = e.parentElement!.getBoundingClientRect();
      const rtl = getComputedStyle(e).direction === 'rtl';
      return { x: rtl ? row.right - 4 : row.left + 4, y: row.top + 6, mid: row.top + row.height / 2 };
    }),
  );
  await drag(now[0]!, now[2]!.mid + 4, 350);

  const expected = [before[1], before[2], before[0], ...before.slice(3)];
  await expect.poll(names).toEqual(expected);
  await saved(page);
  // saved in that order: the same after a reload
  await page.reload();
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  const sheet = page.getByRole('navigation', { name: 'מצב העורך' }).getByRole('button', { name: 'עריכה' });
  if (!(await handles.first().isVisible())) await sheet.click();
  await expect.poll(names).toEqual(expected);
});

test('publish from a phone: the deadline warning, then the share screen', async ({ page, context }) => {
  test.setTimeout(150_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { id } = await signUpWithInvitation(page, 'share');
  // the RSVP deadline is part of what is tried here: an event that takes replies
  await takesReplies(id);
  await openEditor(page, id);

  // the RSVP deadline after the event's date
  await page.getByRole('navigation', { name: 'מצב העורך' }).getByRole('button', { name: 'עריכה' }).click();
  await page.getByRole('button', { name: 'אישור הגעה', exact: true }).click();
  await page.getByLabel('תאריך אחרון לאישור הגעה').fill('2027-06-20');
  await expect(page.getByText('מאוחר מתאריך האירוע (17 ביוני 2027).', { exact: false })).toBeVisible();
  await saved(page);

  // the publish window (from the bottom bar, while the preview shows) names it, and what's missing
  // (the venue): its row brings the form back with the field in hand, not just the preview (m34-d0)
  const tabs = page.getByRole('navigation', { name: 'מצב העורך' });
  await tabs.getByRole('button', { name: 'תצוגה' }).click();
  await tabs.getByRole('button', { name: 'פרסום' }).click();
  let dialog = page.getByRole('dialog');
  await expect(
    dialog.getByText('התאריך האחרון לאישור הגעה (20 ביוני 2027) מאוחר מתאריך האירוע (17 ביוני 2027)'),
  ).toBeVisible();
  // the address keeps its room beside the domain (its badge on a line of its own) (m34-d4)
  const address = dialog.getByRole('textbox', { name: 'כתובת ההזמנה' });
  expect((await address.boundingBox())!.width).toBeGreaterThan(150);
  await dialog.getByRole('button', { name: /שם המקום/ }).click();
  await expect(tabs.getByRole('button', { name: 'עריכה' })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('textbox', { name: 'שם המקום' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'שם המקום' })).toBeFocused();
  await page.getByRole('textbox', { name: 'שם המקום' }).fill('אחוזת הגפן');
  await page.getByRole('textbox', { name: 'כתובת', exact: true }).fill('דרך הכרמים 12, זכרון יעקב');
  await saved(page);

  // and from the top bar's button
  await page.getByTitle('פרסום').click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'פרסום', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'ההזמנה באוויר!' })).toBeVisible({ timeout: 20_000 });
  const url = await dialog.getByRole('textbox').inputValue();
  // all of the link shows, on as many lines as it takes (m34-d4)
  const link = dialog.getByRole('textbox', { name: 'הקישור להזמנה' });
  expect(
    await link.evaluate(
      (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
    ),
  ).toBe(true);
  await dialog.getByRole('link', { name: 'QR והודעה מוכנה' }).click();

  // the share screen, on a phone
  await page.waitForURL(/\/share$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await expect(page.getByRole('heading', { level: 1, name: 'ההזמנה באוויר 🎉' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'קישור להזמנה' })).toHaveValue(url);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByRole('button', { name: 'העתקה', exact: true }).tap();
  await expect(page.getByText('הקישור הועתק', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);

  const message = page.getByRole('textbox', { name: 'הודעה לשליחה' });
  await message.fill(`מחכים לכם!\n${url}`);
  await expect(page.getByRole('link', { name: 'שליחה בוואטסאפ', exact: true })).toHaveAttribute(
    'href',
    `https://wa.me/?text=${encodeURIComponent(`מחכים לכם!\n${url}`)}`,
  );
  await expect(page.getByRole('img', { name: 'קוד QR של קישור ההזמנה' }).locator('svg')).toBeVisible();
  await expect(page.getByRole('link', { name: 'הורדת קוד ה-QR כתמונת PNG' })).toHaveAttribute(
    'href',
    /^data:image\/png;base64,/,
  );

  // the guests' link opens the invitation
  const guest = await context.newPage();
  await guest.goto(url.replace(/^https?:\/\/[^/]+/, ''));
  await expect(guest.locator('h1.names')).toContainText('נועה');
  await guest.close();
});

test('the hero background from a phone: an uploaded video, then a YouTube link', async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { id } = await signUpWithInvitation(page, 'hero');
  await openEditor(page, id);
  await page.getByRole('navigation', { name: 'מצב העורך' }).getByRole('button', { name: 'עריכה' }).click();
  await page.getByRole('button', { name: 'המסך הראשי', exact: true }).click();

  // a video, uploaded from the phone, with its still
  await page.locator('input[type=file][accept*="video/mp4"]').setInputFiles({
    name: 'clip.mp4',
    mimeType: 'video/mp4',
    buffer: readFileSync('tests/fixtures/media/cover-open.webm'),
  });
  await page.getByRole('dialog', { name: 'מה חשוב בתמונה?' }).getByRole('button', { name: 'שמירה' }).tap();
  await saved(page);
  await expect
    .poll(async () => JSON.parse((await storedHero(id)) || '{}').data?.media)
    .toMatchObject({ kind: 'video', src: /^upload:.+\.mp4$/, poster: /^upload:.+\.(webp|jpg)$/ });

  // a YouTube link instead: a wrong link is explained, the right one is kept
  await page.getByRole('button', { name: 'סרטון מיוטיוב או מ־Vimeo' }).last().tap();
  const dialog = page.getByRole('dialog', { name: 'סרטון רקע מקישור' });
  const link = dialog.getByRole('textbox', { name: 'קישור לסרטון' });
  await link.fill('https://example.com/clip.mp4');
  await dialog.getByRole('button', { name: 'שמירה' }).tap();
  await expect(dialog.getByText('זה לא נראה כמו קישור לסרטון ביוטיוב או ב־Vimeo')).toBeVisible();
  await link.fill('https://youtu.be/dQw4w9WgXcQ?si=share');
  await dialog.getByRole('button', { name: 'שמירה' }).tap();
  await expect(dialog).toHaveCount(0);
  await saved(page);
  await expect.poll(() => storedHero(id)).toContain('dQw4w9WgXcQ');
  await expect(page.getByRole('switch', { name: 'הצגת כתוביות' })).toBeVisible();
});
