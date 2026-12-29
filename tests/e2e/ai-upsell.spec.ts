import { expect, test, type Page } from '@playwright/test';
import { api, keepsTool, newHost, open, setPlan, sql } from '../support/phase5b';

// The free plan and the AI that costs us on every use (billing/plans aiTools): the entries are there,
// each opens what the tool does and the way to upgrade, and the endpoints behind them refuse (402).

const hydrated = (page: Page) => page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
/** Plays the locked tool's demo to its result: the upgrade's button is then named after the tool. */
async function playDemo(page: Page, shot: string) {
  const run = page.getByTestId('upsell-demo-run');
  await expect(run).toBeVisible();
  await page.screenshot({ path: test.info().outputPath(`${shot}-before.png`) });
  await run.click();
  await expect(page.getByTestId('ai-upsell-link')).not.toHaveText(/^שדרוג ל/);
  // the way to upgrade is on the screen with the result, on a phone too
  await expect(page.getByTestId('ai-upsell-link')).toBeInViewport({ ratio: 0.9 });
  await page.screenshot({ path: test.info().outputPath(`${shot}.png`) });
}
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
  await playDemo(page, 'create');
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
  await playDemo(page, 'edit');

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
    await playDemo(page, 'agent');
    expect(await post(page, '/api/agent-exec/turn', { text: 'שלום' })).toMatchObject({ status: 402 });
  }
});

test('on the free plan seating, planning and insights are locked, and an event that used them keeps them', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const host = await newHost(page, 'free-tools', 'free');
  const base = `/app/invitations/${host.id}`;
  await api(page, `/api/invitations/${host.id}/tools`, 'PUT', { tools: ['invite', 'plan', 'seating'] });

  // the event's home: its path is only what the event can work with; the locked screens are in the menu
  await open(page, base);
  await expect(page.getByTestId('home-journey').locator('[data-step="invitation"]')).toBeVisible();
  await expect(page.getByTestId('home-journey').locator('[data-step="seating"]')).toHaveCount(0);
  await expect(page.getByTestId('home-journey').locator('[data-step="plan"]')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('home.png') });

  for (const [path, tool, call] of [
    ['/seating', 'seating', '/seating'],
    ['/plan', 'planning', '/planning'],
    ['/plan/budget', 'planning', '/planning'],
    ['/insights', 'insights', '/insights?range=30'],
  ] as const) {
    await open(page, `${base}${path}`);
    await expect(page.getByTestId(`tool-upsell-${tool}`)).toContainText('יש לשדרג את המסלול');
    await expect(page.getByTestId('ai-upsell-link')).toHaveAttribute('href', '/app/billing?plan=pro');
    await playDemo(page, path.slice(1).replace('/', '-'));
    expect(await api(page, `/api/invitations/${host.id}${call}`)).toMatchObject({
      status: 403,
      body: { code: 'feature_off', reason: 'plan', package: 'premium' },
    });
  }
  // the replies' own screen sells them too; the guest list stays free
  await open(page, `${base}/responses`);
  await expect(page.getByTestId('tool-upsell-rsvp')).toContainText('יש לשדרג את המסלול');
  await playDemo(page, 'responses');
  await open(page, `${base}/guests`);
  await expect(page.getByTestId('ai-upsell-link')).toHaveCount(0);

  // an event that already used a tool keeps it
  await keepsTool(host.id, 'seating');
  await open(page, `${base}/seating`);
  await expect(page.getByTestId('tool-upsell-seating')).toHaveCount(0);
  expect((await api(page, `/api/invitations/${host.id}/seating`)).status).toBe(200);
});

test('on the free plan the invitation goes out without the RSVP form, and an upgrade brings it back', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const host = await newHost(page, 'free-rsvp', 'free');
  const base = `/app/invitations/${host.id}`;

  // the editor: the section is there, locked, with what it does and the way to upgrade
  if (test.info().project.name === 'desktop') {
    await open(page, `${base}/edit`);
    await page.getByRole('button', { name: 'אישור הגעה', exact: true }).first().click();
    const locked = page.getByTestId('rsvp-locked');
    await expect(locked).toContainText('אישורי הגעה כלולים בחבילת Pro');
    await page.screenshot({ path: test.info().outputPath('editor.png') });
    await locked.getByRole('button').click();
    await expect(page.getByTestId('ai-upsell-rsvp')).toBeVisible();
    await page.keyboard.press('Escape');
  }

  // published without asking for a deadline
  await sql(
    `update invitations set draft = jsonb_set(jsonb_set(draft, '{event,rsvpDeadline}', 'null'), '{sections}',
       (select jsonb_agg(case when s ->> 'type' = 'venues' then jsonb_set(s, '{enabled}', 'false') else s end)
          from jsonb_array_elements(draft -> 'sections') s)) where id = $1`,
    [host.id],
  );
  const published = await api(page, `/api/invitations/${host.id}/publish`, 'POST', {});
  expect(published.status, JSON.stringify(published.body)).toBe(200);

  const ctx = await browser.newContext({ locale: 'he-IL', reducedMotion: 'reduce' });
  const guest = await ctx.newPage();
  await guest.goto(`/i/${host.slug}/he?open=1`);
  await guest.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await expect(guest.locator('.hero .names')).toBeVisible();
  await guest.screenshot({ path: test.info().outputPath('guest.png') });
  await expect(guest.locator('.form')).toHaveCount(0);
  await guest.goto('about:blank');

  // the guest list: names and links, no answers to follow; a click shows what is missing
  await open(page, `${base}/guests`);
  await expect(page.getByTestId('guests-guide')).toBeVisible();
  await expect(page.getByTestId('guests-guide')).not.toContainText(/אישור|אישר|מגיע/);
  await page.screenshot({ path: test.info().outputPath('guests-empty.png') });
  expect(
    (
      await api(page, `/api/invitations/${host.id}/guests`, 'POST', {
        guest: { name: 'דנה לוי', phone: '0501234567' },
      })
    ).status,
  ).toBeLessThan(300);
  await open(page, `${base}/guests`);
  await expect(page.getByTestId('guests-rsvp-locked')).toBeVisible();
  await expect(page.locator('[data-filter="attending"]')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('guests.png') });
  await page.getByTestId('guests-rsvp-locked').click();
  await expect(page.getByTestId('ai-upsell-rsvp')).toBeVisible();

  // the upgrade: the form is on the invitation at once, nothing published again
  await setPlan(host.email, 'pro');
  await guest.goto(`/i/${host.slug}/he?open=1`);
  await expect(guest.locator('.form').first()).toBeAttached();
  await ctx.close();
});
