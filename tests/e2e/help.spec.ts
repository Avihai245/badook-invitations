import { expect, test, type Locator, type Page } from '@playwright/test';
import { takesReplies } from '../support/phase5b';

// Every area of the app has a "?" that explains its buttons (lib/i18n/help.*.ts): the invitations
// list, the design gallery with its preview and the new-invitation wizard, an invitation's overview
// (and its tabs), the editor's bar, rail, design and settings panels, publish window and versions,
// the RSVPs, sharing and the account — on a phone and on a computer. Cards on a page end with a way
// to ask the assistant; cards inside a dialog don't (the chat would open behind it).

async function open(page: Page, url: string) {
  await page.goto(url);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
}

async function signUp(page: Page) {
  await page.goto('/signup');
  await page.fill(
    'input[name=email]',
    `help-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
  );
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
}

const create = (page: Page, over: Record<string, unknown> = {}) =>
  page.evaluate(async (over) => {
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
        ...over,
      }),
    });
    return (await res.json()) as { id: string; slug: string };
  }, over);

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1440) < 1024;

/**
 * Opens the "?" whose card is titled `title` (the card is a dialog named by it), checks a few of its
 * lines — and that `absent` ones aren't there — and closes it.
 */
async function explains(
  page: Page,
  trigger: Locator,
  title: string,
  lines: string[],
  { assistant = true, absent = [] }: { assistant?: boolean; absent?: string[] } = {},
) {
  await trigger.click();
  const card = page.getByRole('dialog', { name: title, exact: true });
  await expect(card).toBeVisible();
  for (const line of lines) await expect(card.getByText(line, { exact: true })).toBeVisible();
  for (const line of absent) await expect(card.getByText(line, { exact: true })).toHaveCount(0);
  const ask = card.getByRole('button', { name: 'שאלו את העוזר', exact: true });
  if (assistant) {
    // the card fits the screen: its last line can be reached
    await ask.scrollIntoViewIfNeeded();
    await expect(ask).toBeVisible();
  } else await expect(ask).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
}

test('the list, the gallery with its preview and wizard, and the account', async ({ page }) => {
  await signUp(page);
  const main = page.locator('#main');
  await explains(page, main.getByTestId('area-help'), 'האירועים שלי: מה כל כפתור עושה', [
    'אירוע חדש',
    'הצעד הבא',
    'כניסה לאירוע',
    'ארכיון',
  ]);

  // ("new event" starts with three questions; the gallery is a step later, or straight from "skip")
  await open(page, '/app/invitations/new?gallery=1');
  await explains(page, main.getByTestId('area-help'), 'בחירת עיצוב: מה כל כפתור עושה', ['פרימיום', 'דמו חי']);

  // the preview dialog has its own "?" (the gallery's is behind it): it names the buttons the
  // preview ends with — "fill in manually" and "quick create with AI", or one "use this design"
  await main.getByRole('button', { name: /סהר בורדו/ }).click();
  const preview = page.getByRole('dialog', { name: 'סהר בורדו' });
  const withAi = await preview.getByRole('button', { name: 'יצירה מהירה עם AI' }).isVisible();
  const ways = ['מילוי ידני', 'יצירה מהירה עם AI'];
  await explains(
    page,
    preview.getByTestId('area-help'),
    'תצוגה מקדימה: מה כל כפתור עושה',
    ['הטלפון', 'צבעים', 'דמו חי בלשונית חדשה', ...(withAi ? ways : ['שימוש בעיצוב הזה'])],
    { assistant: false, absent: withAi ? ['שימוש בעיצוב הזה'] : ways },
  );
  await expect(preview).toBeVisible();

  // …and so has the wizard
  // with the AI set up the preview offers "manual" and "quick with AI"; without it, one "use this design"
  await preview.getByRole('button', { name: /^(מילוי ידני|שימוש בעיצוב הזה)$/ }).click();
  const wizard = page.getByRole('dialog', { name: /הזמנה חדשה/ });
  await explains(
    page,
    wizard.getByTestId('area-help'),
    'הזמנה חדשה: מה כל שלב עושה',
    ['סוג האירוע', 'תאריך ושעה', 'יצירת ההזמנה'],
    { assistant: false },
  );
  await expect(wizard.getByRole('heading', { name: 'איזה אירוע חוגגים?' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(wizard).toBeHidden();

  await open(page, '/app/account');
  await explains(page, main.getByTestId('area-help'), 'החשבון: מה כל כפתור עושה', ['מחיקת החשבון']);
});

test('an event: its home and navigation, the RSVPs and sharing; the app’s own navigation', async ({
  page,
}) => {
  await signUp(page);
  const main = page.locator('#main');
  // a save-the-date publishes without a venue
  const { id } = await create(page, { eventType: 'save_the_date' });
  await takesReplies(id);
  const published = await page.evaluate(async (id) => {
    const res = await fetch(`/api/invitations/${id}/publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    return res.status;
  }, id);
  expect(published).toBe(200);

  // the list (one event sends the host straight in; "all events" shows it): the card opens the event's home
  await open(page, '/app/invitations?all=1');
  await main.getByRole('link', { name: 'נועה & איתי', exact: true }).click();
  await page.waitForURL(new RegExp(`/app/invitations/${id}$`));
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await expect(page.getByTestId('home-hero')).toBeVisible();
  // (the first visit's tour: skipped)
  const tour = page.getByTestId('tour');
  if (await tour.isVisible().catch(() => false)) await tour.getByRole('button', { name: 'דילוג' }).click();
  await explains(page, main.getByTestId('area-help'), 'בית האירוע: מה כל דבר עושה', [
    'המסלול שלכם',
    'מד התקציב',
    'צריכים עוד משהו?',
  ]);
  // one next step: a published save-the-date (no planning) with no guests yet → the guest list
  await expect(page.getByTestId('home-next')).toHaveAttribute('data-action', 'guests:add');
  await expect(page.getByTestId('home-next').getByRole('link', { name: 'להוספת מוזמנים' })).toHaveAttribute(
    'href',
    `/app/invitations/${id}/guests?import=1`,
  );

  // the event's navigation: the sidebar on a computer, a stage's sheet on a phone
  const go = async (stage: string, item: string) => {
    if (isPhone(page)) {
      await page.getByTestId('event-bottom-bar').getByRole('button', { name: stage }).click();
      await page.getByRole('dialog', { name: stage }).getByRole('link', { name: item }).click();
    } else await page.getByTestId('event-sidebar').getByRole('link', { name: item, exact: true }).click();
  };
  await go('ההזמנה והמוזמנים', 'אישורי הגעה');
  await page.waitForURL(/\/responses$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  if (!isPhone(page))
    await expect(
      page.getByTestId('event-sidebar').getByRole('link', { name: 'אישורי הגעה', exact: true }),
    ).toHaveAttribute('aria-current', 'page');
  await explains(page, main.getByTestId('area-help'), 'אישורי הגעה: מה כל כפתור עושה', [
    'ייצוא לאקסל',
    'סינונים פעילים',
  ]);

  await go('ההזמנה והמוזמנים', 'קישור כללי ו־QR');
  await page.waitForURL(/\/share$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await explains(page, main.getByTestId('area-help'), 'שיתוף: מה כל כפתור עושה', ['העתקת ההודעה', 'קוד QR']);

  // back to all events, then the app's own navigation: billing is in the account menu
  if (isPhone(page))
    await page.getByTestId('event-bottom-bar').getByRole('link', { name: 'בית האירוע' }).click();
  else await page.getByTestId('event-sidebar').getByRole('link', { name: 'כל האירועים' }).click();
  if (isPhone(page)) await page.goto('/app/invitations?all=1');
  await page.waitForURL(/\/app\/invitations\?all=1$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await page.getByTestId('user-menu').filter({ visible: true }).first().click();
  await page.getByRole('menuitem', { name: 'חבילה וחיובים' }).click();
  await page.waitForURL(/\/app\/billing$/);
});

test('the editor: its bar, rail, design and settings panels, publishing and versions', async ({ page }) => {
  await signUp(page);
  const { id } = await create(page);
  await open(page, `/app/invitations/${id}/edit`);
  const phone = isPhone(page);
  await explains(page, page.getByRole('banner').getByTestId('area-help'), 'העורך: מה כל כפתור עושה', [
    'פרסום',
    'גרסאות',
    'הפעלת הפתיחה מחדש',
    'הסרגל התחתון (בטלפון)',
  ]);

  // the rail (on a phone: the sheet that opens from the bottom bar)
  const openRail = async (tab: 'עיצוב' | 'הגדרות') => {
    if (phone) {
      await page
        .getByRole('navigation', { name: 'מצב העורך' })
        .getByRole('button', { name: 'עיצוב' })
        .click();
      if (tab === 'הגדרות') await page.locator('aside:visible').getByRole('tab', { name: 'הגדרות' }).click();
    } else await page.getByRole('tab', { name: tab }).click();
  };
  await openRail('עיצוב');
  // the rail's own "?" (each section and panel row has one of its own): each named by its card's title
  const railHelp = () =>
    page.locator('aside:visible').getByRole('button', { name: 'סקשנים ועיצוב: מה כל דבר עושה', exact: true });
  await explains(page, railHelp(), 'סקשנים ועיצוב: מה כל דבר עושה', [
    'מתג הסתרה',
    'הוספת סקשן',
    'נקודה צהובה / אדומה',
  ]);
  if (phone) {
    // the rail is a sheet over the page here: "in the guide" closes it first, so the help panel opens
    // in front and its ✕ closes it with one tap (it isn't left frozen behind the sheet)
    await railHelp().click();
    await page
      .getByRole('dialog', { name: 'סקשנים ועיצוב: מה כל דבר עושה', exact: true })
      .getByRole('button', { name: 'במדריך', exact: true })
      .click();
    await expect(page.getByRole('dialog', { name: 'כל הסקשנים' })).toBeHidden();
    const panel = page.getByTestId('support-chat');
    await expect(panel).toBeVisible();
    await page.getByTestId('support-close').click();
    await expect(panel).toBeHidden();
    await openRail('עיצוב');
  }

  // a design panel explains each of its controls
  await page.locator('aside:visible').getByRole('button', { name: 'צבעים', exact: true }).click();
  const colors = page.getByRole('heading', { level: 2, name: 'צבעים' });
  await expect(colors).toBeVisible();
  await explains(page, colors.locator('..').getByTestId('area-help'), 'צבעים: מה כל דבר עושה', [
    'ערכות צבעים',
    'קוד הצבע',
    'חזרה לצבעי העיצוב',
  ]);

  // …and so does a settings panel
  await openRail('הגדרות');
  await page.locator('aside:visible').getByRole('button', { name: 'פרטי האירוע', exact: true }).click();
  const event = page.getByRole('heading', { level: 2, name: 'פרטי האירוע' });
  await expect(event).toBeVisible();
  await explains(page, event.locator('..').getByTestId('area-help'), 'פרטי האירוע: מה כל שדה עושה', [
    'סוג האירוע',
    'תאריך עברי',
  ]);

  // the publish window
  await page.getByRole('banner').getByRole('button', { name: 'פרסום', exact: true }).click();
  const publish = page.getByRole('dialog', { name: 'פרסום ההזמנה' });
  await expect(publish).toBeVisible();
  await explains(
    page,
    publish.getByTestId('area-help'),
    'פרסום: מה כל דבר עושה',
    ['כתובת ההזמנה', 'צריך לתקן (אדום)', 'כדאי לבדוק (צהוב)'],
    { assistant: false },
  );
  // "publish" can't be pressed yet — and says why
  await expect(publish.getByRole('button', { name: 'פרסום', exact: true })).toBeDisabled();
  await publish.locator('[data-disabled-hint]').hover();
  await expect(page.getByRole('tooltip')).toContainText('קודם מתקנים את מה שמסומן באדום');
  // the first Escape closes the hint (the top layer), the second the window
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(publish).toBeHidden();

  // versions
  if (phone) {
    await page.getByRole('banner').getByRole('button', { name: 'פעולות נוספות' }).click();
    await page.getByRole('menuitem', { name: 'גרסאות' }).click();
  } else await page.getByRole('banner').getByRole('button', { name: 'גרסאות' }).click();
  // the drawer lists the draft's saves too (Phase 5C): "versions and saves", restored with "restore"
  const versions = page.getByRole('dialog', { name: 'גרסאות ושמירות' });
  await explains(
    page,
    versions.getByTestId('area-help'),
    'גרסאות ושמירות: מה כל כפתור עושה',
    ['באוויר', 'שחזור'],
    { assistant: false },
  );
  await expect(versions).toBeVisible();
});
