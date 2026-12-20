import { expect, test, type Page } from '@playwright/test';

// The agent chat end to end (features/agent-exec), on the path production runs: OpenAI's key and no
// Anthropic key. A host signs up, opens an event's "smart agent" (the chat opens over the event's
// home, the host stays there), and in the chat
//   • asks for a light blue opening section: the chat reads the invitation and colours it, with undo;
//   • undoes it, and the draft goes back;
//   • adds a guest, who is on the list;
//   • asks to delete her: a card to confirm, and only after "confirm" is she gone.
// The model is the stand-in in tests/support/mock-whatsapp.mjs (answerAgentChat), which plays a
// scripted conversation in OpenAI's Chat Completions shape; everything else is the real app and
// database. The shared stack (playwright.config.ts) runs the agent on the Anthropic stand-in, so this
// spec runs only on a stack started without ANTHROPIC_API_KEY, with INVITES_AGENT_EXEC=all,
// OPENAI_API_KEY=e2e-openai-key and INVITES_AI_API_BASE_OPENAI pointing at the stand-in, then
// PW_AGENT_CHAT=1 PW_BASE_URL=… npx playwright test agent-chat (docs/chat-agent/LIVE-CHECK.md).
test.skip(!process.env.PW_AGENT_CHAT, 'needs a stack on the OpenAI path (see the comment above)');

async function signUp(page: Page) {
  const email = `agent-chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  await page.goto('/signup');
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
}

async function createInvitation(page: Page) {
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
    return (await res.json()) as { id: string };
  });
}

/** The draft's first section's own background, as the editor's API returns it. */
async function firstSectionBg(page: Page, id: string) {
  return page.evaluate(async (id) => {
    const res = await fetch(`/api/invitations/${id}`);
    const body = (await res.json()) as {
      draft?: { sections: Array<{ themeOverrides?: { palette?: { bg?: string } } }> };
      document?: { sections: Array<{ themeOverrides?: { palette?: { bg?: string } } }> };
    };
    const doc = body.draft ?? body.document;
    return doc?.sections[0]?.themeOverrides?.palette?.bg ?? null;
  }, id);
}

async function guestNames(page: Page, id: string) {
  return page.evaluate(async (id) => {
    const res = await fetch(`/api/invitations/${id}/guests`);
    const body = (await res.json()) as { guests: Array<{ name: string }> };
    return body.guests.map((g) => g.name);
  }, id);
}

async function say(page: Page, text: string) {
  await page.getByTestId('agent-input').fill(text);
  await page.getByTestId('agent-input').press('Enter');
}

test('the agent chat designs, undoes, adds a guest and asks before deleting', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await signUp(page);
  const { id } = await createInvitation(page);

  // an older link to the event's agent: the event's home, with the chat open over it
  await page.goto(`/app/invitations/${id}/agent`);
  // (the chat takes ?chat=open off the address once it is open)
  await expect(page).toHaveURL(new RegExp(`/app/invitations/${id}$`));
  const chat = page.getByTestId('agent-chat');
  await expect(chat).toBeVisible({ timeout: 20_000 });
  await chat.getByRole('button', { name: 'סגירה' }).click();
  await expect(chat).toBeHidden();

  // the event's "smart agent" (the sidebar's first item; on phones, the top bar's icon, which the
  // event's home doesn't have) opens the chat right where the host is: not the editor
  const phone = (page.viewportSize()?.width ?? 0) < 1024;
  const here = phone ? `/app/invitations/${id}/guests` : `/app/invitations/${id}`;
  if (phone) await page.goto(here);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await (phone ? page.getByTestId('event-bar-agent') : page.locator('[data-nav="agent"]')).click();
  await expect(chat).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${here}$`));

  // 1. a design change: done at once, with undo
  await say(page, 'תצבע את הרקע של אזור הפתיחה בתכלת');
  await expect(chat.getByText('צבעתי את הרקע של אזור הפתיחה בתכלת')).toBeVisible({ timeout: 30_000 });
  await expect(chat.getByText('אזור הפתיחה ברקע תכלת')).toBeVisible();
  await expect.poll(() => firstSectionBg(page, id)).toBe('#cde9f7');

  // 2. undo: the draft goes back
  await chat.getByRole('button', { name: 'ביטול השינוי' }).click();
  await expect(chat.getByText('הפעולה בוטלה')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => firstSectionBg(page, id)).not.toBe('#cde9f7');

  // 3. a guest added from the chat
  await say(page, 'תוסיף את דנה כהן, 050-1234567, שני אנשים');
  await expect(chat.getByText('הוספתי את דנה כהן לרשימה')).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => guestNames(page, id)).toContain('דנה כהן');

  // 4. a deletion waits for the host's confirmation
  await say(page, 'תמחק את דנה מהרשימה');
  const confirm = chat.getByTestId('agent-confirm');
  await expect(confirm).toBeVisible({ timeout: 30_000 });
  expect(await guestNames(page, id)).toContain('דנה כהן');
  await confirm.click();
  await expect.poll(() => guestNames(page, id), { timeout: 15_000 }).not.toContain('דנה כהן');

  expect(errors).toEqual([]);
});
