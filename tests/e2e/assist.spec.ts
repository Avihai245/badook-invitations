import { expect, test, type Page } from '@playwright/test';
import { setPlan } from './support/plan';

// "Change it in words" in the invitation's editor (src/features/invitations/assist): the host writes
// what to change, sees the list of changes on the invitation as it is, approves — one step that "undo"
// takes back. The model is the local stack's stand-in (tests/support/mock-whatsapp.mjs, answerAssist).

async function open(page: Page, url: string) {
  const res = await page.goto(url);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  return res;
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function signUp(page: Page) {
  await open(page, '/signup');
  const email = `assist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  // the AI tools are part of the paid plans
  await setPlan(email, 'pro');
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
}

const createInvitation = (page: Page) =>
  page.evaluate(async () => {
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

interface Draft {
  event: { startTime: string };
  sections: {
    id: string;
    enabled: boolean;
    data: { title?: { he?: string }; items?: { q?: { he: string } }[] };
  }[];
}
const draft = (page: Page, id: string) =>
  page.evaluate(async (inv) => {
    const res = await fetch(`/api/invitations/${inv}`, { cache: 'no-store' });
    const body = (await res.json()) as { invitation?: { draft: unknown }; draft?: unknown };
    return (body.invitation?.draft ?? body.draft) as unknown;
  }, id) as Promise<Draft>;
const sectionOf = (d: Draft, id: string) => d.sections.find((s) => s.id === id)!;

const saved = (page: Page) =>
  expect(page.getByRole('status').filter({ hasText: 'כל השינויים נשמרו' })).toBeVisible({ timeout: 15_000 });
const toast = (page: Page, text: string | RegExp) => page.locator('li').filter({ hasText: text });

test.describe('the editor: change the invitation in words', () => {
  test('write it, see what will change, approve, and take it back in one step', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000);
    const mobile = testInfo.project.name === 'mobile';
    const errors = collectErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signUp(page);
    const { id } = await createInvitation(page);
    await open(page, `/app/invitations/${id}/edit`);
    const before = await draft(page, id);
    expect(sectionOf(before, 'countdown').enabled).toBe(true);
    expect(sectionOf(before, 'faq').enabled).toBe(false);

    // the one line that reads as "write here" opens the dialog; an empty page has ideas to start from
    await expect(page.getByTestId('assist-bar')).toHaveCount(1);
    await page.getByTestId('assist-bar').click();
    const dialog = page.getByRole('dialog', { name: 'מה לשנות בהזמנה?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('assist-ask')).toBeDisabled();
    await expect(dialog.getByText('רעיונות להתחלה')).toBeVisible();
    await expect(dialog).toContainText('נשלחים לשירות בינה מלאכותית');
    await dialog.getByRole('button', { name: 'לשנות את שעת האירוע ל־19:30' }).click();
    await expect(dialog.getByTestId('assist-text')).toHaveValue('לשנות את שעת האירוע ל־19:30');
    // with words of the host's own, the ideas are out of the way
    await expect(dialog.getByText('רעיונות להתחלה')).toBeHidden();
    await dialog
      .getByTestId('assist-text')
      .fill('הכותרת של הסיפור "הדרך שלנו", להסתיר את הספירה, להוסיף שאלות, להחליף תמונה');
    await dialog.getByTestId('assist-ask').click();

    // what would happen — and what is not its to change — before anything changes
    const preview = dialog.getByTestId('assist-preview');
    await expect(preview).toBeVisible({ timeout: 20_000 });
    await expect(preview).toContainText('זה מה שישתנה:');
    await expect(preview).toContainText('כותרת חדשה: הדרך שלנו');
    await expect(preview).toContainText('שתי שאלות על חניה והסעות');
    // where each change is, and the new value itself — not only the model's word for it
    await expect(preview).toContainText('הסיפור שלנו:');
    await expect(preview).toContainText('ספירה לאחור:');
    await expect(preview).toContainText('יוסתר מההזמנה');
    await expect(preview).toContainText('יש חניה במקום?');
    await expect(preview).toContainText('זה לא ישתנה:');
    await expect(preview).toContainText('להחליף תמונה');
    await expect(preview).toContainText('את זה לא הבנו, או שאי אפשר לשנות מכאן');
    await expect(dialog.getByTestId('assist-apply')).toHaveText('לאשר 4 שינויים');
    expect(sectionOf(await draft(page, id), 'story').data.title?.he).not.toBe('הדרך שלנו');
    if (mobile) {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    }

    // approved: one step
    await dialog.getByTestId('assist-apply').click();
    await expect(dialog).toBeHidden();
    await expect(toast(page, '4 שינויים בוצעו')).toBeVisible();
    await expect(toast(page, '4 שינויים בוצעו')).toContainText('השתנו:');
    await saved(page);
    const after = await draft(page, id);
    expect(sectionOf(after, 'story').data.title?.he).toBe('הדרך שלנו');
    expect(sectionOf(after, 'countdown').enabled).toBe(false);
    expect(sectionOf(after, 'faq').enabled).toBe(true);
    expect(sectionOf(after, 'faq').data.items?.map((i) => i.q?.he)).toEqual(['יש חניה במקום?', 'יש הסעות?']);
    // a phone shows the page, where the change is
    if (mobile) await expect(page.locator('iframe[title="תצוגה מקדימה של ההזמנה"]')).toBeVisible();

    // "undo" on the toast takes all of it back
    await toast(page, '4 שינויים בוצעו').getByRole('button', { name: 'ביטול' }).click();
    await saved(page);
    const undone = await draft(page, id);
    expect(sectionOf(undone, 'story').data.title?.he).toBe(sectionOf(before, 'story').data.title?.he);
    expect(sectionOf(undone, 'countdown').enabled).toBe(true);
    expect(sectionOf(undone, 'faq').enabled).toBe(false);

    // the model was sent the invitation's texts and settings — never its link
    const sent = (await (
      await fetch(`http://127.0.0.1:${process.env.MOCK_WHATSAPP_PORT || 54340}/__ai/assist`)
    ).json()) as { structured: boolean; task: { language: string; invitation: Record<string, unknown> } }[];
    const mine = sent.at(-1)!;
    expect(mine.structured).toBe(true);
    expect(mine.task.language).toBe('Hebrew');
    expect(JSON.stringify(mine.task.invitation)).not.toContain('slug');
    expect(errors).toEqual([]);
  });

  test('words that change nothing say so, and closing the dialog keeps what was written', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await signUp(page);
    const { id } = await createInvitation(page);
    await open(page, `/app/invitations/${id}/edit`);
    await page.getByTestId('assist-bar').click();
    const dialog = page.getByRole('dialog', { name: 'מה לשנות בהזמנה?' });
    await dialog.getByTestId('assist-text').fill('להחליף תמונה');
    // closed by mistake: the words are still there
    await dialog.getByTestId('assist-cancel').click();
    await expect(dialog).toBeHidden();
    await page.getByTestId('assist-bar').click();
    await expect(dialog.getByTestId('assist-text')).toHaveValue('להחליף תמונה');
    await dialog.getByTestId('assist-ask').click();
    const preview = dialog.getByTestId('assist-preview');
    await expect(preview).toContainText('אין כאן שינוי לבצע');
    await expect(dialog.getByTestId('assist-apply')).toHaveCount(0);
    // back to the words, which are still there
    await dialog.getByTestId('assist-back').click();
    await expect(dialog.getByTestId('assist-text')).toHaveValue('להחליף תמונה');
    await dialog.getByTestId('assist-text').fill('בלה בלה בלה');
    await dialog.getByTestId('assist-ask').click();
    await expect(dialog.getByTestId('assist-preview')).toContainText('בלה בלה בלה');
    await expect(dialog.getByTestId('assist-preview')).toContainText('זה לא ישתנה:');
  });
});
