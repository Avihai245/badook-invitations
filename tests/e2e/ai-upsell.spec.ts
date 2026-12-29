import { expect, test, type Page } from '@playwright/test';

// The free plan and the AI that costs us on every use (billing/plans aiTools): the entries are there,
// each opens what the tool does and the way to upgrade, and the endpoints behind them refuse (402).

const hydrated = (page: Page) => page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
const post = (page: Page, url: string, body: unknown) =>
  page.evaluate(
    async ([u, b]) => {
      const res = await fetch(u as string, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(b),
      });
      return { status: res.status, body: (await res.json()) as { id?: string; code?: string } };
    },
    [url, body] as const,
  );

test('on the free plan the AI tools open the upgrade pitch', async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/signup');
  await page.fill(
    'input[name=email]',
    `upsell-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`,
  );
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);

  // quick create, from a design's preview; filling in by hand stays free
  await page.goto('/app/invitations/new?template=sahar-bordeaux');
  await hydrated(page);
  await page.getByRole('button', { name: 'יצירה מהירה עם AI' }).click();
  const create = page.getByTestId('ai-upsell-create');
  await expect(create).toContainText('יש לשדרג את המסלול');
  await expect(page.getByTestId('ai-upsell-link')).toHaveAttribute('href', '/app/billing?plan=pro');
  await page.screenshot({ path: test.info().outputPath('create.png') });
  await page.getByRole('button', { name: 'מילוי ידני' }).click();
  await expect(create).toBeHidden();
  await expect(page.getByRole('dialog')).toBeVisible();

  const made = await post(page, '/api/invitations', {
    templateId: 'sahar-bordeaux',
    eventType: 'wedding',
    locales: ['he'],
    defaultLocale: 'he',
    hosts: { primary: { he: 'נועה' }, secondary: { he: 'איתי' } },
    date: '2027-06-17',
    startTime: '19:30',
    timezone: 'Asia/Jerusalem',
  });
  const id = made.body.id!;

  // "write what to change" in the editor: the plans open beside it
  await page.goto(`/app/invitations/${id}/edit`);
  await hydrated(page);
  await page.getByTestId('assist-bar').click();
  await expect(page.getByTestId('ai-upsell-edit')).toBeVisible();
  await expect(page.getByTestId('ai-upsell-link')).toHaveAttribute('target', '_blank');
  await page.screenshot({ path: test.info().outputPath('edit.png') });

  // and the server's own word
  expect(await post(page, `/api/invitations/${id}/assist`, { text: 'לשנות את הכותרת' })).toMatchObject({
    status: 402,
    body: { code: 'plan' },
  });
  expect(
    await post(page, '/api/agent', {
      eventId: id,
      ui: 'he',
      tz: 'Asia/Jerusalem',
      turns: [{ role: 'user', text: 'שלום' }],
    }),
  ).toMatchObject({ status: 402, body: { code: 'plan' } });

  // the smart agent, on a stack where it is open to every host (INVITES_AGENT_EXEC=all)
  if (process.env.INVITES_AGENT_EXEC === 'all') {
    await page.goto(`/app/invitations/${id}`);
    await hydrated(page);
    await page.getByTestId('ask-agent-input').fill('שלום');
    await page.getByTestId('ask-agent-send').click();
    await expect(page).toHaveURL(new RegExp(`/app/invitations/${id}/agent$`));
    await expect(page.getByTestId('ai-upsell-agent')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('agent.png') });
    expect(await post(page, '/api/agent-exec/turn', { text: 'שלום' })).toMatchObject({ status: 402 });
  }
});
