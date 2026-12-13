import { expect, test, type Frame, type Page } from '@playwright/test';

// The phone frame's "scroll down" arrow (renderer/FrameScrollCue.client.tsx) floats at the bottom of
// the screen. Where the reply's choices pass under it, it steps aside: a click on "not coming" there
// chose "coming"'s neighbour or scrolled the page instead of answering, and the next click missed.

test.skip(({ viewport }) => (viewport?.width ?? 0) < 1280, 'the computer editor with its phone preview');

async function editorFrame(page: Page): Promise<Frame> {
  await page.goto('/signup');
  await page.fill(
    'input[name=email]',
    `cue-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
  );
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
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

  // above the invitation's end, over text only: the arrow is there
  await frame.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect.poll(() => cueShown(frame)).toBe(true);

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
