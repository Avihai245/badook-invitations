import { expect, test, type Page, type Route, type TestInfo } from '@playwright/test';
import { seatingHe as S } from '../../src/lib/i18n/seating.he';
import { navTo } from '../support/event-nav';
import {
  LOCAL,
  Presses,
  TABLES_TWO_OUT,
  blocked,
  box,
  canvas,
  centre,
  crosses,
  cut,
  drag,
  expectInHall,
  expectReachable,
  far,
  floor,
  grab,
  holds,
  mapInSight,
  middle,
  newEvent,
  onScreen,
  openSeating,
  panel,
  saved,
  shot,
  standsAt,
  storedOutside,
  storedTable,
  storedTables,
  table,
  toast,
  under,
  untilStored,
  view,
  type EventOptions,
  type Pt,
} from '../support/seating';

// Seating, the moments a host loses a table: dragged past an edge or onto something that isn't the map,
// the wheel or a zoom meanwhile, a slow or a failing save, an answer from the server that arrives in the
// middle of a drag, a second window, leaving at once — and the windows of ordinary laptops (Windows at
// 100, 125 and 150 percent, a zoomed browser), where nothing may lie over a button or a table.
// Each on an event of its own; the list of results: test-results/seating/scenarios-<project>.json.

const T = S.toolbar;
const tool = (page: Page, name: string) =>
  page.getByRole('toolbar', { name: T.label }).getByRole('button', { name, exact: true });
const at = (page: Page, n: number) => standsAt(table(page, n));
const drop = async (page: Page) => {
  await page.mouse.up();
};
const unpick = async (page: Page) => {
  if (await panel(page).count()) await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
};
/** Where the table was let go is where it is: on the screen and, once saved, in the database. */
async function expectKept(page: Page, id: string, n: number) {
  await expectInHall(page, n);
  await expectReachable(page, n);
  const now = await at(page, n);
  await untilStored(async () => {
    const t = await storedTable(id, n);
    return t && far(t, now) < 0.02;
  }, `table ${n} is saved where it was put`).toBe(true);
  return now;
}

