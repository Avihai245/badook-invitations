import { expect, test, type Page } from '@playwright/test';
import { Client } from 'pg';

// The smart agent (src/features/agent): one chat that runs an event — the host writes, the agent
// answers with cards, and nothing changes until a card is approved on the screen. The model is the
// local stack's stand-in (tests/support/mock-whatsapp.mjs, answerAgent): a reader of the phrases
// written here. Each test signs up its own host (the agent counts messages per host and minute).

const admin = new URL(
  process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/postgres',
);
const DB_URL = Object.assign(new URL(admin), {
  pathname: `/${process.env.PW_DB_NAME || 'badook_e2e'}`,
}).toString();
const MOCK = `http://127.0.0.1:${process.env.MOCK_WHATSAPP_PORT || 54340}`;

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: DB_URL });
  await c.connect();
  try {
    return (await c.query(text, params)).rows as T[];
  } finally {
    await c.end();
  }
}

async function open(page: Page, url: string) {
  const res = await page.goto(url);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  // an agent screen: the conversation kept in this browser is on the screen before anything is counted
  if (/\/agent(?:[?#]|$)/.test(url))
    await page.locator('[data-testid="agent-screen"][data-ready="true"]').waitFor({ state: 'attached' });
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

async function signUp(page: Page, prefix: string) {
  const email = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  await open(page, '/signup');
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  return email;
}

/** An invitation with its place filled in (nothing stops its publishing). */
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
        venue: { name: { he: 'אחוזת הגפן' }, address: { he: 'דרך הכרמים 12, זכרון יעקב' } },
      }),
    });
    return (await res.json()) as { id: string; slug: string };
  });

const setPlan = (email: string, plan: 'free' | 'pro' | 'business') =>
  sql(
    `insert into accounts (user_id, plan) select id, $2 from auth.users where email = $1
     on conflict (user_id) do update set plan = excluded.plan`,
    [email, plan],
  );

interface Draft {
  sections: { id: string; data: { title?: { he?: string } } }[];
}
const draft = (page: Page, id: string) =>
  page.evaluate(async (inv) => {
    const res = await fetch(`/api/invitations/${inv}`, { cache: 'no-store' });
    const body = (await res.json()) as { invitation?: { draft: unknown }; draft?: unknown };
    return (body.invitation?.draft ?? body.draft) as unknown;
  }, id) as Promise<Draft>;
const storyTitle = async (page: Page, id: string) =>
  (await draft(page, id)).sections.find((s) => s.id === 'story')?.data.title?.he ?? null;

const guestsOf = (id: string) =>
  sql<{ name: string; phone: string | null; party_size: number }>(
    `select name, phone, party_size from invitation_guests where invitation_id = $1 order by name`,
    [id],
  );

interface Sent {
  profile: 'start' | 'event';
  structured: boolean;
  host: string;
  system: string[];
  messages: { role: string; content: string }[];
}
const sentToModel = async () => (await (await fetch(`${MOCK}/__ai/agent`)).json()) as Sent[];

/** Writes to the agent and waits for its answer (one more reply on the thread). */
async function say(page: Page, text: string) {
  const replies = page.getByTestId('agent-reply');
  const before = await replies.count();
  await page.getByTestId('agent-input').fill(text);
  await page.getByTestId('agent-send').click();
  await expect(replies).toHaveCount(before + 1, { timeout: 30_000 });
  return replies.nth(before);
}

const card = (page: Page, kind: string) => page.getByTestId(`agent-card-${kind}`).last();
const approve = (page: Page, kind: string) => card(page, kind).getByTestId('agent-approve').click();
const done = (page: Page, kind: string) =>
  expect(card(page, kind)).toHaveAttribute('data-phase', 'done', { timeout: 25_000 });

