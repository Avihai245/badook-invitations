import { expect, test } from '@playwright/test';

// On a computer the sections reorder with the mouse the moment it moves (no press-and-hold, which is
// for fingers only: tests/e2e/phone-publish-share.spec.ts), and with the keyboard.

test.skip(({ viewport }) => (viewport?.width ?? 0) < 1280, 'the computer editor with its full rail');

test('the sections reorder by a mouse drag on the handle, and by the keyboard', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/signup');
  await page.fill(
    'input[name=email]',
    `reorder-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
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

  const handles = page.getByRole('button', { name: /^גרירה לשינוי הסדר: / });
  await expect(handles.first()).toBeVisible();
  const names = () =>
    handles.evaluateAll((els) =>
      els.map((e) => e.getAttribute('aria-label')!.replace('גרירה לשינוי הסדר: ', '')),
    );
  const before = await names();

  // the mouse: the first section to the third's place
  const boxes = await handles.evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }),
  );
  const [from, to] = [boxes[0]!, boxes[2]!];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(from.x, from.y + ((to.y - from.y) * i) / 12 + 4);
  await page.mouse.up();
  const moved = [before[1], before[2], before[0], ...before.slice(3)];
  await expect.poll(names).toEqual(moved);

  // the keyboard: pick the (new) first one up, one place down, drop it
  await handles.first().focus();
  for (const key of ['Space', 'ArrowDown', 'Space']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(250);
  }
  await expect.poll(names).toEqual([moved[1], moved[0], ...moved.slice(2)]);
});