interface Scene {
  page: Page;
  id: string;
  testInfo: TestInfo;
}
function scenario(
  area: string,
  name: string,
  run: (s: Scene) => Promise<string | void>,
  options: EventOptions = {},
) {
  test(`${area}: ${name}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'a mouse (the phone: seating-buttons.spec.ts)');
    test.setTimeout(150_000);
    // a common laptop
    await page.setViewportSize({ width: 1366, height: 768 });
    const { id } = await newEvent(page, options);
    await openSeating(page, id);
    const p = new Presses(page, testInfo, 'scenarios', async () => undefined);
    await p.step(area, name, () => run({ page, id, testInfo }));
  });
}

test.describe('seating: a table is never lost', () => {
  test.skip(!LOCAL, 'seeds the local database');

  // ── past the edges ──
  const past: Record<string, (m: { x: number; y: number; width: number; height: number }) => Pt> = {
    right: (m) => ({ x: Math.min(1362, m.x + m.width + 90), y: m.y + m.height / 2 }),
    left: (m) => ({ x: Math.max(3, m.x - 90), y: m.y + m.height / 2 }),
    top: (m) => ({ x: m.x + m.width / 2, y: Math.max(3, m.y - 90) }),
    bottom: (m) => ({ x: m.x + m.width / 2, y: Math.min(765, m.y + m.height + 90) }),
  };
  for (const [edge, to] of Object.entries(past))
    scenario(
      'drag',
      `past the ${edge} edge of the map, let go outside it`,
      async ({ page, id, testInfo }) => {
        await grab(page, 6, to(await box(canvas(page))));
        await expectInHall(page, 6);
        await drop(page);
        await shot(page, testInfo, `scenario-past-${edge}`);
        const put = await expectKept(page, id, 6);
        await saved(page);
        await openSeating(page, id);
        expect(await at(page, 6)).toEqual(put);
        await expectReachable(page, 6);
        expect(await storedOutside(id)).toEqual([]);
      },
    );
  scenario('drag', 'let go over the guest list', async ({ page, id }) => {
    const list = await box(page.getByTestId('guest-units'));
    await drag(page, 7, middle(list));
    await expectKept(page, id, 7);
  });
  scenario('drag', 'let go where its panel was', async ({ page, id, testInfo }) => {
    const c = await centre(page, 6);
    await page.mouse.click(c.x, c.y);
    const to = middle(await box(panel(page)));
    await grab(page, 6, to);
    await drop(page);
    await expect(panel(page)).toBeVisible();
    await expectKept(page, id, 6);
    expect(far(await centre(page, 6), to)).toBeLessThan(25);
    await shot(page, testInfo, 'scenario-under-the-panel');
  });
  scenario('drag', 'the table follows the pointer all the way', async ({ page }) => {
    const start = await centre(page, 6);
    const map = await box(canvas(page));
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    let worst = 0;
    const { scale } = await view(page);
    for (const [fx, fy] of [
      [0.3, 0.4],
      [0.7, 0.3],
      [0.6, 0.7],
      [0.35, 0.65],
    ] as const) {
      const to = { x: map.x + map.width * fx, y: map.y + map.height * fy };
      await page.mouse.move(to.x, to.y, { steps: 8 });
      worst = Math.max(worst, far(await centre(page, 6), to));
    }
    await drop(page);
    // (the grid: up to a quarter of a meter each way)
    expect(worst).toBeLessThan(0.36 * scale + 3);
    return `at most ${Math.round(worst)} px from the pointer`;
  });
  scenario(
    'drag',
    'ten tables moved quickly, one after the other: each stays where it was put',
    async ({ page, id }) => {
      const put = new Map<number, Pt>();
      for (const n of [1, 2, 5, 6, 7, 8, 9, 10, 12, 13]) {
        await page.keyboard.press('Escape');
        const c = await centre(page, n);
        if ((await under(page, c)) !== `table ${n}`) await unpick(page);
        const { scale } = await view(page);
        await drag(page, n, { x: c.x + scale, y: c.y + (n % 2 ? 0.5 : -0.5) * scale });
        put.set(n, await at(page, n));
      }
      for (const [n, p] of put) expect(await at(page, n), `table ${n}`).toEqual(p);
      await saved(page);
      const stored = await storedTables(id);
      for (const [n, p] of put)
        expect(
          far(
            stored.find((t) => t.number === n)!,
            p,
          ),
          `table ${n}`,
        ).toBeLessThan(0.02);
    },
  );
  scenario(
    'drag',
    'the window loses the focus while a table is held: it stays where it was',
    async ({ page, id }) => {
      const c = await centre(page, 6);
      await grab(page, 6, { x: c.x + 60, y: c.y + 30 });
      const held = await at(page, 6);
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      // the button is let go somewhere else; back on the map nothing sticks to the pointer
      await page.mouse.up();
      await page.mouse.move(c.x + 200, c.y + 60, { steps: 5 });
      expect(await at(page, 6)).toEqual(held);
      await expectKept(page, id, 6);
    },
  );

  // ── the wheel and the zoom ──
  for (const ctrl of [false, true])
    scenario(
      'zoom',
      `the ${ctrl ? 'ctrl + ' : ''}wheel turns while a table is held`,
      async ({ page, id }) => {
        const before = await view(page);
        const c = await centre(page, 7);
        const to = { x: c.x - 70, y: c.y + 40 };
        await grab(page, 7, to);
        if (ctrl) await page.keyboard.down('Control');
        for (const by of [400, -900, 300]) await page.mouse.wheel(0, by);
        if (ctrl) await page.keyboard.up('Control');
        await page.mouse.move(to.x + 6, to.y + 4, { steps: 3 });
        const { scale } = await view(page);
        expect(far(await centre(page, 7), { x: to.x + 6, y: to.y + 4 })).toBeLessThan(0.36 * scale + 3);
        await drop(page);
        expect(await view(page)).toEqual(before);
        await expectKept(page, id, 7);
      },
    );
  scenario(
    'zoom',
    'the buttons right after a drag: the table stays put, "everything" shows it',
    async ({ page, id }) => {
      const c = await centre(page, 6);
      await drag(page, 6, { x: c.x + 50, y: c.y + 40 });
      const put = await at(page, 6);
      for (const [name, times] of [
        [T.zoomIn, 3],
        [T.zoomOut, 6],
        [T.zoomIn, 2],
      ] as const)
        for (let i = 0; i < times; i++) {
          const before = (await view(page)).scale;
          await tool(page, name).click();
          const now = (await view(page)).scale;
          if (name === T.zoomIn) expect(now).toBeGreaterThan(before);
          else expect(now).toBeLessThanOrEqual(before);
          expect(await at(page, 6)).toEqual(put);
        }
      await tool(page, T.fit).click();
      await unpick(page);
      await expectReachable(page, 6);
      await expectKept(page, id, 6);
    },
  );
  scenario('zoom', 'out and in to both ends, in the page', ({ page, testInfo }) =>
    bothEnds(page, testInfo, 'page'),
  );
  scenario('zoom', 'out and in to both ends, in full screen', async ({ page, testInfo }) => {
    await page.getByTestId('full-screen').click();
    return bothEnds(page, testInfo, 'full');
  });
  scenario(
    'zoom',
    'zoomed in, a table dragged past the map’s edge is still in sight',
    async ({ page, id }) => {
      const c = await centre(page, 6);
      await page.mouse.move(c.x, c.y);
      for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -150);
      const map = await box(canvas(page));
      await drag(page, 6, { x: map.x - 60, y: c.y });
      await expectKept(page, id, 6);
    },
  );

  // ── the server ──
  const api = (id: string) => `**/api/invitations/${id}/seating`;
  const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
  scenario('saving', 'a slow save (3 s) and another drag meanwhile: both are kept', async ({ page, id }) => {
    let posts = 0;
    await page.route(api(id), async (r: Route) => {
      if (r.request().method() !== 'POST') return r.continue();
      posts++;
      await wait(3000);
      await r.continue();
    });
    const six = await centre(page, 6);
    await drag(page, 6, { x: six.x + 60, y: six.y + 20 });
    const put6 = await at(page, 6);
    await expect.poll(() => posts, { timeout: 5000 }).toBe(1);
    await unpick(page);
    // held across the first save's answer
    const seven = await centre(page, 7);
    await grab(page, 7, { x: seven.x - 40, y: seven.y + 60 });
    const held = await at(page, 7);
    await wait(3500);
    expect(await at(page, 7), 'still in the hand').toEqual(held);
    await drop(page);
    const put7 = await at(page, 7);
    expect(put7).toEqual(held);
    expect(await at(page, 6)).toEqual(put6);
    await saved(page);
    const stored = await storedTables(id);
    expect(
      far(
        stored.find((t) => t.number === 6)!,
        put6,
      ),
    ).toBeLessThan(0.02);
    expect(
      far(
        stored.find((t) => t.number === 7)!,
        put7,
      ),
    ).toBeLessThan(0.02);
    expect(await at(page, 6)).toEqual(put6);
  });
  /** another window's save: table `n` moved to `to`, through the same API the screen uses */
  const elsewhere = (page: Page, id: string, n: number, to: Pt) =>
    page.evaluate(
      async ({ id, n, to }) => {
        const url = `/api/invitations/${id}/seating`;
        const { state } = await (await fetch(url)).json();
        const plan = {
          ...state.plan,
          tables: state.plan.tables.map((t: { number: number }) => (t.number === n ? { ...t, ...to } : t)),
        };
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ version: state.version, plan }),
        });
        if (!res.ok) throw new Error(`save: ${res.status}`);
      },
      { id, n, to },
    );
  const lookAgain = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));
  scenario('refresh', 'the answer arrives in the middle of a drag', async ({ page, id }) => {
    // the other window moved table 13 before; this one hears of it while table 6 is in the hand
    await elsewhere(page, id, 13, { x: 25, y: 16.5 });
    let answer = () => undefined as void;
    const gate = new Promise<void>((ok) => (answer = ok));
    let answered = false;
    await page.route(api(id), async (r) => {
      if (r.request().method() !== 'GET') return r.continue();
      const res = await r.fetch();
      await gate;
      await r.fulfill({ response: res });
      answered = true;
    });
    await lookAgain(page);
    const c = await centre(page, 6);
    const to = { x: c.x + 60, y: c.y + 50 };
    await grab(page, 6, to);
    const held = await at(page, 6);
    answer();
    await expect.poll(() => answered).toBe(true);
    await wait(500);
    expect(await at(page, 6), 'still in the hand').toEqual(held);
    await page.mouse.move(to.x + 30, to.y, { steps: 4 });
    const moved = await at(page, 6);
    expect(moved.x).toBeGreaterThan(held.x);
    await drop(page);
    expect(await at(page, 6)).toEqual(moved);
    await wait(700);
    expect(await at(page, 6), 'after the answer was taken in').toEqual(moved);
    await expectKept(page, id, 6);
    // and the other window's table is not put back
    await untilStored(async () => (await storedTable(id, 13))!.y, 'the other window’s move').toBe(16.5);
  });
  scenario('refresh', 'an older answer that comes late doesn’t put the table back', async ({ page, id }) => {
    let answer = () => undefined as void;
    const gate = new Promise<void>((ok) => (answer = ok));
    let asked = false;
    let answered = false;
    await page.route(api(id), async (r) => {
      if (r.request().method() !== 'GET') return r.continue();
      const res = await r.fetch();
      asked = true;
      await gate;
      await r.fulfill({ response: res });
      answered = true;
    });
    await lookAgain(page);
    await expect.poll(() => asked).toBe(true);
    const c = await centre(page, 6);
    await drag(page, 6, { x: c.x + 70, y: c.y + 40 });
    const put = await at(page, 6);
    await saved(page);
    await untilStored(async () => far((await storedTable(id, 6))!, put) < 0.02, 'saved').toBe(true);
    answer();
    await expect.poll(() => answered).toBe(true);
    await wait(800);
    expect(await at(page, 6)).toEqual(put);
    await expectKept(page, id, 6);
  });
  scenario(
    'refresh',
    'a refresh while nothing is held shows the other window’s move, the map stays',
    async ({ page, id }) => {
      await tool(page, T.zoomIn).click();
      const before = await view(page);
      await elsewhere(page, id, 13, { x: 24, y: 16.5 });
      await lookAgain(page);
      await expect.poll(async () => (await at(page, 13)).y).toBe(16.5);
      expect(await view(page)).toEqual(before);
    },
  );
  scenario('two windows', 'each moves a table: both moves are kept, in both', async ({ page, id }) => {
    const other = await page.context().newPage();
    await other.setViewportSize({ width: 1366, height: 768 });
    await openSeating(other, id);
    await page.bringToFront();
    const a = await centre(page, 6);
    await drag(page, 6, { x: a.x + 60, y: a.y + 30 });
    const put6 = await at(page, 6);
    await saved(page);
    await untilStored(async () => far((await storedTable(id, 6))!, put6) < 0.02, 'the first').toBe(true);
    // the other window doesn't know yet, and saves on top of an older version
    await other.bringToFront();
    await other.route(api(id), (r) =>
      r.request().method() === 'GET' ? wait(1200).then(() => r.continue()) : r.continue(),
    );
    const b = await centre(other, 9);
    await drag(other, 9, { x: b.x + 70, y: b.y - 10 });
    const put9 = await at(other, 9);
    await untilStored(async () => far((await storedTable(id, 9))!, put9) < 0.05, 'the second').toBe(true);
    await untilStored(async () => far((await storedTable(id, 6))!, put6) < 0.05, 'the first still').toBe(
      true,
    );
    await expect.poll(async () => far(await at(other, 6), put6)).toBeLessThan(0.05);
    expect(far(await at(other, 9), put9)).toBeLessThan(0.05);
    await page.bringToFront();
    await lookAgain(page);
    await expect.poll(async () => far(await at(page, 9), put9)).toBeLessThan(0.05);
    await other.close();
  });
  scenario('saving', 'a save that fails: the table stays, "try again" saves it', async ({ page, id }) => {
    let down = true;
    await page.route(api(id), (r) =>
      down && r.request().method() === 'POST'
        ? r.fulfill({ status: 503, json: { ok: false, code: 'failed' } })
        : r.continue(),
    );
    const c = await centre(page, 6);
    await drag(page, 6, { x: c.x + 60, y: c.y + 40 });
    const put = await at(page, 6);
    await saved(page, S.save.failed);
    expect(await at(page, 6)).toEqual(put);
    await lookAgain(page);
    await wait(600);
    expect(await at(page, 6), 'a refresh doesn’t take it back').toEqual(put);
    down = false;
    await page.getByTestId('seating-summary').getByRole('button', { name: S.save.retry }).click();
    await saved(page);
    await expectKept(page, id, 6);
  });
  scenario(
    'leaving',
    'to another screen of the event right after a drag: it is saved',
    async ({ page, id }) => {
      const was = (await storedTable(id, 6))!;
      const c = await centre(page, 6);
      await drag(page, 6, { x: c.x + 60, y: c.y + 40 });
      const put = await at(page, 6);
      expect(far(put, was)).toBeGreaterThan(1);
      await navTo(page, 'guests');
      await page.waitForURL(/\/guests$/);
      await untilStored(
        async () => far((await storedTable(id, 6))!, put) < 0.02,
        'saved on the way out',
      ).toBe(true);
      await page.goBack();
      await expect(table(page, 6)).toBeAttached();
      expect(await at(page, 6)).toEqual(put);
    },
  );

  // ── tables that are outside already ──
  scenario(
    'outside',
    'two tables stored outside the hall: said, and back in one press',
    async ({ page, id, testInfo }) => {
      const notice = page.getByTestId('tables-outside');
      await expect(notice).toContainText('שולחנות 10 ו-12 נמצאים מחוץ לאולם.');
      await shot(page, testInfo, 'scenario-outside');
      await notice.getByTestId('bring-inside').click();
      await expect(notice).toHaveCount(0);
      await untilStored(() => storedOutside(id), 'nobody outside').toEqual([]);
      for (const n of [10, 12]) await expectReachable(page, n);
      await shot(page, testInfo, 'scenario-brought-back');
    },
    { tables: TABLES_TWO_OUT },
  );
  scenario(
    'outside',
    'a table stored outside is picked and dragged back by hand',
    async ({ page, id }) => {
      for (const n of [12, 10]) {
        await unpick(page);
        await tool(page, T.fit).click();
        const c = await centre(page, n);
        expect(await under(page, c), `table ${n} under the mouse`).toBe(`table ${n}`);
        await drag(page, n, await onScreen(page, { x: n === 12 ? 20 : 10, y: 14 }));
        await expectInHall(page, n);
      }
      await untilStored(() => storedOutside(id), 'nobody outside').toEqual([]);
    },
    { tables: TABLES_TWO_OUT },
  );
  scenario(
    'outside',
    '"move table 10 next to table 11" in words really brings it',
    async ({ page, id, testInfo }) => {
      await page.getByTestId('arrange-open').first().click();
      const d = page.getByRole('dialog', { name: S.arrange.title });
      await d.getByTestId('arrange-text').fill('להזיז את שולחן 10 ליד שולחן מספר 11');
      await d.getByTestId('arrange-ask').click();
      await expect(d.getByTestId('arrange-preview')).toBeVisible({ timeout: 20_000 });
      await d.getByTestId('arrange-apply').click();
      await expect(toast(page, S.arrange.done.one)).toBeVisible();
      await untilStored(async () => {
        const [a, b] = [(await storedTable(id, 10))!, (await storedTable(id, 11))!];
        return far(a, b) < 5;
      }, 'beside table 11').toBe(true);
      expect(await storedOutside(id)).toEqual([12]);
      await expectReachable(page, 10);
      await shot(page, testInfo, 'scenario-in-words');
    },
    { tables: TABLES_TWO_OUT },
  );

  // ── the screen itself ──
  scenario('screen', 'into full screen and out after a drag: every table is there', async ({ page, id }) => {
    const c = await centre(page, 6);
    await drag(page, 6, { x: c.x + 60, y: c.y + 40 });
    const put = await at(page, 6);
    await unpick(page);
    await page.getByTestId('full-screen').click();
    for (let n = 1; n <= 14; n++) await expectReachable(page, n);
    const f = await centre(page, 7);
    await drag(page, 7, { x: f.x - 60, y: f.y + 40 });
    const put7 = await expectKept(page, id, 7);
    await page.getByRole('button', { name: S.actions.exitFullScreen }).first().click();
    await unpick(page);
    await mapInSight(page);
    const map = await box(canvas(page));
    for (let n = 1; n <= 14; n++) expect(holds(map, await centre(page, n)), `table ${n}`).toBe(true);
    expect(await at(page, 6)).toEqual(put);
    expect(await at(page, 7)).toEqual(put7);
  });
  scenario(
    'screen',
    'larger text (accessibility menu): the table still follows the pointer',
    async ({ page, id }) => {
      await page.evaluate(() => {
        document.documentElement.dataset.a11yText = '3';
      });
      await page.waitForTimeout(400);
      await mapInSight(page);
      const c = await centre(page, 6);
      const to = { x: c.x + 80, y: c.y + 40 };
      await grab(page, 6, to);
      const held = far(await centre(page, 6), to);
      await drop(page);
      expect(held).toBeLessThan(16);
      await expectKept(page, id, 6);
    },
  );
  scenario('screen', 'dark look: the same screen, every table reachable', async ({ page, testInfo }) => {
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    for (let n = 1; n <= 14; n++) await expectReachable(page, n);
    const c = await centre(page, 6);
    await page.mouse.click(c.x, c.y);
    await expectReachable(page, 6);
    await shot(page, testInfo, 'scenario-dark');
  });
});

/** Zooms all the way out and all the way in with the buttons, and back: the hall never goes away. */
async function bothEnds(page: Page, testInfo: TestInfo, where: string) {
  await tool(page, T.fit).click();
  const whole = (await view(page)).scale;
  for (let i = 0; i < 16; i++) await tool(page, T.zoomOut).click();
  const [hall, map] = [await box(floor(page)), await box(canvas(page))];
  await shot(page, testInfo, `scenario-furthest-${where}`);
  const share = Math.max(hall.width / map.width, hall.height / map.height);
  expect(share, 'the hall at its smallest').toBeGreaterThan(0.3);
  expect(holds(map, middle(hall))).toBe(true);
  const out = (await view(page)).scale;
  for (let i = 0; i < 30; i++) await tool(page, T.zoomIn).click();
  expect((await view(page)).scale).toBeGreaterThan(whole * 4);
  expect(crosses(await box(floor(page)), map)).toBe(true);
  for (let i = 0; i < 40 && (await view(page)).scale > whole; i++) await tool(page, T.zoomOut).click();
  // (zoomed around the middle of the map: the hall comes back where it was)
  for (let n = 1; n <= 14; n++) expect(holds(map, await centre(page, n)), `table ${n}`).toBe(true);
  return `from ${(out / whole).toFixed(2)} to ${((await view(page)).scale / whole).toFixed(2)} of the whole hall`;
}

// Ordinary windows: a full HD laptop on Windows at 100, 125 and 150 percent, a small laptop, and the
// browser itself zoomed to 125, 150, 175 and 200 percent.
const WINDOWS = [
  { name: '1920x953 (100%)', width: 1920, height: 953, dsf: 1 },
  { name: '1536x730 (125%)', width: 1536, height: 730, dsf: 1.25 },
  { name: '1280x595 (150%)', width: 1280, height: 595, dsf: 1.5 },
  { name: '1366x650 (small laptop)', width: 1366, height: 650, dsf: 1 },
  { name: '1097x521 (175%)', width: 1097, height: 521, dsf: 1.75 },
  { name: '1024x487 (125% and browser 150%)', width: 1024, height: 487, dsf: 1.875 },
  { name: '960x476 (200%)', width: 960, height: 476, dsf: 2 },
];
test.describe('seating: ordinary windows, nothing over a button or a table', () => {
  test.skip(!LOCAL, 'seeds the local database');
  for (const w of WINDOWS)
    test(w.name, async ({ page, browser }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'computers');
      test.setTimeout(180_000);
      const { id } = await newEvent(page);
      const context = await browser.newContext({
        storageState: await page.context().storageState(),
        viewport: { width: w.width, height: w.height },
        deviceScaleFactor: w.dsf,
        locale: 'he-IL',
        baseURL: testInfo.project.use.baseURL,
      });
      const p2 = await context.newPage();
      const p = new Presses(p2, testInfo, 'scenarios', async () => undefined);
      await openSeating(p2, id);
      const area = `window ${w.name}`;
      const tidy = w.name.replace(/[^\d]+/g, '-').replace(/-$/, '');
      const bar = p2.getByRole('toolbar', { name: T.label });

      await p.step(area, 'in the page: every toolbar button can be pressed', async () => {
        await bar.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await shot(p2, testInfo, `window-${tidy}-page`);
        expect(await cut(p2.getByTestId('seating-editor'))).toEqual([]);
        const here = await blocked(bar);
        if (!here.length) return;
        // under the accessibility button, which floats halfway down every page: clear once it scrolls on
        await p2.mouse.move(w.width / 2, 200);
        await p2.evaluate(() => window.scrollBy({ top: 90, behavior: 'instant' }));
        const then = await blocked(bar);
        expect(here.filter((x) => then.includes(x))).toEqual([]);
        return `at one scroll position only: ${here.join(', ')}`;
      });
      await p.step(area, 'in the page: each table picked shows beside its panel', async () => {
        await mapInSight(p2);
        const lost: string[] = [];
        for (let n = 1; n <= 14; n++) {
          await unpick(p2);
          const c = await centre(p2, n);
          const there = await under(p2, c);
          if (there !== `table ${n}`) {
            lost.push(`table ${n} is under ${there}`);
            continue;
          }
          await p2.mouse.click(c.x, c.y);
          await expect(panel(p2)).toBeVisible();
          const seen = await under(p2, await centre(p2, n));
          if (seen !== `table ${n}`) lost.push(`table ${n}, picked, is under ${seen}`);
        }
        await shot(p2, testInfo, `window-${tidy}-page-picked`);
        await unpick(p2);
        expect(lost).toEqual([]);
      });
      await p.step(area, 'full screen: every button of both bars can be pressed', async () => {
        await p2.getByTestId('full-screen').click();
        await expect(p2.getByRole('button', { name: S.actions.exitFullScreen }).first()).toBeVisible();
        await shot(p2, testInfo, `window-${tidy}-full`);
        expect(await cut(p2.getByTestId('seating-editor'))).toEqual([]);
        expect(await blocked(p2.getByTestId('seating-editor'))).toEqual([]);
        expect(await blocked(bar)).toEqual([]);
      });
      await p.step(area, 'full screen: every table can be pressed', async () => {
        for (let n = 1; n <= 14; n++) await expectReachable(p2, n);
      });
      await p.step(
        area,
        'full screen: each table picked shows beside its panel, whose buttons can be pressed',
        async () => {
          for (let n = 1; n <= 14; n++) {
            await unpick(p2);
            const c = await centre(p2, n);
            await p2.mouse.click(c.x, c.y);
            await expect(panel(p2)).toBeVisible();
            await expectReachable(p2, n);
            await panel(p2).evaluate((el) => el.scrollTo(0, 0));
            const top = await panel(p2).getByRole('button', { name: S.inspector.close }).boundingBox();
            expect(await under(p2, middle(top!)), 'its X').toBe(S.inspector.close);
            expect(await blocked(panel(p2))).toEqual([]);
            expect(await cut(panel(p2))).toEqual([]);
          }
          await shot(p2, testInfo, `window-${tidy}-full-picked`);
        },
      );
      await p.step(area, 'full screen: a drag to the corners stays reachable', async () => {
        const map = await box(canvas(p2));
        for (const [n, x, y] of [
          [1, map.x + 2, map.y + 2],
          [4, map.x + map.width - 2, map.y + 2],
          [9, map.x + 2, map.y + map.height - 2],
          [13, map.x + map.width - 2, map.y + map.height - 2],
        ] as const) {
          await unpick(p2);
          await drag(p2, n, { x, y });
          await expectInHall(p2, n);
          await expectReachable(p2, n);
        }
        await shot(p2, testInfo, `window-${tidy}-full-corners`);
      });
      await context.close();
    });
});