test.describe('the smart agent', () => {
  test('a new event from a chat: the details, three designs, and on to the event', async ({ page }) => {
    test.setTimeout(150_000);
    const errors = collectErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const email = await signUp(page, 'agent-start');

    // the ways in: the list of events and the start wizard
    await expect(page.getByTestId('list-agent')).toBeVisible();
    await open(page, '/app/invitations/new');
    await page.getByTestId('start-with-agent').click();
    await page.waitForURL(/\/app\/agent$/);
    await expect(page.getByTestId('agent-screen')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'מה חוגגים?' })).toBeVisible();
    await expect(page.getByTestId('agent-screen')).toContainText('מספרי טלפון נשארים במכשיר');
    // the help bubble stays out of the chat's way
    await expect(page.getByTestId('support-launcher')).toBeHidden();

    // a starter chip is a message; the agent asks for the rest
    await page.getByTestId('agent-starters').getByRole('button', { name: 'חתונה' }).click();
    await expect(page.getByTestId('agent-reply')).toHaveCount(1, { timeout: 30_000 });
    await expect(page.getByTestId('agent-card-create')).toHaveCount(0);

    // the details in one line: a card with them and three designs — nothing exists yet
    await say(page, 'של נועה ואיתי ב-17.6.2027 בשעה 19:30');
    const create = card(page, 'create');
    await expect(create).toBeVisible();
    await expect(create).toContainText('חתונה');
    await expect(create).toContainText('נועה');
    await expect(create).toContainText('איתי');
    await expect(create).toContainText('19:30');
    await expect(create.getByTestId('agent-design')).toHaveCount(3);
    const events = () =>
      sql(`select 1 from invitations i join auth.users u on u.id = i.owner_id where u.email = $1`, [email]);
    expect(await events()).toHaveLength(0);

    // a design, an approval: the event, and the same chat goes on inside it
    await create.getByTestId('agent-design').nth(1).click();
    await create.getByTestId('agent-approve').click();
    await page.waitForURL(/\/app\/invitations\/[^/]+\/agent$/, { timeout: 30_000 });
    await expect(page.getByTestId('agent-screen')).toBeVisible();
    await expect(page.getByTestId('agent-thread')).toContainText('האירוע נוצר והטיוטה מוכנה');
    await expect(page.getByTestId('agent-user').first()).toContainText('חתונה');
    await expect(page.getByTestId('agent-status')).toContainText('טיוטה');
    await expect(page.getByTestId('agent-chips').getByRole('button').first()).toBeVisible();
    expect(await events()).toHaveLength(1);
    const id = /invitations\/([^/]+)\/agent/.exec(page.url())![1]!;
    const d = (await draft(page, id)) as unknown as { event: { date: string; startTime: string } };
    expect(d.event.date).toBe('2027-06-17');
    expect(d.event.startTime).toBe('19:30');

    // the place is still missing: publishing says so (and how to fix it), with nothing to approve
    await say(page, 'לפרסם את ההזמנה');
    const publish = card(page, 'publish');
    await expect(publish.getByTestId('agent-publish-blockers')).toContainText('שם המקום');
    await expect(publish.getByTestId('agent-approve')).toHaveCount(0);
    await expect(publish).toContainText('אפשר גם לכתוב כאן בצ׳אט');

    // the model was asked with the start rules, in the structured format
    const sent = (await sentToModel()).filter((s) => s.profile === 'start');
    expect(sent.at(-1)!.structured).toBe(true);
    expect(sent.at(-1)!.system[0]).toContain('You start a new event for its host');
    expect(errors).toEqual([]);
  });

  test('a new event whose plan ran out after the card: the card says so and shows the plans', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signUp(page, 'agent-limit');
    await open(page, '/app/agent');
    await say(page, 'חתונה של נועה ואיתי ב-17.6.2027 בשעה 19:30');
    const create = card(page, 'create');
    await expect(create.getByTestId('agent-design')).toHaveCount(3);

    // the free plan's one event is taken elsewhere before the approval
    await createInvitation(page);
    await create.getByTestId('agent-approve').click();
    await expect(create).toHaveAttribute('data-phase', 'failed', { timeout: 25_000 });
    await expect(create).toContainText('הגעתם למספר האירועים');
    await expect(create.getByRole('link', { name: 'לחבילות' })).toHaveAttribute('href', '/app/billing');
    await expect(create.getByTestId('agent-approve')).toHaveCount(0);
  });

  test('a change to the invitation: shown first, saved on approval, taken back in one step; then published', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const mobile = testInfo.project.name === 'mobile';
    const errors = collectErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signUp(page, 'agent-edit');
    const { id } = await createInvitation(page);

    // from the event's home: one line, asked in the chat (and gone from the address)
    await open(page, `/app/invitations/${id}`);
    await page.getByTestId('ask-agent-input').fill('שנו את הכותרת של הסיפור "הדרך שלנו"');
    await page.getByTestId('ask-agent-send').click();
    await page.waitForURL(new RegExp(`/app/invitations/${id}/agent`));
    await expect(page.getByTestId('agent-reply')).toHaveCount(1, { timeout: 30_000 });
    await expect(page).toHaveURL(new RegExp(`/app/invitations/${id}/agent$`));
    await expect(page.getByTestId('agent-user')).toContainText('הדרך שלנו');

    // what would change, on the card — the draft is as it was
    const edit = card(page, 'edit');
    await expect(edit.getByTestId('agent-edit-preview')).toBeVisible({ timeout: 25_000 });
    await expect(edit.getByTestId('agent-edit-preview')).toContainText('כותרת חדשה: הדרך שלנו');
    const before = await storyTitle(page, id);
    expect(before).not.toBe('הדרך שלנו');
    if (!mobile)
      await expect(page.getByTestId('agent-preview-state')).toHaveAttribute('data-proposed', 'true');

    await approve(page, 'edit');
    await done(page, 'edit');
    expect(await storyTitle(page, id)).toBe('הדרך שלנו');
    if (!mobile)
      await expect(page.getByTestId('agent-preview-state')).toHaveAttribute('data-proposed', 'false');

    // one step back
    await edit.getByTestId('agent-undo').click();
    await expect(edit).toHaveAttribute('data-phase', 'undone', { timeout: 20_000 });
    expect(await storyTitle(page, id)).toBe(before);

    // a model that says "done" is not believed: the device's own words, and a card to approve
    const claimed = await say(page, 'בוצע');
    await expect(claimed).not.toContainText('פרסמתי');
    await expect(claimed).toContainText('שום דבר לא נשמר עד שתאשרו');
    const publish = card(page, 'publish');
    await expect(publish).toHaveAttribute('data-phase', 'ready');
    expect(
      (await sql<{ status: string }>(`select status from invitations where id = $1`, [id]))[0]!.status,
    ).toBe('draft');

    // two changes in one answer: the first to approve, the second waits
    const two = await say(page, 'שתי פעולות');
    await expect(two.getByTestId('agent-card-edit')).toHaveCount(1);
    await expect(two.getByTestId('agent-card-publish')).toHaveCount(0);
    await expect(two).toContainText('צעד אחד בכל פעם');
    // the older publish card is still there to approve
    await say(page, 'לפרסם את ההזמנה');
    await approve(page, 'publish');
    await done(page, 'publish');
    await expect(card(page, 'publish')).toContainText('ההזמנה באוויר');
    // done, the card keeps what it did (the first publishing), not the event's state since
    await expect(card(page, 'publish').getByRole('heading')).toHaveText('פרסום ההזמנה');
    await expect(card(page, 'publish')).not.toContainText('אין שינויים חדשים');
    await expect(card(page, 'publish')).not.toContainText('השינויים שבטיוטה');
    await expect(page.getByTestId('agent-status')).toContainText('באוויר');
    expect(
      (await sql<{ status: string }>(`select status from invitations where id = $1`, [id]))[0]!.status,
    ).toBe('published');

    // the conversation is this browser's: there after a reload, gone with "a new chat"
    await open(page, `/app/invitations/${id}/agent`);
    await expect(page.getByTestId('agent-user').first()).toContainText('הדרך שלנו');
    // said where the host is reading: this is an earlier visit's conversation
    await expect(page.getByTestId('agent-restored')).toBeVisible();
    // what was done stays as a line of record (the cards themselves are this visit's)
    await expect(page.locator('[data-testid="agent-past"][data-kind="publish"]').last()).toHaveAttribute(
      'data-state',
      'done',
    );
    await expect(page.getByTestId('agent-approve')).toHaveCount(0);
    await page.getByTestId('agent-new-chat').click();
    await page.getByTestId('agent-new-chat-confirm').click();
    await expect(page.getByTestId('agent-user')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'במה נתחיל?' })).toBeVisible();
    await open(page, `/app/invitations/${id}/agent`);
    await expect(page.getByTestId('agent-user')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('guests: a pasted list read on the device, who has not answered, an answer, a removal', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors = collectErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signUp(page, 'agent-guests');
    const { id } = await createInvitation(page);
    await open(page, `/app/invitations/${id}/agent`);
    await expect(page.getByRole('heading', { name: 'במה נתחיל?' })).toBeVisible();
    const asked = (await sentToModel()).length;

    // "paste a list" says how, above the box — until the list is sent
    await page.getByTestId('agent-starters').getByRole('button', { name: 'להדביק רשימת מוזמנים' }).click();
    const pasteHint = page.getByText('אפשר להדביק כאן רשימה שלמה');
    await expect(pasteHint).toBeVisible();

    // a pasted list: read here, shown to approve — the model is not asked
    const replies = page.getByTestId('agent-reply');
    const pasted = 'משפחת כהן 0501234567 4\nדנה לוי 052-7654321 2\nיוסי פרץ\nחברים מהצבא 0541112233 3';
    await page.getByTestId('agent-input').fill(pasted);
    await page.getByTestId('agent-send').click();
    await expect(replies).toHaveCount(1);
    await expect(pasteHint).toHaveCount(0);
    const add = card(page, 'add_guests');
    await expect(add).toContainText('הוספת 4 מוזמנים');
    await expect(add).toContainText('משפחת כהן');
    await expect(add).toContainText('0501234567');
    // (the mock is shared by the workers: other tests' calls may come in meanwhile, but none holds this
    // list — what is looked for is the conversation, not the agent's rules, which use the same group
    // name as an example)
    const conversations = (await sentToModel()).slice(asked).map((s) => s.messages);
    expect(JSON.stringify(conversations)).not.toMatch(/יוסי פרץ|0541112233|חברים מהצבא 0541/);
    expect(await guestsOf(id)).toHaveLength(0);
    await approve(page, 'add_guests');
    await done(page, 'add_guests');
    await expect(add).toContainText('נוספו 4');
    const list = await guestsOf(id);
    expect(list.map((g) => g.name).sort()).toEqual(
      ['דנה לוי', 'חברים מהצבא', 'יוסי פרץ', 'משפחת כהן'].sort(),
    );
    expect(list.find((g) => g.name === 'משפחת כהן')).toMatchObject({ phone: '+972501234567', party_size: 4 });

    // the same list again: nobody is new — the rows with a phone are updated, and the card says so
    await page.getByTestId('agent-input').fill(pasted);
    await page.getByTestId('agent-send').click();
    await expect(replies).toHaveCount(2);
    const again = card(page, 'add_guests');
    await expect(again).toContainText('עדכון 3 מוזמנים');
    await expect(again).not.toContainText('הוספת 3 מוזמנים');
    await expect(again.getByTestId('agent-approve')).toContainText('עדכון');

    // who hasn't answered: a list, nothing to approve
    await say(page, 'מי לא ענה?');
    const show = card(page, 'show_guests');
    await expect(show).toContainText('עוד לא ענו');
    await expect(show.getByTestId('agent-guests-count')).toContainText('4 מוזמנים');
    await expect(show.getByTestId('agent-approve')).toHaveCount(0);

    // an answer the host heard on the phone
    await say(page, 'סמנו שמשפחת כהן מגיעים');
    await expect(card(page, 'set_answers')).toContainText('משפחת כהן');
    await approve(page, 'set_answers');
    await done(page, 'set_answers');
    const [reply] = await sql<{ attending: boolean; adults_count: number }>(
      `select r.attending, r.adults_count from rsvp_responses r join invitation_guests g on g.id = r.guest_id
       where g.invitation_id = $1 and g.name = 'משפחת כהן'`,
      [id],
    );
    expect(reply).toMatchObject({ attending: true, adults_count: 4 });

    // a phone typed in the chat never reaches the model: a placeholder goes, the number stays here
    await say(page, 'הוסיפו את רות אברהם 0509998877');
    const one = card(page, 'add_guests');
    await expect(one).toContainText('רות אברהם');
    await expect(one).toContainText('0509998877');
    await approve(page, 'add_guests');
    await done(page, 'add_guests');
    expect((await guestsOf(id)).find((g) => g.name === 'רות אברהם')?.phone).toBe('+972509998877');

    // a removal names who goes, and is final only on approval; someone not on the list is said so
    await say(page, 'הסירו את יוסי פרץ');
    await expect(card(page, 'remove_guests')).toContainText('יוסי פרץ');
    expect(await guestsOf(id)).toHaveLength(5);
    await approve(page, 'remove_guests');
    await done(page, 'remove_guests');
    expect((await guestsOf(id)).map((g) => g.name)).not.toContain('יוסי פרץ');
    const nobody = await say(page, 'הסירו את זלמן שזר');
    await expect(nobody.getByTestId('agent-card-remove_guests')).toHaveCount(0);
    await expect(nobody).toContainText('לא מצאתי ברשימה את "זלמן שזר"');

    // a phone that is another guest's is not taken over under a new name: the row is left out
    const clash = await say(page, 'הוסיפו את דוד המלך 0501234567');
    await expect(clash.getByTestId('agent-add-mark')).toHaveAttribute('data-mark', 'taken');
    await expect(clash.getByTestId('agent-add-mark')).toContainText('משפחת כהן');
    await expect(clash.getByTestId('agent-approve')).toBeDisabled();

    // nothing the model was sent holds a phone number
    const all = JSON.stringify((await sentToModel()).slice(asked));
    expect(all).not.toMatch(/050\D?123|0501234567|0509998877|972501234567|052\D?765/);
    expect(all).toContain('[[tel1]]');
    // and the copy kept in this browser has none either
    const stored = await page.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith('badook.agent.v1:'))
        .map((k) => localStorage.getItem(k))
        .join('\n'),
    );
    expect(stored).toContain('רות אברהם');
    expect(stored).not.toMatch(/0509998877|0501234567/);
    expect(errors).toEqual([]);
  });

  test('tables: added on approval; seating everyone needs the package that has it', async ({ page }) => {
    test.setTimeout(180_000);
    const errors = collectErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const email = await signUp(page, 'agent-tables');
    const { id } = await createInvitation(page);
    await open(page, `/app/invitations/${id}/agent`);
    await page
      .getByTestId('agent-input')
      .fill('משפחת כהן 0501234567 4\nחברים מהצבא 0541112233 4\nמשפחת פרץ 0527654321 2');
    await page.getByTestId('agent-send').click();
    await approve(page, 'add_guests');
    await done(page, 'add_guests');
    await say(page, 'סמנו שמשפחת כהן מגיעים');
    await approve(page, 'set_answers');
    await done(page, 'set_answers');

    const tables = () =>
      sql<{ number: number; seats: number }>(
        `select number, capacity as seats from seating_tables where invitation_id = $1 and deleted_at is null order by number`,
        [id],
      );
    await say(page, 'להוסיף 3 שולחנות של 10');
    await expect(card(page, 'add_tables')).toContainText('3 שולחנות עגולים, 10 מקומות בכל אחד');
    expect(await tables()).toHaveLength(0);
    await approve(page, 'add_tables');
    await done(page, 'add_tables');
    expect(await tables()).toEqual([
      { number: 1, seats: 10 },
      { number: 2, seats: 10 },
      { number: 3, seats: 10 },
    ]);
    // and back
    await card(page, 'add_tables').getByTestId('agent-undo').click();
    await expect(card(page, 'add_tables')).toHaveAttribute('data-phase', 'undone', { timeout: 20_000 });
    expect(await tables()).toHaveLength(0);
    // a table larger than a table may be: offered at the largest, and said — never another size in silence
    const large = await say(page, 'להוסיף 2 שולחנות של 60');
    await expect(large.getByTestId('agent-card-add_tables')).toContainText(
      '2 שולחנות עגולים, 40 מקומות בכל אחד',
    );
    await expect(large).toContainText('שולחן יכול להיות עד 40 מקומות');
    await say(page, 'להוסיף 2 שולחנות של 10');
    await approve(page, 'add_tables');
    await done(page, 'add_tables');

    // the free package: seating everyone is the Premium package's — said, with the way to it
    const free = await say(page, 'הושיבו את כולם');
    await expect(free.getByTestId('agent-card-upgrade')).toBeVisible();
    await expect(free.getByTestId('agent-card-auto_seat')).toHaveCount(0);
    // the words above the notice are the device's own (the model's spoke of a change no card makes)
    await expect(free).toContainText('אי אפשר לעשות מכאן כרגע');
    await expect(free).not.toContainText('אפשר להושיב את כל מי שאישר');

    await setPlan(email, 'pro');
    await open(page, `/app/invitations/${id}/agent`);
    await say(page, 'הושיבו את כולם');
    await expect(card(page, 'auto_seat')).toContainText('הושבה אוטומטית');
    // one family is "משפחה אחת", not "1 משפחות"
    await expect(card(page, 'auto_seat')).toContainText('המערכת תושיב משפחה אחת (');
    await approve(page, 'auto_seat');
    await done(page, 'auto_seat');
    const seated = await sql<{ name: string; number: number }>(
      `select g.name, t.number from seat_assignments a
         join seating_tables t on t.id = a.table_id
         join seating_units u on u.id = a.unit_id
         join invitation_guests g on g.id = u.guest_id
       where t.invitation_id = $1 and t.deleted_at is null`,
      [id],
    ).catch(() => null);
    if (seated) expect(seated.map((s) => s.name)).toContain('משפחת כהן');

    // in words: what would change on the plan as it is, then saved
    await say(page, `לפנות את שולחן ${seated?.find((s) => s.name === 'משפחת כהן')?.number ?? 1}`);
    const arrange = card(page, 'arrange');
    await expect(arrange.getByTestId('agent-arrange-preview')).toBeVisible({ timeout: 25_000 });
    await approve(page, 'arrange');
    await done(page, 'arrange');

    // the tables switched off for this event: no package is sold — the way to switch them back on
    const off = await page.evaluate(async (inv) => {
      const res = await fetch(`/api/invitations/${inv}/features`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ feature: 'seating', off: true }),
      });
      return res.status;
    }, id);
    expect(off).toBe(200);
    await open(page, `/app/invitations/${id}/agent`);
    const closed = await say(page, 'להוסיף 2 שולחנות של 10');
    await expect(closed.getByTestId('agent-card-add_tables')).toHaveCount(0);
    await expect(closed.getByTestId('agent-card-upgrade')).toContainText('סידור השולחנות כבוי');
    await expect(closed.getByTestId('agent-card-upgrade').getByRole('link')).toHaveAttribute(
      'href',
      new RegExp(`/app/invitations/${id}/settings`),
    );
    expect(errors).toEqual([]);
  });

  test('when it fails or is stopped nothing is lost; the event has its ways in', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000);
    const mobile = testInfo.project.name === 'mobile';
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signUp(page, 'agent-errors');
    const { id } = await createInvitation(page);

    // the ways in: the sidebar (wide screens), the strip on every other screen (phones)
    await open(page, `/app/invitations/${id}/guests`);
    if (mobile) await page.getByTestId('event-bar-agent').click();
    else await page.getByTestId('event-sidebar').locator('[data-nav="agent"]').click();
    await page.waitForURL(new RegExp(`/app/invitations/${id}/agent$`));
    await expect(page.getByTestId('agent-screen')).toBeVisible();

    // the model fails: said plainly, the words stay, "try again" asks again
    await page.getByTestId('agent-input').fill('נפילה');
    await page.getByTestId('agent-send').click();
    await expect(page.getByTestId('agent-error')).toBeVisible({ timeout: 40_000 });
    await expect(page.getByTestId('agent-user')).toContainText('נפילה');
    await expect(page.getByTestId('agent-retry')).toBeVisible();

    // stopped by the host: nothing arrives after it
    await page.getByTestId('agent-input').fill('לאט לאט');
    await page.getByTestId('agent-send').click();
    await expect(page.getByTestId('agent-thinking')).toBeVisible();
    await page.getByTestId('agent-stop').click();
    await expect(page.getByTestId('agent-error')).toContainText('נעצר לבקשתכם');
    await page.waitForTimeout(4500);
    await expect(page.getByTestId('agent-reply')).toHaveCount(0);

    // an ordinary question: an answer, a way to the screen where it is done, and what to ask next
    // (sent with the keyboard's Enter, which a phone's keyboard shows as "send")
    const before = await page.getByTestId('agent-reply').count();
    await page.getByTestId('agent-input').fill('איך שולחים את ההזמנה?');
    await page.getByTestId('agent-input').press('Enter');
    await expect(page.getByTestId('agent-reply')).toHaveCount(before + 1, { timeout: 30_000 });
    await expect(page.getByTestId('agent-input')).toHaveValue('');
    const how = page.getByTestId('agent-reply').nth(before);
    await expect(how.getByTestId('agent-card-link')).toContainText('שליחת ההזמנה');
    await expect(how.getByTestId('agent-card-link')).toHaveAttribute(
      'href',
      new RegExp(`/app/invitations/${id}/`),
    );

    // on a phone the event opens over the chat, and the phone's Back closes it (the agent stays)
    if (mobile) {
      await page.getByTestId('agent-open-canvas').click();
      await expect(page.getByTestId('agent-canvas')).toBeVisible();
      await page.goBack();
      await expect(page.getByTestId('agent-canvas')).toBeHidden();
      await expect(page).toHaveURL(new RegExp(`/app/invitations/${id}/agent$`));
      await expect(page.getByTestId('agent-screen')).toBeVisible();
      // closed by its own button, as before
      await page.getByTestId('agent-open-canvas').click();
      await page.getByTestId('agent-close-canvas').click();
      await expect(page.getByTestId('agent-canvas')).toBeHidden();
      await expect(page).toHaveURL(new RegExp(`/app/invitations/${id}/agent$`));
    }

    // back to the event
    await page.getByTestId('agent-back').click();
    await page.waitForURL(new RegExp(`/app/invitations/${id}$`));

    // an event in the archive has no agent
    await sql(`update invitations set status = 'archived' where id = $1`, [id]);
    await page.goto(`/app/invitations/${id}/agent`);
    await page.waitForURL(new RegExp(`/app/invitations/${id}$`));
  });
});
