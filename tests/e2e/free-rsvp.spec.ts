import { expect, test } from '@playwright/test';
import { LOCAL, api, newHost, open, sql } from '../support/phase5b';

// The guests' replies on the free plan (INVITES_FREE_RSVP, features/flags): off by default, so this runs
// on a stack started with PW_FREE_RSVP=1 (the home page is made by the build: build with
// INVITES_FREE_RSVP=true for its test). What a free host has without it: ai-upsell.spec.ts.

test.skip(!process.env.PW_FREE_RSVP || !LOCAL, 'needs a local stack with PW_FREE_RSVP=1');

test('a free host publishes with the RSVP form, a guest answers, and the host sees it', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const host = await newHost(page, 'free-rsvp-on', 'free');
  const base = `/app/invitations/${host.id}`;
  // a deadline ahead, and no venue to ask for
  await sql(
    `update invitations set draft = jsonb_set(jsonb_set(draft, '{event,rsvpDeadline}', 'null'), '{sections}',
       (select jsonb_agg(case when s ->> 'type' = 'venues' then jsonb_set(s, '{enabled}', 'false') else s end)
          from jsonb_array_elements(draft -> 'sections') s)) where id = $1`,
    [host.id],
  );
  const event = { rsvpDeadline: '2027-06-01' };
  await sql(
    `update invitations set draft = jsonb_set(draft, '{event}', (draft -> 'event') || $2) where id = $1`,
    [host.id, JSON.stringify(event)],
  );
  const published = await api(page, `/api/invitations/${host.id}/publish`, 'POST', {});
  expect(published.status, JSON.stringify(published.body)).toBe(200);

  const ctx = await browser.newContext({
    ...test.info().project.use,
    locale: 'he-IL',
    reducedMotion: 'reduce',
  });
  const guest = await ctx.newPage();
  await open(guest, `/i/${host.slug}/he?open=1`);
  const form = guest.locator('.form');
  await form.locator('.opt').first().click();
  await form.locator('.srow').nth(0).locator('.stepper button').last().click();
  await form.locator('[id$="-a0.firstName"]').fill('דנה');
  await form.locator('[id$="-a0.lastName"]').fill('לוי');
  await form.locator('[id$="-a0.phone"]').fill('050-123-4567');
  await guest.screenshot({ path: test.info().outputPath('guest.png') });
  // an answer sent faster than a person fills the form is refused (server/rsvp.ts MIN_FILL_MS)
  await guest.waitForTimeout(3000);
  await form.locator('button.btn-primary').click();
  await expect(guest.locator('.success[role="status"]')).toBeVisible({ timeout: 10_000 });
  await ctx.close();

  // the host: the answer, and nothing locked about the replies
  await open(page, `${base}/responses`);
  await expect(page.getByText('דנה לוי').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByTestId('ai-upsell-rsvp')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('responses.png') });
  await open(page, `${base}/guests`);
  await expect(page.getByTestId('guests-rsvp-locked')).toHaveCount(0);

  // the other tools of Pro stay Pro's
  const [row] = await sql<{ plan: string | null }>(
    `select a.plan from auth.users u left join accounts a on a.user_id = u.id where u.email = $1`,
    [host.email],
  );
  expect(row?.plan ?? 'free').toBe('free');

  // 150 guests on the list, and the next one needs a bigger package
  await sql(
    `insert into invitation_guests (invitation_id, name, token)
       select $1, 'אורח ' || n, replace(gen_random_uuid()::text, '-', '') from generate_series(1, 150) n`,
    [host.id],
  );
  const over = await api<{ code?: string }>(page, `/api/invitations/${host.id}/guests`, 'POST', {
    guest: { name: 'עוד אחד' },
  });
  expect(over.status, JSON.stringify(over.body)).toBeGreaterThanOrEqual(400);

  // the packages
  await open(page, '/app/billing');
  await expect(page.locator('[data-plan="free"]')).toContainText('אישורי הגעה');
  await page.locator('[data-plan="free"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('billing.png') });
});

test('the home page says the replies are free, up to 150 guests', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, '/');
  const free = page.locator('[data-plan="free"]');
  await expect(free).toContainText('הזמנה דיגיטלית ואישורי הגעה לאירוע אחד');
  await expect(free).toContainText('150');
  await free.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('home-plans.png') });
  await page.getByTestId('price-compare').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('price-compare')).toContainText('הזמנה מעוצבת ואישורי הגעה, עד 150 מוזמנים');
  await page.screenshot({ path: test.info().outputPath('home-compare.png') });
  await expect(page.locator('main')).toContainText('וייצוא לאקסל בלחיצה.');
  await expect(page.locator('main')).not.toContainText('בלחיצה. בחבילת Pro');
  await open(page, '/guides');
  await expect(page.locator('#q1')).toContainText('עד 150 מוזמנים, אישורי הגעה, קישור');
  await open(page, '/guides/rsvp-and-notifications');
  await expect(page.locator('main')).toContainText('אישורי הגעה כלולים בכל החבילות, גם בחינם');
  await expect(page.locator('main')).not.toContainText('כלול בחבילת Pro');
});
