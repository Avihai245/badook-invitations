import { expect, test, type Page } from '@playwright/test';

// The support assistant, against the Anthropic API stand-in (tests/support/mock-whatsapp.mjs): only
// for signed-in hosts (the public pages don't have it, and the API refuses anyone else); a host asks
// and the answer streams in (links lead only inside the site); the conversation stays while moving
// between pages; an answer can be stopped; a failure gets a kind message; it opens from the floating
// button, the "?" explanations and the editor's bar — and what goes to the API is only the conversation
// and the screen, without ids or the user's details.

const LOCAL = !process.env.PW_BASE_URL;
const MOCK = `http://127.0.0.1:${Number(process.env.PW_WHATSAPP_PORT || 54340)}`;

interface AiRequest {
  headers: { version: string | null };
  body: {
    model: string;
    stream: boolean;
    system: { text: string; cache_control?: { type: string } }[];
    messages: { role: string; content: string }[];
  };
}

/** The last request to the stand-in whose question was `question`. */
async function asked(question: string): Promise<AiRequest | undefined> {
  const all = (await (await fetch(`${MOCK}/__ai`)).json()) as AiRequest[];
  return all.filter((r) => r.body.messages.at(-1)?.content === question).at(-1);
}

async function open(page: Page, url: string) {
  await page.goto(url);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
}

