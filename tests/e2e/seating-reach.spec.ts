import { mkdirSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { Client } from 'pg';
import { navTo } from '../support/event-nav';

// Seating: every table stays within reach. A host kept losing tables: one dragged vanished, others
// jumped on and off the screen, two were stored outside the 30×20 m hall and couldn't be dragged back.
// Here, with a real mouse: a drag stops at the walls and follows the pointer (also when the wheel
// turns), picking a table leaves the map still and the table in sight beside its panel, tables outside
// the hall are said and brought back in one press, and full screen keeps the floating buttons off the map.

const LOCAL = !process.env.PW_BASE_URL;
const admin = new URL(
  process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/postgres',
);
const DB_URL = Object.assign(new URL(admin), {
  pathname: `/${process.env.PW_DB_NAME || 'badook_e2e'}`,
}).toString();
/** Screenshots of the key states, to look at (gitignored). */
const SCREENS = 'test-results/seating';

type Box = { x: number; y: number; width: number; height: number };

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: DB_URL });
  await c.connect();
  try {
    return (await c.query(text, params)).rows as T[];
  } finally {
    await c.end();
  }
}

/** A new host with a wedding, two families who are coming, and tables where `spots` says. */
async function setup(page: Page, spots: { n: number; x: number; y: number }[]): Promise<string> {
  await page.goto('/signup');
  await page.fill(
    'input[name=email]',
    `seat-reach-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
  );
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  const id = await page.evaluate(async () => {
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
    return ((await res.json()) as { id: string }).id;
  });
  // the seating is part of Pro: open on this free event, as on one that used it before
  await sql(`select public.invitation_feature_grant($1, 'seating', true)`, [id]);
  for (const [name, coming] of [
    ['משפחת אלון', 4],
    ['משפחת ברוש', 3],
  ] as const) {
    const [guest] = await sql<{ id: string }>(
      `insert into invitation_guests (invitation_id, name, party_size, token) values ($1, $2, $3, $4) returning id`,
      [id, name, coming, `reach${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`],
    );
    await sql(
      `insert into rsvp_responses (invitation_id, attending, locale, primary_name, adults_count, children_count, edit_token_hash, guest_id)
       values ($1, true, 'he', $2, $3, 0, $4, $5)`,
      [id, name, coming, `h-${Math.random()}`, guest!.id],
    );
  }
  // as the editor saves it: the tables, the two families at the first two of them
  await page.evaluate(
    async ({ id, spots }) => {
      const url = `/api/invitations/${id}/seating`;
      const { state } = (await (await fetch(url)).json()) as {
        state: { version: number; plan: { layout: unknown }; units: { id: string }[] };
      };
      const tables = spots.map((s) => ({
        id: crypto.randomUUID(),
        number: s.n,
        label: null,
        shape: 'round',
        capacity: 10,
        x: s.x,
        y: s.y,
        w: 1.8,
        h: 1.8,
        rotation: 0,
        zones: [],
        locked: false,
      }));
      const plan = {
        ...state.plan,
        tables,
        assignments: Object.fromEntries(
          state.units.map((u, i) => [u.id, { tableId: tables[i]!.id, source: 'host' }]),
        ),
        rules: [],
        units: {},
      };
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ version: state.version, plan }),
      });
      if (!res.ok) throw new Error(`save: ${res.status} ${await res.text()}`);
    },
    { id, spots },
  );
  return id;
}

async function open(page: Page, id: string) {
  await page.goto(`/app/invitations/${id}/seating`);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await expect(canvas(page).locator('[data-table-number]').first()).toBeAttached();
  // the whole map on the screen, clear of the page's own bars
  await canvas(page).evaluate((el) => el.scrollIntoView({ block: 'center' }));
}

const canvas = (page: Page) => page.getByTestId('seating-canvas');
const tableOnMap = (page: Page, n: number) => canvas(page).locator(`[data-table-number="${n}"]`);
const floor = (page: Page) => canvas(page).locator('svg > g > rect').first();
const inspector = (page: Page) => page.getByTestId('table-inspector');
/** where the map is: its zoom and pan */
const view = (page: Page) => canvas(page).locator('svg > g').first().getAttribute('transform');
const box = async (l: Locator): Promise<Box> => (await l.boundingBox())!;
const middle = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const saved = (page: Page) =>
  expect(page.getByRole('status').filter({ hasText: 'כל השינויים נשמרו' })).toBeVisible({ timeout: 15_000 });

async function shot(page: Page, name: string, project: string) {
  mkdirSync(SCREENS, { recursive: true });
  await page.screenshot({ path: `${SCREENS}/${project}-${name}.png` });
}

const crosses = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/** `inner` is inside `outer`, give or take `by` pixels */
function expectInside(inner: Box, outer: Box, by: number, what: string) {
  expect(inner.x, `${what}: left`).toBeGreaterThanOrEqual(outer.x - by);
  expect(inner.y, `${what}: top`).toBeGreaterThanOrEqual(outer.y - by);
  expect(inner.x + inner.width, `${what}: right`).toBeLessThanOrEqual(outer.x + outer.width + by);
  expect(inner.y + inner.height, `${what}: bottom`).toBeLessThanOrEqual(outer.y + outer.height + by);
}
/** The table shows whole on the map, and its panel isn't over it. */
async function expectInSight(page: Page, n: number) {
  await expect(inspector(page)).toBeVisible();
  const table = await box(tableOnMap(page, n));
  expectInside(table, await box(canvas(page)), 2, `table ${n} on the map`);
  expect(crosses(table, await box(inspector(page))), `table ${n} under its panel`).toBe(false);
}
/** Presses the table and moves the mouse to `to`, still pressed. */
async function grab(page: Page, n: number, to: { x: number; y: number }) {
  const from = middle(await box(tableOnMap(page, n)));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 6, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
}

/** Twelve tables in rows across the 30×20 m room. */
const ROWS = [4, 10, 16].flatMap((y, r) => [4, 11.5, 18.5, 26].map((x, c) => ({ n: r * 4 + c + 1, x, y })));
/** The chairs around a table's top may stand past the wall it touches: 0.54 m of them. */
const chairs = async (page: Page) => ((await box(floor(page))).width / 30) * 0.56;

test.describe('seating: every table within reach', () => {
  test.skip(!LOCAL, 'seeds the local database');
  test.beforeEach(async ({ page }, testInfo) => {
    test.setTimeout(150_000);
    // a common laptop
    if (testInfo.project.name === 'desktop') await page.setViewportSize({ width: 1366, height: 768 });
  });

  test('a drag past every edge stops at the wall; the wheel meanwhile throws nothing', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'one run: a mouse');
    const id = await setup(page, ROWS);
    await open(page, id);
    const map = await box(canvas(page));
    const ends = {
      right: { x: Math.min(1360, map.x + map.width + 60), y: map.y + map.height / 2 },
      left: { x: map.x - 60, y: map.y + map.height / 2 },
      top: { x: map.x + map.width / 2, y: map.y - 60 },
      bottom: { x: map.x + map.width / 2, y: Math.min(760, map.y + map.height + 60) },
    };
    for (const [edge, to] of Object.entries(ends)) {
      const before = await view(page);
      await grab(page, 6, to);
      // while it is held: already where it would be put down, and no panel over the map
      expectInside(
        await box(tableOnMap(page, 6)),
        await box(floor(page)),
        await chairs(page),
        `held: ${edge}`,
      );
      await expect(inspector(page)).toBeHidden();
      const held = await box(tableOnMap(page, 6));
      await page.mouse.up();
      await expect(inspector(page)).toBeVisible();
      expectInside(
        await box(tableOnMap(page, 6)),
        await box(floor(page)),
        await chairs(page),
        `put: ${edge}`,
      );
      if ((await view(page)) === before) {
        const put = await box(tableOnMap(page, 6));
        expect(Math.abs(put.x - held.x) + Math.abs(put.y - held.y)).toBeLessThan(2);
      }
      await expectInSight(page, 6);
      await shot(page, `edge-${edge}`, testInfo.project.name);
    }

    // the wheel turns while a table is held: the map stays, and the table is under the pointer
    const before = await view(page);
    const target = middle(await box(tableOnMap(page, 7)));
    await grab(page, 2, { x: target.x, y: target.y - 60 });
    await page.mouse.wheel(0, 400);
    await page.mouse.wheel(0, -900);
    await page.mouse.move(target.x + 4, target.y - 70, { steps: 3 });
    expect(await view(page)).toBe(before);
    const held = middle(await box(tableOnMap(page, 2)));
    expect(Math.hypot(held.x - (target.x + 4), held.y - (target.y - 70))).toBeLessThan(20);
    await page.mouse.up();
    await saved(page);
    const out = await sql(
      `select number from seating_tables where invitation_id = $1 and deleted_at is null
       and (x < 0.85 or y < 0.85 or x > 29.15 or y > 19.15)`,
      [id],
    );
    expect(out).toEqual([]);
  });

  test('zoomed in, a table let go past the map’s edge is still in sight', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'one run: a mouse');
    const id = await setup(page, ROWS);
    await open(page, id);
    const map = await box(canvas(page));
    const at = middle(await box(tableOnMap(page, 6)));
    await page.mouse.move(at.x, at.y);
    for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -100);
    await grab(page, 6, { x: map.x - 80, y: at.y });
    await page.mouse.up();
    // (it is larger than the strip it was left on: its middle is on the map, clear of its panel)
    await expect(inspector(page)).toBeVisible();
    const table = await box(tableOnMap(page, 6));
    expectInside({ ...middle(table), width: 0, height: 0 }, map, 0, 'the middle of table 6');
    expect(crosses(table, await box(inspector(page)))).toBe(false);
    await shot(page, 'zoomed-in', testInfo.project.name);
    // and a hard swipe the other way doesn't shrink the hall to a stamp, or lose it
    await page.mouse.move(at.x, at.y);
    for (let i = 0; i < 30; i++) await page.mouse.wheel(0, 900);
    const hall = await box(floor(page));
    expect(hall.width).toBeGreaterThan(map.width * 0.3);
    expect(crosses(hall, map)).toBe(true);
  });

  test('picking tables one after the other: the map stays still, each shows beside its panel', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'one run: the map and its panel side by side');
    const id = await setup(page, ROWS);
    await open(page, id);
    const before = await view(page);
    const at = await box(floor(page));
    for (const { n } of ROWS) {
      const spot = middle(await box(tableOnMap(page, n)));
      // the last table's panel may lie over this one: closed, as a host does
      if (
        (await inspector(page).count()) &&
        crosses(await box(tableOnMap(page, n)), await box(inspector(page)))
      )
        await page.keyboard.press('Escape');
      await page.mouse.click(spot.x, spot.y);
      await expect(inspector(page).getByRole('heading', { name: `שולחן ${n}`, exact: true })).toBeVisible();
      await expectInSight(page, n);
      expect(await view(page), `the map after picking table ${n}`).toBe(before);
      expect(await box(floor(page))).toEqual(at);
      if (n === 6) await shot(page, 'picked', testInfo.project.name);
    }
  });

  test('a table dragged to where the panel opens is in sight once it is let go', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'one run: a mouse');
    const id = await setup(page, [
      { n: 1, x: 4, y: 3 },
      { n: 2, x: 11.5, y: 3 },
      { n: 6, x: 11.5, y: 10 },
    ]);
    await open(page, id);
    const first = middle(await box(tableOnMap(page, 6)));
    await page.mouse.click(first.x, first.y);
    await expect(inspector(page)).toBeVisible();
    // the middle of the panel, then the other side, where it opens next
    for (let i = 0; i < 2; i++) {
      const under = middle(await box(inspector(page)));
      await grab(page, 6, under);
      await expect(inspector(page)).toBeHidden();
      await page.mouse.up();
      await expectInSight(page, 6);
      const now = middle(await box(tableOnMap(page, 6)));
      expect(Math.hypot(now.x - under.x, now.y - under.y)).toBeLessThan(25);
    }
    await shot(page, 'dropped-under-the-panel', testInfo.project.name);
    // the arrow keys take it on, past the panel and the map's edge: never out of sight
    await tableOnMap(page, 6).focus();
    for (let i = 0; i < 12; i++) await page.keyboard.press('Shift+ArrowLeft');
    await expectInSight(page, 6);
    for (let i = 0; i < 24; i++) await page.keyboard.press('Shift+ArrowRight');
    await expectInSight(page, 6);
  });

  test('tables stored outside the hall: said, brought back in one press, with their guests', async ({
    page,
  }, testInfo) => {
    const project = testInfo.project.name;
    // tables 10 and 12 are far outside the walls; the two families sit at tables 10 and 1
    const id = await setup(page, [
      { n: 10, x: 42.5, y: 28.5 },
      { n: 1, x: 6, y: 6 },
      { n: 2, x: 12, y: 6 },
      { n: 12, x: 59, y: 18 },
    ]);
    const seats = () =>
      sql<{ unit_id: string; number: number }>(
        `select a.unit_id, t.number from seat_assignments a join seating_tables t on t.id = a.table_id
         where t.invitation_id = $1 and t.deleted_at is null order by t.number`,
        [id],
      );
    const outside = () =>
      sql<{ number: number }>(
        `select number from seating_tables where invitation_id = $1 and deleted_at is null
         and (x > 30 or y > 20 or x < 0 or y < 0) order by number`,
        [id],
      );
    const before = await seats();
    expect(before.map((r) => r.number)).toEqual([1, 10]);

    await open(page, id);
    const notice = page.getByTestId('tables-outside');
    await expect(notice).toContainText('שולחנות 10 ו-12 נמצאים מחוץ לאולם.');
    expectInside(await box(notice), await box(canvas(page)), 1, 'the notice on the map');
    await shot(page, 'outside-before', project);
    // nothing moved by itself
    expect((await outside()).map((r) => r.number)).toEqual([10, 12]);

    await notice.getByTestId('bring-inside').click();
    await expect(notice).toHaveCount(0);
    await expect(page.locator('li').filter({ hasText: 'שולחנות 10 ו-12 חזרו לאולם' }).first()).toBeVisible();
    await saved(page);
    await expect(tableOnMap(page, 10)).toBeInViewport();
    await expect(tableOnMap(page, 12)).toBeInViewport();
    await shot(page, 'outside-after', project);
    expect(await outside()).toEqual([]);
    expect(await seats()).toEqual(before);

    // one step: undone, they are outside again; done again, and there after a reload
    await page.getByRole('button', { name: 'ביטול', exact: true }).first().click();
    await expect(notice).toBeVisible();
    await notice.getByTestId('bring-inside').click();
    await saved(page);
    await open(page, id);
    await expect(tableOnMap(page, 12)).toBeVisible();
    await expect(notice).toHaveCount(0);
    expect(await outside()).toEqual([]);
    expect(await seats()).toEqual(before);
    for (const n of [10, 12])
      expectInside(await box(tableOnMap(page, n)), await box(floor(page)), await chairs(page), `table ${n}`);
  });

  test('full screen: the floating buttons are off the map, the accessibility one in the top bar', async ({
    page,
  }, testInfo) => {
    const project = testInfo.project.name;
    const phone = project === 'mobile';
    const id = await setup(page, ROWS);
    await open(page, id);
    await page.getByTestId(phone ? 'full-screen-phone' : 'full-screen').click();
    const leave = page.getByRole('button', { name: 'יציאה ממסך מלא' }).first();
    await expect(leave).toBeVisible();
    await expect(page.getByTestId('support-launcher').filter({ visible: true })).toHaveCount(0);
    await expect(page.getByTestId('agent-launcher').filter({ visible: true })).toHaveCount(0);
    const button = page.getByTestId('a11y-button');
    await expect(button).toBeVisible();
    expect(crosses(await box(button), await box(canvas(page)))).toBe(false);
    expect(crosses(await box(button), await box(leave))).toBe(false);
    await shot(page, 'full-screen', project);
    // it still opens its menu
    await button.click();
    await expect(page.locator('#a11y-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#a11y-menu')).toHaveCount(0);

    // a table low in the hall, picked: it shows above the phone's panel, or beside it
    const low = middle(await box(tableOnMap(page, 10)));
    if (phone) await page.touchscreen.tap(low.x, low.y);
    else await page.mouse.click(low.x, low.y);
    await expectInSight(page, 10);
    await shot(page, 'full-screen-picked', project);

    await leave.click();
    await expect(leave).toBeHidden();
    // back in the page it floats halfway down the side again
    const height = page.viewportSize()!.height;
    expect(Math.abs(middle(await box(button)).y - height / 2)).toBeLessThan(4);
  });

  test('a move made just before leaving the screen is saved; "undo" on a deletion brings that table back', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'one run: a mouse');
    const id = await setup(page, ROWS);
    await open(page, id);
    // deleted; then another table moved; then "undo" on the notice of the deletion
    const one = middle(await box(tableOnMap(page, 1)));
    await page.mouse.click(one.x, one.y);
    await inspector(page).getByRole('button', { name: 'מחיקה', exact: true }).click();
    await expect(tableOnMap(page, 1)).toHaveCount(0);
    const five = middle(await box(tableOnMap(page, 5)));
    await grab(page, 5, { x: five.x + 5, y: five.y - 60 });
    await page.mouse.up();
    const moved = await box(tableOnMap(page, 5));
    await page
      .locator('li')
      .filter({ hasText: 'שולחן 1 נמחק' })
      .getByRole('button', { name: 'ביטול' })
      .click();
    await expect(tableOnMap(page, 1)).toHaveCount(1);
    expect((await box(tableOnMap(page, 5))).y).toBeCloseTo(moved.y, 0);
    await saved(page);
    const seated = await sql<{ number: number }>(
      `select t.number from seat_assignments a join seating_tables t on t.id = a.table_id
       where t.invitation_id = $1 and t.deleted_at is null order by t.number`,
      [id],
    );
    expect(seated.map((r) => r.number)).toEqual([1, 2]);

    // moved, and straight on to another screen of the event
    const at = async () =>
      Number(
        (
          await sql<{ y: string }>(
            `select y from seating_tables where invitation_id = $1 and number = 11 and deleted_at is null`,
            [id],
          )
        )[0]!.y,
      );
    const was = await at();
    // (the last table's panel may lie over this one: closed, as a host does)
    await page.keyboard.press('Escape');
    await expect(inspector(page)).toHaveCount(0);
    const eleven = middle(await box(tableOnMap(page, 11)));
    await grab(page, 11, { x: eleven.x, y: eleven.y - 50 });
    await page.mouse.up();
    await navTo(page, 'guests');
    await page.waitForURL(/\/guests$/);
    await expect.poll(at, { timeout: 10_000 }).toBeLessThan(was - 1);
  });
});
