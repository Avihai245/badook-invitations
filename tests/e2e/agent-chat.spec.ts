import { expect, test, type Page } from '@playwright/test';
import { setPlan } from './support/plan';

// The agent's studio end to end (features/agent-exec, docs/chat-agent/ANALYSIS-3.md), on the path
// production runs: OpenAI's key and no Anthropic key. A host signs up, opens an event's "smart agent" —
// the studio: the chat beside the invitation (on a phone, a switch between the two) — and in the chat
//   • asks for a light blue opening section: the chat reads the invitation and colours it, with undo;
//   • undoes it, and the draft goes back;
//   • asks for other designs: a row of posters; a tap dresses the invitation in that design, and the
//     invitation beside the chat shows it;
//   • adds a guest, who is on the list, and asks to delete her: a card to confirm, and only after
//     "confirm" is she gone;
// then, on another screen, asks the bubble for a gentle animation: the bubble opens the studio, which
// does it there, in the same conversation.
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
  // the AI tools are part of the paid plans
  await setPlan(email, 'pro');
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

/** The draft's design and its first section's motion, as the editor's API returns them. */
async function draftDesign(page: Page, id: string) {
  return page.evaluate(async (id) => {
    const res = await fetch(`/api/invitations/${id}`);
    const body = (await res.json()) as {
      templateId: string;
      draft: { sections: Array<{ animation?: { enter?: { preset?: string } } | null }> };
    };
    return { templateId: body.templateId, motion: body.draft.sections[0]?.animation?.enter?.preset ?? null };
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

test('the studio designs, undoes, changes the design, adds a guest and asks before deleting', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await signUp(page);
  const { id } = await createInvitation(page);
  const studio = `/app/invitations/${id}/agent`;

  // the event's "smart agent" (the sidebar's first item; on phones, the top bar's icon, which the
  // event's home doesn't have) opens the studio
  const phone = (page.viewportSize()?.width ?? 0) < 1024;
  await page.goto(phone ? `/app/invitations/${id}/guests` : `/app/invitations/${id}`);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await (phone ? page.getByTestId('event-bar-agent') : page.locator('[data-nav="agent"]')).click();
  await expect(page).toHaveURL(new RegExp(`${studio}$`));
  const chat = page.getByTestId('agent-chat');
  await expect(chat).toBeVisible({ timeout: 20_000 });
  // no bubble over the studio
  await expect(page.getByTestId('agent-launcher')).toHaveCount(0);
  const preview = page.getByTestId('studio-preview');
  if (phone) {
    // a phone: the chat, and the invitation one tap away
    await expect(preview).toBeHidden();
    await page.getByTestId('studio-toggle').click();
    await expect(preview).toBeVisible();
    await page.getByTestId('studio-toggle').click();
    await expect(chat).toBeVisible();
  } else await expect(preview).toBeVisible();
  await expect(chat.getByTestId('agent-starters')).toBeVisible();

  // 1. a design change: done at once, with undo
  await say(page, 'תצבע את הרקע של אזור הפתיחה בתכלת');
  await expect(chat.getByText('צבעתי את הרקע של אזור הפתיחה בתכלת')).toBeVisible({ timeout: 30_000 });
  await expect(chat.getByText('אזור הפתיחה ברקע תכלת')).toBeVisible();
  await expect.poll(() => firstSectionBg(page, id)).toBe('#cde9f7');
  // a phone on the chat: "see the change" shows the invitation
  if (phone) {
    await page.getByTestId('studio-see-change').click();
    await expect(preview).toBeVisible();
    await page.getByTestId('studio-toggle').click();
  }

  // 2. undo: the draft goes back
  await chat.getByRole('button', { name: 'ביטול השינוי' }).click();
  await expect(chat.getByText('הפעולה בוטלה')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => firstSectionBg(page, id)).not.toBe('#cde9f7');

  // 3. other designs: posters to tap; the tap changes the design, and the invitation beside shows it
  await say(page, 'תראה לי עיצובים אחרים');
  const first = chat.getByTestId('agent-posters').first();
  await expect(first).toBeVisible({ timeout: 30_000 });
  await expect(first.locator('[data-template="sahar-bordeaux"]')).toHaveCount(0); // the current one
  const shown = await first
    .locator('button[data-template]')
    .evaluateAll((bs) => bs.map((b) => b.getAttribute('data-template')));
  expect(shown).toHaveLength(6);
  // more: the row's last tile brings the next designs, none of them shown before
  await first.getByTestId('agent-posters-more').click();
  const posters = chat.getByTestId('agent-posters').nth(1);
  await expect(posters).toBeVisible({ timeout: 30_000 });
  const next = await posters
    .locator('button[data-template]')
    .evaluateAll((bs) => bs.map((b) => b.getAttribute('data-template')));
  expect(next.length).toBeGreaterThan(0);
  expect(next.filter((t) => shown.includes(t))).toEqual([]);
  const pick = posters.locator('button[data-template]').first();
  const chosen = await pick.getAttribute('data-template');
  expect(chosen).toBeTruthy();
  await pick.click();
  await expect(chat.getByText('החלפתי את העיצוב')).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await draftDesign(page, id)).templateId).toBe(chosen);
  await expect(preview).toHaveAttribute('data-template', chosen!, { timeout: 15_000 });

  // 4. a guest added from the chat; a deletion waits for the host's confirmation
  await say(page, 'תוסיף את דנה כהן, 050-1234567, שני אנשים');
  await expect(chat.getByText('הוספתי את דנה כהן לרשימה')).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => guestNames(page, id)).toContain('דנה כהן');
  await say(page, 'תמחק את דנה מהרשימה');
  const confirm = chat.getByTestId('agent-confirm');
  await expect(confirm).toBeVisible({ timeout: 30_000 });
  expect(await guestNames(page, id)).toContain('דנה כהן');
  await confirm.click();
  await expect.poll(() => guestNames(page, id), { timeout: 15_000 }).not.toContain('דנה כהן');

  // 5. the bubble on another screen only asks: a change opens the studio, which does it there
  await page.goto(`/app/invitations/${id}/guests`);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await page.getByTestId('agent-launcher').click();
  await say(page, 'תוסיף אנימציה עדינה');
  await expect(page).toHaveURL(new RegExp(`${studio}$`), { timeout: 30_000 });
  await expect(chat.getByText('הוספתי אנימציה עדינה לכל ההזמנה')).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await draftDesign(page, id)).motion).toBe('fade');
  // the conversation came along: what was said before is still there
  await expect(chat.getByText('החלפתי את העיצוב')).toBeVisible();

  expect(errors).toEqual([]);
});