async function signUp(page: Page) {
  const email = `support-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  await page.goto('/signup');
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  return email;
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

/**
 * The assistant from the one help panel: the floating button on a phone, "Guide & help" in the sidebar
 * on a computer — both open the panel on its guide; the assistant is its second tab.
 */
async function openAssistant(page: Page) {
  const launcher = page.getByTestId('support-launcher');
  if (await launcher.isVisible()) await launcher.click();
  else await page.locator('[data-tour="help"]:visible').first().click();
  await page.getByTestId('support-chat').getByRole('tab', { name: 'שאלו את העוזר' }).click();
}

test.describe('the support assistant', () => {
  test.skip(!LOCAL, 'the answers come from the local API stand-in');

  test('only after signing in: the public pages have no assistant, and its API refuses visitors', async ({
    page,
  }) => {
    for (const url of ['/', '/login', '/signup', '/terms']) {
      await open(page, url);
      await expect(page.getByTestId('support-launcher')).toHaveCount(0);
      await expect(page.getByTestId('support-chat')).toHaveCount(0);
    }
    const res = await page.request.post('/api/support/chat', {
      data: { messages: [{ role: 'user', content: 'איך יוצרים הזמנה?' }], page: '/' },
    });
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ ok: false, code: 'unauthorized' });
  });

  test('a host asks: the answer streams in, links stay inside the site, and the conversation stays', async ({
    page,
  }) => {
    await signUp(page);
    const launcher = page.getByTestId('support-launcher');
    await openAssistant(page);
    const chat = page.getByRole('dialog', { name: 'העוזר של Badook' });
    await expect(chat).toBeVisible();
    await expect(launcher).toBeHidden();
    await expect(chat.getByText(/היי! אני העוזר של Badook/)).toBeVisible();

    const question = 'איך מעלים רשימת מוזמנים מאקסל?';
    await chat.getByRole('button', { name: question }).click();
    const log = chat.getByRole('log');
    await expect(log.getByText(question, { exact: true })).toBeVisible();
    const steps = log.locator('ol > li');
    await expect(steps).toHaveCount(3);
    await expect(steps.first().locator('strong')).toHaveText('מוזמנים');
    await expect(log.getByRole('link', { name: 'טופס יצירת קשר' })).toHaveAttribute('href', '/contact');
    // an address outside the site stays plain text
    await expect(log.getByText(/https:\/\/evil\.example\/login/)).toBeVisible();
    await expect(log.locator('a[href*="evil.example"]')).toHaveCount(0);

    // what went to the API: the rules and the manual (cached), the screen, the question — nothing else
    const sent = await asked(question);
    expect(sent?.headers.version).toBe('2023-06-01');
    expect(sent?.body.stream).toBe(true);
    expect(sent?.body.system[0]?.cache_control).toEqual({ type: 'ephemeral' });
    expect(sent?.body.system[0]?.text).toContain('<manual>');
    expect(sent?.body.system[1]?.text).toContain('screen of the app: /app/invitations.');
    expect(sent?.body.messages).toEqual([{ role: 'user', content: question }]);

    // off topic: a kind no, and the conversation carries on
    const input = chat.getByRole('textbox', { name: 'כתבו שאלה…' });
    await input.fill('תן לי מתכון לעוגת שוקולד');
    await input.press('Enter');
    await expect(log.getByText('אני יכול לעזור רק בנושאים של Badook')).toBeVisible();
    expect((await asked('תן לי מתכון לעוגת שוקולד'))?.body.messages.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'user',
    ]);

    // Escape closes it (and on a phone the floating button is back; a computer has the sidebar's)
    await input.press('Escape');
    await expect(chat).toBeHidden();
    if ((page.viewportSize()?.width ?? 1440) < 1024) await expect(launcher).toBeVisible();

    // on another page the conversation is still there (this tab only), until starting over
    await open(page, '/app/account');
    await openAssistant(page);
    await expect(chat.getByRole('log').getByText(question, { exact: true })).toBeVisible();
    await chat.getByRole('button', { name: 'שיחה חדשה' }).click();
    await expect(chat.getByRole('log').getByText('אתם:')).toHaveCount(0);
    await expect(chat.getByRole('button', { name: 'איך יוצרים הזמנה ראשונה?' })).toBeVisible();
  });

  test('a long answer can be stopped; when the API fails, a kind message', async ({ page }) => {
    await signUp(page);
    await openAssistant(page);
    const chat = page.getByTestId('support-chat');
    const input = chat.getByRole('textbox', { name: 'כתבו שאלה…' });
    await input.fill('אפשר תשובה ארוכה?');
    await chat.getByRole('button', { name: 'שליחה' }).click();
    await expect(chat.getByText('זו שורה מספר 1 בתשובה ארוכה.')).toBeVisible();
    await chat.getByRole('button', { name: 'עצירה' }).click();
    await expect(chat.getByText('התשובה נעצרה.')).toBeVisible();
    await expect(chat.getByText('זו שורה מספר 60 בתשובה ארוכה.')).toHaveCount(0);

    await input.fill('נפילה');
    await input.press('Enter');
    await expect(chat.getByText(/סליחה, לא הצלחתי לענות כרגע/)).toBeVisible();
    await expect(chat.getByRole('button', { name: 'שליחה' })).toBeVisible();
    // the contact form under its name, never a raw address in the Hebrew text
    await expect(chat.getByRole('link', { name: 'טופס יצירת הקשר' })).toHaveAttribute('href', '/contact');
    await expect(chat.getByRole('log')).not.toContainText('http');
  });

  test('"new conversation" while an answer is written starts clean; a reload mid-answer keeps the question', async ({
    page,
  }) => {
    await signUp(page);
    await openAssistant(page);
    const chat = page.getByTestId('support-chat');
    const input = chat.getByRole('textbox', { name: 'כתבו שאלה…' });
    await input.fill('תשובה ארוכה בבקשה');
    await input.press('Enter');
    await expect(chat.getByText('זו שורה מספר 1 בתשובה ארוכה.')).toBeVisible();
    await chat.getByRole('button', { name: 'שיחה חדשה' }).click();
    await expect(chat.getByRole('log')).not.toContainText('זו שורה מספר');
    await expect(chat.getByText('התשובה נעצרה.')).toHaveCount(0);
    await expect(chat.getByRole('button', { name: 'איך יוצרים הזמנה ראשונה?' })).toBeVisible();
    await expect(chat.getByRole('button', { name: 'שיחה חדשה' })).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem('badook:support'))).toBeNull();

    await input.fill('עוד תשובה ארוכה');
    await input.press('Enter');
    await expect(chat.getByText('זו שורה מספר 1 בתשובה ארוכה.')).toBeVisible();
    await page.reload();
    await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
    await openAssistant(page);
    await expect(chat.getByRole('log').getByText('עוד תשובה ארוכה', { exact: true })).toBeVisible();
    await expect(chat.getByText('התשובה נעצרה.')).toBeVisible();
  });

  test('in the app: from the floating button, the "?" explanations and the editor, with that screen’s suggestions', async ({
    page,
  }, testInfo) => {
    const email = await signUp(page);
    const { id } = await createInvitation(page);
    await open(page, `/app/invitations/${id}/guests`);
    await openAssistant(page);
    const chat = page.getByRole('dialog', { name: 'העוזר של Badook' });
    const question = 'איך שולחים לכולם בוואטסאפ?';
    await chat.getByRole('button', { name: question }).click();
    await expect(chat.getByText(/שאלה טובה!/)).toBeVisible();
    const sent = await asked(question);
    expect(sent?.body.system[1]?.text).toContain('/app/invitations/:id/guests');
    expect(JSON.stringify(sent)).not.toContain(id);
    expect(JSON.stringify(sent)).not.toContain(email);

    // a screen the assistant names always comes as a link — ":id" filled in with this real invitation,
    // never sent to the API (checked above) but substituted here, in the browser, for display only
    const input = chat.getByRole('textbox', { name: 'כתבו שאלה…' });
    await input.fill('תן לי קישור לרשימת המוזמנים');
    await input.press('Enter');
    await expect(chat.getByRole('link', { name: 'רשימת האורחים' })).toHaveAttribute(
      'href',
      `/app/invitations/${id}/guests`,
    );

    await chat.getByRole('button', { name: 'סגירת הצ׳אט' }).click();
    await expect(chat).toBeHidden();

    // an area's "?" ends with a way to ask
    await page.getByTestId('area-help').first().click();
    await page.getByRole('button', { name: 'שאלו את העוזר', exact: true }).click();
    await expect(chat).toBeVisible();
    await chat.getByRole('button', { name: 'סגירת הצ׳אט' }).click();

    // the editor: a small round button in the preview's corner (and its bar — phones: the ⋯ menu); a
    // new conversation there suggests editor questions
    await open(page, `/app/invitations/${id}/edit`);
    const round = page.getByTestId('support-launcher');
    await expect(round).toHaveAttribute('data-compact', '');
    // named for the help panel it opens; on a phone it stays off the form (the top bar has help)
    await expect(round).toHaveAttribute('aria-label', 'צריכים עזרה?');
    if (testInfo.project.name === 'mobile') await expect(round).toBeHidden();
    if (testInfo.project.name === 'mobile') {
      await page.getByRole('button', { name: 'פעולות נוספות' }).click();
      await page.getByRole('menuitem', { name: 'עזרה: שאלו את העוזר' }).click();
    } else await page.getByTestId('support-button').click();
    await expect(chat).toBeVisible();
    await chat.getByRole('button', { name: 'שיחה חדשה' }).click();
    await expect(chat.getByRole('button', { name: 'איך שמים סרטון מיוטיוב ברקע?' })).toBeVisible();
  });

  test('recommending a design links to it directly, and the link actually opens that design', async ({
    page,
  }) => {
    await signUp(page);
    // (the new event's own steps fill the screen: the help opens from every other one)
    await open(page, '/app/invitations');
    await openAssistant(page);
    const chat = page.getByRole('dialog', { name: 'העוזר של Badook' });
    const input = chat.getByRole('textbox', { name: 'כתבו שאלה…' });
    await input.fill('איזה עיצוב מתאים לחתונה?');
    await input.press('Enter');
    // the answer streams in from the model: given time on a busy run, and on a miss the message shows
    // what was answered instead
    await expect(chat.getByRole('log')).toContainText('סהר בורדו', { timeout: 15_000 });
    const link = chat.getByRole('link', { name: 'סהר בורדו' });
    await expect(link).toHaveAttribute('href', '/app/invitations/new?template=sahar-bordeaux');
    await link.click();
    await expect(page.getByRole('dialog', { name: 'סהר בורדו' })).toBeVisible();
  });

  test('a screen the model still names with its raw path in parentheses renders as a real link anyway', async ({
    page,
  }) => {
    // reproduces a real, repeated report: despite the instruction, the model's own answer (canned in
    // tests/support/mock-whatsapp.mjs) names "סידור שולחנות" but still writes its raw technical path
    // right after it, twice. The client-side safety net (linkifyLabeledPaths, SupportChat.client.tsx)
    // must catch this and render real links regardless — not just trust the prompt to be followed.
    await signUp(page);
    const { id } = await createInvitation(page);
    await open(page, `/app/invitations/${id}/guests`);
    await openAssistant(page);
    const chat = page.getByRole('dialog', { name: 'העוזר של Badook' });
    const input = chat.getByRole('textbox', { name: 'כתבו שאלה…' });
    await input.fill('איך עובד סידור שולחנות');
    await input.press('Enter');
    const log = chat.getByRole('log');

    const links = log.getByRole('link', { name: /סידור/ });
    await expect(links).toHaveCount(2);
    await expect(links.nth(0)).toHaveAttribute('href', `/app/invitations/${id}/seating`);
    await expect(links.nth(1)).toHaveAttribute('href', `/app/invitations/${id}/seating`);

    // the raw path itself is never left as visible text, not even once
    await expect(log.getByText('/app/invitations/:id/seating', { exact: false })).toHaveCount(0);
  });
});
