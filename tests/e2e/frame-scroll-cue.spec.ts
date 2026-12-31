import { expect, test, type Frame, type Page } from '@playwright/test';
import { takesReplies } from '../support/phase5b';

// The phone frame's "scroll down" arrow (renderer/FrameScrollCue.client.tsx) floats at the bottom of
// the screen. Where the reply's choices pass under it, it steps aside: a click on "not coming" there
// chose "coming"'s neighbour or scrolled the page instead of answering, and the next click missed.

test.skip(({ viewport }) => (viewport?.width ?? 0) < 1280, 'the computer editor with its phone preview');

async function signUp(page: Page) {
  await page.goto('/signup');
  await page.fill(
    'input[name=email]',
    `cue-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
  );
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
}

async function editorFrame(page: Page): Promise<Frame> {
  await signUp(page);
  const { id } = await page.evaluate(async () => {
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
    return (await res.json()) as { id: string };
  });
  await takesReplies(id);
  await page.goto(`/app/invitations/${id}/edit`);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  const iframe = page.locator('iframe').first();
  const frame = await (await iframe.elementHandle())!.contentFrame();
  await frame!.locator('.choice .opt').first().waitFor({ state: 'attached', timeout: 30_000 });
  return frame!;
}

/** Scrolls the preview so that the given point of an element sits where the arrow stands. */
async function underTheArrow(frame: Frame, selector: string) {
  await frame.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel)!;
    const cue = document.querySelector<HTMLElement>('.frame-cue')!;
    const size = parseFloat(getComputedStyle(cue).width);
    const bottom = window.innerHeight - parseFloat(getComputedStyle(cue).bottom);
    const r = el.getBoundingClientRect();
    // at once (the page scrolls smoothly by itself): measured and pressed where it stays
    window.scrollBy({ top: r.top + r.height / 2 - (bottom - size / 2), behavior: 'instant' });
  }, selector);
}

const cueShown = (frame: Frame) =>
  frame.evaluate(() => document.querySelector('.frame-cue')!.hasAttribute('data-shown'));
const chosen = (frame: Frame) =>
  frame
    .locator('[role="radiogroup"]')
    .first()
    .locator('.opt')
    .evaluateAll((els) => els.map((e) => e.classList.contains('on')));

test('the arrow steps aside from the reply’s choices, and a click there answers', async ({ page }) => {
  test.setTimeout(90_000);
  const frame = await editorFrame(page);

  // at the top the hero's own arrow says it: the frame's stays away (not two arrows, one on the other)
  await frame.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(frame.locator('.hero .cue')).toBeInViewport();
  await expect.poll(() => cueShown(frame)).toBe(false);
  // past it, above the invitation's end, over text only: the arrow is there
  await expect(async () => {
    await frame.evaluate(() => window.scrollBy({ top: 100, behavior: 'instant' }));
    await expect(frame.locator('.hero .cue')).not.toBeInViewport({ timeout: 100 });
    expect(await cueShown(frame)).toBe(true);
  }).toPass({ timeout: 15_000, intervals: [200] });

  for (const [i, expected] of [
    [1, [false, true]],
    [0, [true, false]],
    [1, [false, true]],
  ] as const) {
    const option = `.choice:first-of-type > .opt:nth-child(${i + 1})`;
    await underTheArrow(frame, option);
    await expect.poll(() => cueShown(frame)).toBe(false);
    const before = await frame.evaluate(() => window.scrollY);
    // a real press where the option is drawn (the frame is scaled down in the editor)
    const box = (await frame.locator(option).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { delay: 80 });
    await expect.poll(() => chosen(frame)).toEqual(expected);
    // nothing scrolled the page instead
    expect(await frame.evaluate(() => window.scrollY)).toBe(before);
  }

  // the send button too
  await underTheArrow(frame, '[data-insight-area="rsvp"] .btn-primary');
  await expect.poll(() => cueShown(frame)).toBe(false);
});

/**
 * Scrolls the whole invitation in steps shorter than the arrow (motion off: what is measured is where
 * things stay) and lists every place where the shown arrow's circle lies over a button, link or field
 * that a press there would reach.
 */
function coveredWhereShown(frame: Frame) {
  return frame.evaluate(async () => {
    const style = document.createElement('style');
    style.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}';
    document.head.append(style);
    // the scroll, the arrow's look, a revealed block's class and the look again, the arrow drawn
    const frames = async () => {
      for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
    };
    const cue = document.querySelector<HTMLElement>('.frame-cue')!;
    const pressable =
      'a[href], button, input:not([type="hidden"]), select, textarea, label, summary, [role="button"], [role="radio"], [role="checkbox"], [role="link"]';
    const found: string[] = [];
    let shown = 0;
    const end = document.documentElement.scrollHeight - window.innerHeight;
    for (let y = 0; y <= end; y += 12) {
      window.scrollTo({ top: y, behavior: 'instant' });
      await frames();
      if (!cue.hasAttribute('data-shown')) continue;
      shown++;
      const b = cue.getBoundingClientRect();
      const [cx, cy, radius] = [b.left + b.width / 2, b.top + b.height / 2, b.width / 2];
      for (const el of document.querySelectorAll(pressable)) {
        if (el === cue) continue;
        for (const r of Array.from(el.getClientRects())) {
          const dx = Math.max(r.left - cx, 0, cx - r.right);
          const dy = Math.max(r.top - cy, 0, cy - r.bottom);
          if (Math.hypot(dx, dy) >= radius) continue;
          const x = Math.min(Math.max(cx, r.left + 1), r.right - 1);
          const yy = Math.min(Math.max(cy, r.top + 1), r.bottom - 1);
          const hit = document.elementsFromPoint(x, yy).find((e) => e !== cue && !cue.contains(e));
          if (hit && el.contains(hit))
            found.push(`${Math.round(window.scrollY)}: ${(el.textContent ?? '').trim().slice(0, 24)}`);
        }
      }
    }
    style.remove();
    return { found, shown };
  });
}

test('the arrow never lies over a button or a link — a venue’s map buttons, the footer’s links (m33-d0)', async ({
  page,
}) => {
  test.setTimeout(150_000);
  let frame = await editorFrame(page);

  // the phone: the venue's two map buttons, a gap between them at the arrow's middle line
  const phone = await coveredWhereShown(frame);
  expect(phone.shown).toBeGreaterThan(10);
  expect(phone.found).toEqual([]);

  // a real press on the maps button's top, where the arrow's lower half stood: it is the button's
  const maps = '.vn .actions a.btn';
  await frame.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel)!;
    const cue = document.querySelector<HTMLElement>('.frame-cue')!;
    const bottom = window.innerHeight - parseFloat(getComputedStyle(cue).bottom);
    window.scrollBy({ top: el.getBoundingClientRect().top - (bottom - 12), behavior: 'instant' });
  }, maps);
  await expect.poll(() => cueShown(frame)).toBe(false);
  const before = await frame.evaluate(() => window.scrollY);
  // the button's point nearest the arrow's middle (as a share of the button: the frame is scaled)
  const at = await frame.evaluate((sel) => {
    const r = document.querySelector<HTMLElement>(sel)!.getBoundingClientRect();
    const middle = window.innerWidth / 2;
    return { x: (Math.min(Math.max(middle, r.left + 4), r.right - 4) - r.left) / r.width, y: 4 / r.height };
  }, maps);
  const box = (await frame.locator(maps).first().boundingBox())!;
  await page.mouse.click(box.x + at.x * box.width, box.y + at.y * box.height, { delay: 80 });
  // the editor picks the button's section (the preview doesn't follow links), nothing scrolled
  await expect(page.locator('h2').first()).toHaveText('מקום האירוע');
  expect(await frame.evaluate(() => window.scrollY)).toBe(before);

  // the computer: down to the footer's short links
  await page.getByRole('radiogroup', { name: 'מכשיר' }).getByRole('radio', { name: 'מחשב' }).click();
  const iframe = page.locator('iframe').first();
  frame = (await (await iframe.elementHandle())!.contentFrame())!;
  await frame.locator('.choice .opt').first().waitFor({ state: 'attached', timeout: 30_000 });
  await expect.poll(() => frame.evaluate(() => window.innerWidth)).toBe(1280);
  const computer = await coveredWhereShown(frame);
  expect(computer.shown).toBeGreaterThan(10);
  expect(computer.found).toEqual([]);
});

test('“open in a new tab” is a page of its own; another account gets the site’s 404 (m33-d3, m33-d4)', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const frame = await editorFrame(page);
  // in the editor's frame: no scrollbar, the arrow
  expect(await frame.evaluate(() => document.documentElement.hasAttribute('data-framed'))).toBe(true);
  await expect(frame.locator('.frame-cue')).toHaveCount(1);

  const [tab] = await Promise.all([
    page.context().waitForEvent('page'),
    page.getByRole('button', { name: 'פתיחה בלשונית חדשה' }).click(),
  ]);
  await tab.waitForURL(/\/app\/preview-frame\/sahar-bordeaux\?invitation=/);
  await tab.locator('.cover, h1.names').first().waitFor();
  // as the guest's page: the browser's scrollbar, no floating arrow
  expect(await tab.evaluate(() => document.documentElement.hasAttribute('data-framed'))).toBe(false);
  await expect(tab.locator('.frame-cue')).toHaveCount(0);
  expect(
    await tab.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('scrollbar-width')),
  ).not.toBe('none');

  // the same link, opened by someone else: not theirs — the site's own "not found", in Hebrew
  const other = await browser.newContext();
  const stranger = await other.newPage();
  await signUp(stranger);
  const res = await stranger.goto(tab.url());
  expect(res!.status()).toBe(404);
  await expect(stranger.getByRole('heading', { level: 1 })).toHaveText('לא מצאנו את העמוד הזה');
  await expect(stranger.getByRole('link', { name: 'לכל ההזמנות שלי' })).toBeVisible();
  await expect(stranger.getByText('This page could not be found')).toHaveCount(0);
  await other.close();
});
