import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { PNG } from 'pngjs';
import { seatingEn as EN } from '../../src/lib/i18n/seating.en';
import { seatingHe as S } from '../../src/lib/i18n/seating.he';
import { eventDayHe as D } from '../../src/lib/i18n/event-day.he';
import {
  FAMILIES,
  LOCAL,
  Presses,
  box,
  button,
  canvas,
  centre,
  centreOf,
  crosses,
  drag,
  expectInHall,
  expectReachable,
  family,
  far,
  fingers,
  floor,
  holds,
  landmark,
  mapInSight,
  markPanel,
  middle,
  newEvent,
  onScreen,
  openSeating,
  panel,
  saved,
  shot,
  shown,
  sql,
  standsAt,
  storedLayout,
  storedSeats,
  storedTable,
  storedTables,
  table,
  tables,
  toast,
  under,
  untilStored,
  view,
  type EventOptions,
} from '../support/seating';

// Seating, every control: each button, field, switch and key of the seating screen is really pressed —
// with a mouse on a computer, a finger on a phone — and what it does is checked on the screen, and
// after a reload where it saves. One named step a control; a control that fails doesn't stop the ones
// after it. The list of results: test-results/seating/buttons-<project>.json.

const fill = (s: string, v: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? `{${k}}`));
const dialog = (page: Page, name: string | RegExp) =>
  page.getByRole('dialog', typeof name === 'string' ? { name, exact: true } : { name });
const T = S.toolbar;
const I = S.inspector;

/** A picture of a hall: walls and a stage. */
function hallPng(w: number, h: number): Buffer {
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const wall = x < 6 || y < 6 || x >= w - 6 || y >= h - 6;
      const stage = y < h * 0.16 && x > w * 0.35 && x < w * 0.65;
      const v = wall ? 70 : stage ? 205 : 249;
      png.data.set([v, v, stage ? 235 : v, 255], (y * w + x) * 4);
    }
  return PNG.sync.write(png);
}

interface Screen {
  id: string;
  email: string;
  p: Presses;
  phone: boolean;
  /** the map, or the guest list (a phone shows one at a time) */
  show(pane: 'map' | 'guests'): Promise<void>;
  /** picks a table with a press on it */
  pick(n: number): Promise<void>;
  reload(): Promise<void>;
}

async function start(page: Page, testInfo: TestInfo, options: EventOptions = {}): Promise<Screen> {
  test.setTimeout(420_000);
  const { id, email } = await newEvent(page, options);
  const phone = testInfo.project.name === 'mobile';
  if (!phone) await page.setViewportSize({ width: 1440, height: 900 });
  const reload = () => openSeating(page, id);
  const p = new Presses(page, testInfo, 'buttons', reload);
  const show = async (pane: 'map' | 'guests') => {
    if (!phone) return;
    // (in full screen its own, on top of the page's)
    const tabs = page.getByRole('radiogroup', { name: S.mobileTabs.label }).filter({ visible: true }).last();
    const tab = tabs.getByRole('radio').nth(pane === 'map' ? 0 : 1);
    if ((await tab.getAttribute('aria-checked')) !== 'true') await tab.tap();
    if (pane === 'map') await mapInSight(page);
  };
  const pick = async (n: number) => {
    await show('map');
    await mapInSight(page);
    const title = panel(page).getByRole('heading', { name: fill(I.tableTitle, { number: n }), exact: true });
    // (picked already: a second press this soon would be a double click)
    if (await title.count()) return;
    if ((await under(page, await centre(page, n))) !== `table ${n}`) await closePanel(page);
    const at = await centre(page, n);
    if (phone) await page.touchscreen.tap(at.x, at.y);
    else await page.mouse.click(at.x, at.y);
    await expect(title).toBeVisible();
  };
  await reload();
  return { id, email, p, phone, show, pick, reload };
}

const count = (page: Page) => tables(page).count();
const panelButton = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true });
const pressed = (l: Locator, on: boolean) => expect(l).toHaveAttribute('aria-pressed', String(on));
const chosen = (l: Locator) => expect(l).toHaveAttribute('aria-checked', 'true');
/** Lets go of what is picked: the panel's X with a finger, Esc on a computer. */
const closePanel = async (page: Page) => {
  const open = panel(page).or(markPanel(page));
  if (!(await open.count())) return;
  if (page.viewportSize()!.width < 640) {
    await open.getByRole('button', { name: new RegExp(`^(${I.close}|${EN.inspector.close})$`) }).tap();
  } else {
    // (typed in a field, Esc is the field's; a button's explanation under the mouse takes the first one)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    if (await open.count()) await page.keyboard.press('Escape');
  }
  await expect(open).toHaveCount(0);
};

test.describe('seating: every control', () => {
  test.skip(!LOCAL, 'seeds the local database');

  test('the page’s header, the summary, the video’s card, saving that failed', async ({ page }, testInfo) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const { id, p, reload, show } = await start(page, testInfo);
    const area = 'header';
    // "send guests their table" is only looked at: nothing may go out
    const sends: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/notices/.test(r.url())) sends.push(r.url());
    });

    await p.step(area, 'the summary line', async () => {
      await expect(page.getByTestId('seating-summary')).toContainText(
        fill(S.summary.seated, { seated: 62, confirmed: 95 }),
      );
      await expect(page.getByTestId('seating-summary')).toContainText('14 שולחנות · 161 מקומות');
      await expect(page.getByTestId('seating-summary')).toContainText('9 משפחות עוד בלי שולחן');
      await saved(page);
    });
    await shot(page, testInfo, 'screen');

    await p.step(area, 'auto seating: opens, X closes', async () => {
      await p.press(page.getByTestId('auto-seat').first());
      const d = dialog(page, S.auto.title);
      await expect(d.getByTestId('run-auto')).toBeVisible();
      await p.press(d.getByRole('button', { name: S.auto.close }).first());
      await expect(d).toHaveCount(0);
    });
    await p.step(area, 'write what to change: opens, cancel closes', async () => {
      await p.press(page.getByTestId('arrange-open').first());
      const d = dialog(page, S.arrange.title);
      await expect(d.getByTestId('arrange-text')).toBeVisible();
      await p.press(d.getByTestId('arrange-cancel'));
      await expect(d).toHaveCount(0);
    });
    await p.step(area, 'send guests their table: opens (nothing is sent)', async () => {
      await p.press(page.getByTestId('seating-notices'));
      const d = dialog(page, D.notices.title);
      await expect(d.locator('[data-notice-row]')).toHaveCount(16);
      await expect(d.getByTestId('notices-send')).toBeVisible();
      await shot(page, testInfo, 'notices');
    });
    for (const [k, n] of [
      ['all', 29],
      ['update', 0],
      ['told', 0],
      ['unsent', 16],
    ] as const)
      await p.step(area, `send guests their table: the "${k}" tab`, async () => {
        const d = dialog(page, D.notices.title);
        const tab = d.getByRole('radio', { name: new RegExp(`^${D.notices.tabs[k]}`) });
        await p.press(tab);
        await chosen(tab);
        await expect
          .poll(() => d.locator('[data-notice-row]').count())
          .toBe(k === 'all' ? await allRows(d) : n);
      });
    await p.step(area, 'send guests their table: copy a family’s link', async () => {
      const d = dialog(page, D.notices.title);
      await p.press(d.getByRole('button', { name: D.notices.copyLink }).first());
      await expect(toast(page, D.notices.copied)).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/e\/.+\/table\?g=/);
    });
    await p.step(area, 'send guests their table: the table cards to print', async () => {
      const [cards] = await Promise.all([
        page.waitForEvent('popup'),
        p.press(dialog(page, D.notices.title).getByRole('link', { name: D.notices.cards })),
      ]);
      await expect(cards.getByTestId('cards').locator('[data-card]')).toHaveCount(16);
      await cards.close();
    });
    await p.step(area, 'send guests their table: X closes, nothing was sent', async () => {
      const d = dialog(page, D.notices.title);
      await p.press(d.getByRole('button', { name: D.notices.close }).first());
      await expect(d).toHaveCount(0);
      expect(sends).toEqual([]);
    });
    await p.step(area, 'history: opens, closes', async () => {
      await p.press(page.getByTestId('seating-history-button'));
      const d = dialog(page, D.history.title);
      await expect(d).toContainText(D.history.empty);
      await p.press(d.getByRole('button', { name: 'סגירה' }).first());
      await expect(d).toHaveCount(0);
    });
    await p.step(area, 'print: opens the print page', async () => {
      const [print] = await Promise.all([page.waitForEvent('popup'), p.press(page.getByTestId('print'))]);
      await expect(print.getByTestId('print-list')).toContainText('משפחת אלון');
      expect(print.url()).toContain('/seating/print');
      await print.close();
    });
    await p.step(area, 'Excel: downloads the file', async () => {
      const [file] = await Promise.all([page.waitForEvent('download'), p.press(page.getByTestId('excel'))]);
      expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
      return file.suggestedFilename().replace(/-[^-]*\.xlsx$/, '-….xlsx');
    });
    await p.step(area, 'the video guide: opens, plays, closes', async () => {
      await p.press(page.getByTestId('seating-learn'));
      const d = dialog(page, S.learn.title);
      await expect(d.getByTestId('seating-tutorial-video')).toBeVisible();
      await p.press(d.getByRole('button', { name: 'סגירה' }).first());
      await expect(d).toHaveCount(0);
    });
    await p.step(area, 'the video guide: "the full guide" opens the help', async () => {
      await p.press(page.getByTestId('seating-learn'));
      await p.press(dialog(page, S.learn.title).getByRole('button', { name: S.learn.guide }));
      await expect(page.getByTestId('support-chat')).toBeVisible();
      await expect(dialog(page, S.learn.title)).toHaveCount(0);
      await reload();
    });
    await p.step(area, '"?" beside the title: what each button does', async () => {
      await p.press(shown(page.getByRole('button', { name: T.help })));
      const card = dialog(page, S.help.title);
      await expect(card).toContainText(S.help.items.zoom.label);
      await expect(card.getByTestId('area-help-list').locator('li')).toHaveCount(11);
      await page.keyboard.press('Escape');
      await expect(card).toHaveCount(0);
    });

    // the first visit's card
    const again = async () => {
      await page.evaluate(() => window.localStorage.removeItem('seating:learn-card'));
      await reload();
      await expect(page.getByTestId('seating-learn-card')).toBeVisible();
    };
    const gone = async () => {
      await expect(page.getByTestId('seating-learn-card')).toHaveCount(0);
      await reload();
      await expect(page.getByTestId('seating-learn-card')).toHaveCount(0);
    };
    await p.step('video card', 'watch', async () => {
      await again();
      await p.press(page.getByTestId('seating-learn-play'));
      const d = dialog(page, S.learn.title);
      await expect(d).toBeVisible();
      await p.press(d.getByRole('button', { name: 'סגירה' }).first());
      await gone();
    });
    await p.step('video card', 'its picture', async () => {
      await again();
      await p.press(
        page.getByTestId('seating-learn-card').getByRole('button', { name: S.learn.card.play }).first(),
      );
      await expect(dialog(page, S.learn.title)).toBeVisible();
      await gone();
    });
    if (!p.phone)
      await p.step('video card', 'not now', async () => {
        await again();
        await p.press(page.getByRole('button', { name: S.learn.card.dismiss }));
        await gone();
      });
    await p.step('video card', 'X', async () => {
      await again();
      await p.press(page.getByTestId('seating-learn-card').getByRole('button', { name: 'סגירה' }));
      await gone();
    });

    // saving fails: said, print and Excel refuse to show an older plan, "try again" saves
    const url = `**/api/invitations/${id}/seating`;
    await p.step('saving', 'a change that can’t be saved is said', async () => {
      await page.route(url, (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
      await show('map');
      await p.press(page.getByTestId('add-table'));
      await p.press(page.getByRole('menuitem', { name: new RegExp(T.shapes.round) }));
      await saved(page, S.save.failed);
    });
    await p.step('saving', 'Excel meanwhile: refuses, says why', async () => {
      await p.press(page.getByTestId('excel'));
      await expect(toast(page, S.save.notYet)).toBeVisible();
    });
    await p.step('saving', 'print meanwhile: refuses, says why', async () => {
      const [print] = await Promise.all([page.waitForEvent('popup'), p.press(page.getByTestId('print'))]);
      await expect.poll(() => print.isClosed()).toBe(true);
      await expect(toast(page, S.save.notYet)).toBeVisible();
    });
    await p.step('saving', '"try again" saves', async () => {
      await page.unroute(url);
      await p.press(page.getByTestId('seating-summary').getByRole('button', { name: S.save.retry }));
      await saved(page);
      await untilStored(async () => (await storedTables(id)).length, 'the new table').toBe(15);
    });
  });

  test('the guest list: search, filters, seating, a family’s settings, the rules, dragging', async ({
    page,
  }, testInfo) => {
    const { id, p, phone, reload, show } = await start(page, testInfo);
    await show('guests');
    p.onRecovered(() => show('guests'));
    const area = 'guest list';
    const list = page.getByTestId('guests-panel');
    const rows = list.locator('[data-unit-name]');
    const search = list.getByRole('searchbox', { name: S.guests.search });
    // 25 who are coming, and the one who isn't any more but holds no seat isn't listed
    await p.step(area, 'search by a family’s name', async () => {
      await expect(rows).toHaveCount(25);
      await search.fill('פרג');
      await expect(rows).toHaveCount(1);
      await expect(family(page, 'משפחת פרג')).toBeVisible();
    });
    await p.step(area, 'search by a person’s name, and nobody found', async () => {
      await search.fill('יואב');
      await expect(rows).toHaveCount(1);
      await expect(family(page, 'משפחת אלון')).toBeVisible();
      await search.fill('אאאאא');
      await expect(list).toContainText(S.guests.emptyFilter);
      await search.fill('');
      await expect(rows).toHaveCount(25);
    });
    for (const [k, n] of [
      ['unseated', 9],
      ['seated', 16],
      ['all', 25],
    ] as const)
      await p.step(area, `filter: ${k}`, async () => {
        const f = list.getByRole('radio', { name: S.guests.filters[k], exact: true });
        await p.press(f);
        await chosen(f);
        await expect(rows).toHaveCount(n);
      });
    await p.step(area, 'category', async () => {
      const c = list.getByRole('combobox');
      await c.selectOption({ label: 'חברים' });
      await expect(rows).toHaveCount(1);
      await c.selectOption({ label: S.guests.noCategory });
      await expect(rows).toHaveCount(1);
      await expect(family(page, 'שכנים מהבניין')).toBeVisible();
      await c.selectOption({ label: S.guests.allCategories });
      await expect(rows).toHaveCount(25);
    });
    await p.step(area, 'show those who didn’t answer yet', async () => {
      const s = list.getByRole('switch', { name: S.guests.showPending });
      await p.press(s);
      await expect(rows).toHaveCount(28);
      await expect(family(page, 'משפחת אשוח')).toContainText(S.guests.status.pending);
      await p.press(s);
      await expect(rows).toHaveCount(25);
    });
    await p.step(area, 'show those who didn’t answer: its ⓘ', async () => {
      await p.press(list.getByRole('button', { name: new RegExp(S.guests.showPending) }).first());
      await expect(page.getByText(S.guests.showPendingHint)).toBeVisible();
      await page.keyboard.press('Escape');
    });
    await p.step(area, '"table 7" on a family: the table is picked and in sight', async () => {
      await p.press(family(page, 'משפחת נרקיס').getByTestId('unit-table'));
      await expect(panel(page).getByRole('heading', { name: 'שולחן 7' })).toBeVisible();
      await expectReachable(page, 7);
      await shot(page, testInfo, 'shown-from-the-list');
      await closePanel(page);
      await show('guests');
    });
    const picker = page.getByTestId('seat-picker');
    const choice = (n: number) => picker.locator(`[data-table-choice="${n}"]`);
    await p.step(area, '"seat": the tables with room, a full one is closed', async () => {
      await p.press(family(page, 'משפחת פרג').getByTestId('unit-seat'));
      await expect(choice(3)).toBeDisabled();
      await expect(choice(10)).toBeEnabled();
      await shot(page, testInfo, 'seat-picker');
      await p.press(choice(10));
      await expect(toast(page, 'משפחת פרג יושבים בשולחן 10')).toBeVisible();
      await expect(family(page, 'משפחת פרג').getByTestId('unit-table')).toHaveText('שולחן 10');
      await untilStored(async () => (await storedSeats(id))['משפחת פרג'], 'the seat').toBe(10);
    });
    const menu = async (name: string, item: string) => {
      await p.press(family(page, name).getByRole('button', { name: fill(S.guests.more, { name }) }));
      await p.press(page.getByRole('menuitem', { name: item }));
    };
    await p.step(area, 'menu: seat', async () => {
      await menu('משפחת קמה', S.guests.seat);
      await p.press(choice(11));
      await untilStored(async () => (await storedSeats(id))['משפחת קמה'], 'the seat').toBe(11);
    });
    await p.step(area, 'menu: move to another table', async () => {
      await menu('משפחת פרג', S.guests.move);
      await expect(choice(10)).toHaveAttribute('aria-current', 'true');
      await p.press(choice(12));
      await expect(toast(page, 'משפחת פרג עברו לשולחן 12')).toBeVisible();
      await untilStored(async () => (await storedSeats(id))['משפחת פרג'], 'the seat').toBe(12);
    });
    await p.step(area, 'menu: remove from the table', async () => {
      await menu('משפחת פרג', S.guests.unseat);
      await expect(family(page, 'משפחת פרג').getByTestId('unit-seat')).toBeVisible();
      await untilStored(async () => (await storedSeats(id))['משפחת פרג'], 'no seat').toBeUndefined();
    });

    await p.step(area, 'the tables to choose from: X closes', async () => {
      await p.press(family(page, 'משפחת פרג').getByTestId('unit-seat'));
      await expect(picker).toBeVisible();
      await p.press(
        dialog(page, fill(S.picker.seatTitle, { name: 'משפחת פרג' })).getByRole('button', { name: 'סגירה' }),
      );
      await expect(picker).toHaveCount(0);
    });

    // a family's settings
    const unit = page.getByTestId('unit-dialog');
    const U = S.unit;
    const settings = () =>
      sql<Record<string, unknown>>(
        `select u.category, u.pref_stage, u.pref_dance, u.pref_exit, u.accessible from seating_units u
         join invitation_guests g on g.id = u.guest_id where g.invitation_id = $1 and g.name = $2`,
        [id, 'משפחת רימון'],
      ).then((r) => r[0]);
    await p.step('family settings', 'menu: opens', async () => {
      await menu('משפחת רימון', S.guests.settings);
      await expect(dialog(page, 'משפחת רימון')).toBeVisible();
      await shot(page, testInfo, 'family-settings');
    });
    await p.step('family settings', 'category', async () => {
      await unit.getByPlaceholder('צד החתן').fill('שולחן הילדים');
      await unit.getByPlaceholder('צד החתן').blur();
      await untilStored(async () => (await settings())!.category, 'the category').toBe('שולחן הילדים');
    });
    for (const zone of ['stage', 'dance', 'exit'] as const)
      for (const [k, v] of [
        ['near', 1],
        ['far', -1],
        ['either', 0],
        // (left at something: seen after the reload)
        [zone === 'stage' ? 'near' : 'far', zone === 'stage' ? 1 : -1],
      ] as const)
        await p.step('family settings', `${zone}: ${k}`, async () => {
          const r = unit.getByRole('radiogroup', { name: U.zones[zone] }).getByRole('radio', { name: U[k] });
          await p.press(r);
          await chosen(r);
          await untilStored(async () => (await settings())![`pref_${zone}`], `${zone}`).toBe(v);
        });
    await p.step('family settings', 'comes in a wheelchair', async () => {
      const s = unit.getByRole('switch', { name: U.accessible });
      await p.press(s);
      await chosen(s);
      await untilStored(async () => (await settings())!.accessible, 'accessible').toBe(true);
    });
    const rules = () =>
      sql<{ kind: string; hard: boolean }>(
        `select kind, hard from seating_constraints where invitation_id = $1 order by kind`,
        [id],
      );
    await p.step('family settings', 'a rule: must sit together', async () => {
      await p.press(unit.getByRole('radio', { name: U.apart }));
      await p.press(unit.getByRole('radio', { name: U.together }));
      const add = unit.getByRole('button', { name: U.add, exact: true });
      await expect(add).toBeDisabled();
      await unit.getByTestId('rule-other').selectOption({ label: 'משפחת שקד' });
      await p.press(add);
      await expect(unit.locator('li')).toHaveCount(1);
      await untilStored(rules, 'the rule').toEqual([{ kind: 'together', hard: true }]);
    });
    await p.step('family settings', 'a rule: not together, a wish', async () => {
      await p.press(unit.getByRole('radio', { name: U.apart }));
      await p.press(unit.getByRole('radio', { name: U.hard }));
      await p.press(unit.getByRole('radio', { name: U.soft }));
      await unit.getByTestId('rule-other').selectOption({ label: 'משפחת תמר' });
      await p.press(unit.getByRole('button', { name: U.add, exact: true }));
      await expect(unit.locator('li')).toHaveCount(2);
      await untilStored(rules, 'the rules').toEqual([
        { kind: 'apart', hard: false },
        { kind: 'together', hard: true },
      ]);
    });
    await p.step('family settings', 'remove a rule', async () => {
      await p.press(
        unit.locator('li').filter({ hasText: 'משפחת תמר' }).getByRole('button', { name: U.remove }),
      );
      await expect(unit.locator('li')).toHaveCount(1);
      await untilStored(rules, 'the rule').toEqual([{ kind: 'together', hard: true }]);
    });
    await p.step('family settings', '"done" closes; all of it is there after a reload', async () => {
      await p.press(dialog(page, 'משפחת רימון').getByRole('button', { name: U.done }));
      await expect(unit).toHaveCount(0);
      await saved(page);
      await reload();
      await show('guests');
      const row = family(page, 'משפחת רימון');
      await expect(row).toContainText('שולחן הילדים');
      await expect(row.getByLabel(`${U.near}: ${U.zones.stage}`)).toBeVisible();
      await expect(row.getByLabel(`${U.far}: ${U.zones.exit}`)).toBeVisible();
      await expect(row.getByLabel(U.accessible)).toBeVisible();
    });
    await p.step('rules', 'opens: the rule is listed; remove; close', async () => {
      await p.press(page.getByTestId('rules-button'));
      const d = dialog(page, S.rules.title);
      await expect(d.getByTestId('rules-list').locator('li')).toHaveCount(1);
      await p.press(d.getByRole('button', { name: S.rules.remove }));
      await expect(d).toContainText(S.rules.empty);
      await untilStored(rules, 'no rules').toEqual([]);
      await p.press(d.getByRole('button', { name: 'סגירה' }).first());
      await expect(d).toHaveCount(0);
    });

    if (phone) return;
    // a family dragged by its handle onto a table
    const carry = async (name: string, to: { x: number; y: number }, during?: () => Promise<void>) => {
      const from = middle(await box(family(page, name).getByTestId('unit-drag')));
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 20, from.y + 5, { steps: 3 });
      await page.mouse.move(to.x, to.y, { steps: 12 });
      await during?.();
      await page.mouse.up();
    };
    await p.step(area, 'drag a family by its handle onto a table', async () => {
      await family(page, 'משפחת צאלון').scrollIntoViewIfNeeded();
      await carry('משפחת צאלון', await centre(page, 13), async () => {
        await expect(table(page, 13).locator('circle[stroke-dasharray]')).toHaveCount(1);
        await shot(page, testInfo, 'family-dragged');
      });
      await expect(toast(page, 'משפחת צאלון יושבים בשולחן 13')).toBeVisible();
      await untilStored(async () => (await storedSeats(id))['משפחת צאלון'], 'the seat').toBe(13);
    });
    await p.step(area, 'drag a family onto a full table: refused, says why', async () => {
      await family(page, 'משפחת תמר').scrollIntoViewIfNeeded();
      await carry('משפחת תמר', await centre(page, 3));
      await expect(toast(page, 'שולחן 3 מלא')).toBeVisible();
      await expect(family(page, 'משפחת תמר').getByTestId('unit-seat')).toBeVisible();
    });
    await p.step(
      area,
      'drag a family onto a table with too few seats left: refused, says how many',
      async () => {
        await family(page, 'משפחת שקד').scrollIntoViewIfNeeded();
        await carry('משפחת שקד', await centre(page, 1));
        await expect(toast(page, 'בשולחן 1 נשארו 2 מקומות')).toBeVisible();
      },
    );
    await p.step(area, 'drag a family and let go on the floor: nothing changes', async () => {
      const before = await storedSeats(id);
      await carry('משפחת תמר', await onScreen(page, { x: 15, y: 11.5 }));
      await expect(family(page, 'משפחת תמר').getByTestId('unit-seat')).toBeVisible();
      await saved(page);
      expect(await storedSeats(id)).toEqual(before);
    });
  });

  test('the map’s toolbar', async ({ page }, testInfo) => {
    const { id, p, phone, reload, show } = await start(page, testInfo);
    const area = 'toolbar';
    const bar = page.getByRole('toolbar', { name: T.label });
    const tool = (name: string) => bar.getByRole('button', { name, exact: true });

    await p.step(area, 'undo and redo are closed while there is nothing to undo', async () => {
      await expect(tool(T.undo)).toBeDisabled();
      await expect(tool(T.redo)).toBeDisabled();
    });
    const seats = { round: 10, square: 8, rect: 8, knights: 20 } as const;
    for (const [i, shape] of (['round', 'square', 'rect', 'knights'] as const).entries())
      await p.step(area, `add a table: ${shape}`, async () => {
        await p.press(page.getByTestId('add-table'));
        await p.press(page.getByRole('menuitem', { name: new RegExp(`^${T.shapes[shape]}`) }));
        const n = 15 + i;
        await expect(panel(page).getByRole('heading', { name: `שולחן ${n}` })).toBeVisible();
        await chosen(panel(page).getByRole('radio', { name: T.shapes[shape], exact: true }));
        await expectInHall(page, n);
        await expectReachable(page, n);
        await untilStored(async () => {
          const t = await storedTable(id, n);
          return t && [t.shape, t.capacity];
        }, 'the table').toEqual([shape, seats[shape]]);
        await closePanel(page);
      });
    await shot(page, testInfo, 'four-shapes');
    for (const kind of ['stage', 'dance', 'bar', 'buffet', 'entrance', 'exit'] as const)
      await p.step(area, `mark: ${kind}`, async () => {
        const before = await landmark(page, S.landmarks[kind]).count();
        await p.press(page.getByTestId('add-landmark'));
        await p.press(page.getByRole('menuitem', { name: S.landmarks[kind], exact: true }));
        await expect(markPanel(page)).toContainText(fill(I.landmarkTitle, { label: S.landmarks[kind] }));
        await expect(landmark(page, S.landmarks[kind])).toHaveCount(before + 1);
        await untilStored(
          async () => (await storedLayout(id)).landmarks.filter((m) => m.kind === kind).length,
          'the mark',
        ).toBe(before + 1);
        await closePanel(page);
      });
    await p.step(area, 'undo', async () => {
      await p.press(tool(T.undo));
      await expect(landmark(page, S.landmarks.exit)).toHaveCount(1);
      await untilStored(async () => (await storedLayout(id)).landmarks.length, 'undone').toBe(11);
    });
    await p.step(area, 'redo', async () => {
      await p.press(tool(T.redo));
      await expect(landmark(page, S.landmarks.exit)).toHaveCount(2);
      await untilStored(async () => (await storedLayout(id)).landmarks.length, 'done again').toBe(12);
    });
    await reload();

    if (!phone) {
      const whole = await view(page);
      await p.step(area, 'zoom in', async () => {
        await p.press(tool(T.zoomIn));
        expect((await view(page)).scale / whole.scale).toBeCloseTo(1.25, 2);
      });
      await p.step(area, 'zoom out', async () => {
        await p.press(tool(T.zoomOut));
        expect((await view(page)).scale / whole.scale).toBeCloseTo(1, 2);
      });
      await p.step(area, 'zoom out to the end: the hall is still there, not a stamp', async () => {
        for (let i = 0; i < 20; i++) await p.press(tool(T.zoomOut));
        const [hall, map] = [await box(floor(page)), await box(canvas(page))];
        await shot(page, testInfo, 'zoomed-out-to-the-end');
        expect(hall.width / map.width).toBeGreaterThan(0.3);
        expect(holds(map, middle(hall))).toBe(true);
        return `the hall is ${Math.round(hall.width)} of ${Math.round(map.width)} px`;
      });
      await p.step(area, 'zoom in to the end: something of the hall still shows', async () => {
        for (let i = 0; i < 30; i++) await p.press(tool(T.zoomIn));
        const v = await view(page);
        expect(v.scale).toBeLessThanOrEqual(400);
        expect(crosses(await box(floor(page)), await box(canvas(page)))).toBe(true);
        return `${Math.round(v.scale)} px a meter`;
      });
      await p.step(area, 'zoom out works right away from the closest', async () => {
        const before = (await view(page)).scale;
        await p.press(tool(T.zoomOut));
        expect((await view(page)).scale / before).toBeCloseTo(0.8, 2);
      });
    }
    await p.step(area, 'everything in view', async () => {
      if (phone) await page.keyboard.press('Escape');
      await p.press(tool(T.fit));
      const map = await box(canvas(page));
      for (let n = 1; n <= 14; n++) expect(holds(map, await centre(page, n)), `table ${n}`).toBe(true);
      const hall = await box(floor(page));
      expect(hall.width / map.width > 0.8 || hall.height / map.height > 0.8).toBe(true);
    });
    await p.step(area, 'snap to grid: off, a table goes anywhere; on, to the half meter', async () => {
      await pressed(tool(T.snap), true);
      await p.press(tool(T.snap));
      await pressed(tool(T.snap), false);
      await table(page, 6).focus();
      await page.keyboard.press('ArrowRight');
      expect((await standsAt(table(page, 6))).x).toBeCloseTo(9.6, 2);
      await p.press(tool(T.snap));
      await pressed(tool(T.snap), true);
      await table(page, 6).focus();
      await page.keyboard.press('ArrowLeft');
      expect((await standsAt(table(page, 6))).x).toBeCloseTo(9.1, 2);
      await closePanel(page);
    });

    // full screen
    const editor = page.getByTestId('seating-editor');
    const size = page.viewportSize()!;
    const isFull = async () => {
      const b = await box(editor);
      expect([b.x, b.y, b.width, b.height]).toEqual([0, 0, size.width, size.height]);
    };
    const leave = page.getByRole('button', { name: S.actions.exitFullScreen });
    await p.step('full screen', 'in', async () => {
      await p.press(page.getByTestId(phone ? 'full-screen-phone' : 'full-screen'));
      await isFull();
      await shot(page, testInfo, 'full-screen');
    });
    await p.step('full screen', 'out: the button on top', async () => {
      await p.press(leave.first());
      await expect(leave).toHaveCount(0);
      expect((await box(editor)).width).toBeLessThan(size.width);
    });
    if (!phone)
      await p.step('full screen', 'out: the toolbar’s button', async () => {
        await p.press(page.getByTestId('full-screen'));
        await isFull();
        await p.press(tool(S.actions.exitFullScreen));
        await expect(leave).toHaveCount(0);
      });
    await p.step('full screen', 'out: Esc', async () => {
      await p.press(page.getByTestId(phone ? 'full-screen-phone' : 'full-screen'));
      await isFull();
      await page.keyboard.press('Escape');
      await expect(leave).toHaveCount(0);
    });
    await p.step('full screen', 'its "?"', async () => {
      await p.press(page.getByTestId(phone ? 'full-screen-phone' : 'full-screen'));
      await p.press(tool(T.help));
      await expect(dialog(page, S.help.title)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog(page, S.help.title)).toHaveCount(0);
      // (one Esc, one layer: still full screen)
      await isFull();
    });
    await p.step('full screen', 'the header’s map and guests', async () => {
      if (phone) {
        await show('guests');
        await expect(family(page, 'משפחת אלון')).toBeVisible();
        await expect(canvas(page)).toBeHidden();
        await show('map');
        await expect(canvas(page)).toBeVisible();
      } else {
        await expect(family(page, 'משפחת אלון')).toBeVisible();
        await p.press(editor.getByTestId('auto-seat'));
        await expect(dialog(page, S.auto.title)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog(page, S.auto.title)).toHaveCount(0);
        await isFull();
      }
    });
  });

  test('the hall’s picture: upload, width, a line, replace, remove; the ready halls', async ({
    page,
  }, testInfo) => {
    const { id, p, phone, reload, show } = await start(page, testInfo);
    const area = 'hall picture';
    const P = S.plan;
    const d = dialog(page, P.title);
    const open = async () => {
      if (await d.count()) return;
      await show('map');
      await p.press(page.getByTestId('plan-button'));
      await expect(d).toBeVisible();
    };
    const choose = async (name: string, file: { name: string; mimeType: string; buffer: Buffer }) => {
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        p.press(d.getByRole('button', { name })),
      ]);
      await chooser.setFiles(file);
    };
    const mpp = async () => Number((await storedLayout(id)).meters_per_pixel);
    const image = page.getByTestId('seating-plan-image');

    await p.step(area, 'opens, without a picture yet', async () => {
      await open();
      await expect(d).toContainText(P.noPlanScale);
      await expect(d.locator('[data-template]')).toHaveCount(4);
      await shot(page, testInfo, 'plan-dialog');
    });
    await p.step(area, 'a file that isn’t a picture: refused, says what can be', async () => {
      await open();
      await choose(P.upload, { name: 'list.txt', mimeType: 'text/plain', buffer: Buffer.from('not a hall') });
      await expect(d.getByRole('alert')).toHaveText(P.badType);
    });
    await p.step(area, 'upload a picture', async () => {
      await open();
      await choose(P.upload, { name: 'hall.png', mimeType: 'image/png', buffer: hallPng(900, 600) });
      await expect(toast(page, S.toasts.uploaded)).toBeVisible({ timeout: 20_000 });
      await expect(image).toHaveCount(1);
      await untilStored(async () => !!(await storedLayout(id)).background_path, 'the picture').toBe(true);
      for (let n = 1; n <= 14; n++) await expectInHall(page, n);
      await shot(page, testInfo, 'plan-uploaded');
    });
    await p.step(area, 'the notice "not to scale yet": its button', async () => {
      await p.press(button(page, S.warnings.calibrateNow));
      await expect(d.getByTestId('plan-scale')).toContainText('לא כויל');
    });
    await p.step(area, 'the picture’s width', async () => {
      await open();
      await d.getByTestId('plan-width').fill('36');
      await p.press(d.getByRole('button', { name: P.apply }));
      await expect(toast(page, P.calibratedToast)).toBeVisible();
      await expect(d).toHaveCount(0);
      await untilStored(mpp, 'the scale').toBeCloseTo(0.04, 5);
    });
    await p.step(area, 'draw a line: starts, "cancel" stops', async () => {
      await open();
      await p.press(d.getByTestId('draw-line'));
      await expect(page.getByText(S.canvas.calibrating)).toBeVisible();
      await p.press(button(page, S.canvas.calibrateCancel));
      await expect(page.getByText(S.canvas.calibrating)).toHaveCount(0);
    });
    await p.step(area, 'draw a line, then Esc', async () => {
      await open();
      await p.press(d.getByTestId('draw-line'));
      await expect(page.getByText(S.canvas.calibrating)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByText(S.canvas.calibrating)).toHaveCount(0);
    });
    await p.step(area, 'draw a line, X on "how long is it": another line can be drawn', async () => {
      await open();
      await p.press(d.getByTestId('draw-line'));
      await mapInSight(page);
      const [a, b] = [await onScreen(page, { x: 8, y: 11 }), await onScreen(page, { x: 20, y: 11 })];
      if (phone) await (await fingers(page)).slide([a], [b]);
      else {
        await page.mouse.move(a.x, a.y);
        await page.mouse.down();
        await page.mouse.move(b.x, b.y, { steps: 6 });
        await page.mouse.up();
      }
      const line = dialog(page, P.scaleTitle);
      await p.press(line.getByRole('button', { name: 'סגירה' }));
      await expect(line).toHaveCount(0);
      await expect(page.getByText(S.canvas.calibrating)).toBeVisible();
      await p.press(button(page, S.canvas.calibrateCancel));
    });
    await p.step(area, 'its X closes it', async () => {
      await open();
      await p.press(d.getByRole('button', { name: 'סגירה' }));
      await expect(d).toHaveCount(0);
    });
    await p.step(area, 'draw a line and say how long it is', async () => {
      await open();
      await p.press(d.getByTestId('draw-line'));
      await mapInSight(page);
      const a = await onScreen(page, { x: 6, y: 12 });
      const b = await onScreen(page, { x: 26, y: 12 });
      if (phone) {
        const hand = await fingers(page);
        await hand.slide([a], [b]);
      } else {
        await page.mouse.move(a.x, a.y);
        await page.mouse.down();
        await page.mouse.move(b.x, b.y, { steps: 8 });
        await page.mouse.up();
      }
      const line = dialog(page, P.scaleTitle);
      await line.getByTestId('line-length').fill('15');
      await p.press(line.getByRole('button', { name: P.apply }));
      await expect(line).toHaveCount(0);
      // 20 m on the plan are really 15: three quarters of the scale
      await untilStored(mpp, 'the scale').toBeCloseTo(0.03, 3);
      await expect(page.getByText(S.canvas.calibrating)).toHaveCount(0);
    });
    await p.step(area, 'after a reload: the picture and its scale are there', async () => {
      await saved(page);
      await reload();
      await expect(image).toHaveCount(1);
      await open();
      await expect(d.getByTestId('plan-scale')).toContainText(/כויל: התוכנית ברוחב 2[67]/);
    });
    await p.step(area, 'replace the picture', async () => {
      const was = (await storedLayout(id)).background_path;
      await open();
      await choose(P.replace, { name: 'hall-2.png', mimeType: 'image/png', buffer: hallPng(600, 400) });
      await expect(d).toHaveCount(0, { timeout: 20_000 });
      await untilStored(async () => (await storedLayout(id)).background_path !== was, 'another one').toBe(
        true,
      );
    });
    await p.step(area, 'remove the picture: the tables stay, inside the hall', async () => {
      await open();
      await p.press(d.getByRole('button', { name: P.remove }));
      await expect(image).toHaveCount(0);
      await untilStored(async () => (await storedLayout(id)).background_path, 'no picture').toBeNull();
      await expect(tables(page)).toHaveCount(14);
      for (let n = 1; n <= 14; n++) await expectInHall(page, n);
    });
    for (const key of ['classic', 'wide', 'garden', 'banquet'] as const)
      await p.step('ready halls', `from the dialog: ${key}, then undo`, async () => {
        const before = await count(page);
        await open();
        await p.press(d.locator(`[data-template="${key}"]`));
        await expect(d).toHaveCount(0);
        await expect(toast(page, S.templates.items[key].title)).toBeVisible();
        expect(await count(page)).toBeGreaterThan(before);
        const made = await count(page);
        for (let n = before + 1; n <= made; n++) await expectInHall(page, n);
        await p.press(shown(page.getByRole('toolbar').getByRole('button', { name: T.undo, exact: true })));
        await expect(tables(page)).toHaveCount(before);
        return `${made - before} tables`;
      });
  });

  test('an empty map: the ready halls over it, starting blank, the notices about guests', async ({
    page,
  }, testInfo) => {
    const { id, p, reload, show } = await start(page, testInfo, {
      tables: [],
      marks: false,
      families: FAMILIES.map((f) => ({
        name: f.name,
        seats: f.seats,
        group: f.group,
        status: 'pending' as const,
      })),
    });
    const halls = page.getByTestId('hall-templates');
    const undo = shown(page.getByRole('toolbar').getByRole('button', { name: T.undo, exact: true }));
    await p.step('ready halls', 'shown over an empty map', async () => {
      await expect(halls).toBeVisible();
      await expect(halls.locator('[data-template]')).toHaveCount(4);
      await shot(page, testInfo, 'ready-halls');
    });
    for (const key of ['classic', 'wide', 'garden', 'banquet'] as const)
      await p.step('ready halls', `${key}, then undo`, async () => {
        await p.press(halls.locator(`[data-template="${key}"]`));
        await expect(halls).toHaveCount(0);
        await expect.poll(() => count(page)).toBeGreaterThan(5);
        const made = await count(page);
        for (let n = 1; n <= made; n++) await expectInHall(page, n);
        await untilStored(async () => (await storedTables(id)).length, 'the tables').toBe(made);
        await p.press(undo);
        await expect(tables(page)).toHaveCount(0);
        await expect(halls).toBeVisible();
        return `${made} tables`;
      });
    await p.step('ready halls', 'upload a picture of the hall', async () => {
      await p.press(halls.getByRole('button', { name: S.templates.upload.button }));
      await expect(dialog(page, S.plan.title)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog(page, S.plan.title)).toHaveCount(0);
    });
    await p.step('ready halls', 'the video guide', async () => {
      await p.press(halls.getByRole('button', { name: S.learn.button }));
      await expect(dialog(page, S.learn.title)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog(page, S.learn.title)).toHaveCount(0);
    });
    await p.step('ready halls', 'start from an empty hall', async () => {
      await p.press(page.getByTestId('hall-blank'));
      await expect(halls).toHaveCount(0);
      await p.press(page.getByTestId('add-table'));
      await p.press(page.getByRole('menuitem', { name: new RegExp(`^${T.shapes.round}`) }));
      await expect(tables(page)).toHaveCount(1);
      await mapInSight(page);
      await expectReachable(page, 1);
    });
    await p.step('guests notice', 'nobody answered yet: "seat by the list"', async () => {
      await saved(page);
      await reload();
      await expect(page.getByTestId('seating-guests-notice')).toContainText('עוד אף אחד לא אישר הגעה');
      await p.press(page.getByTestId('seating-seat-by-list'));
      await expect(page.locator('[data-unit-name]')).toHaveCount(29);
      await expect(page.getByTestId('seating-guests-notice')).toHaveCount(0);
    });
    await p.step('guests notice', '"to the guest list"', async () => {
      await reload();
      await show('map');
      await p.press(page.getByTestId('seating-guests-notice').getByRole('link', { name: S.notice.toList }));
      await page.waitForURL(/\/guests$/);
      await reload();
    });
    await p.step('guests notice', 'nobody on the list: "to the guest list"', async () => {
      await sql(`delete from invitation_guests where invitation_id = $1`, [id]);
      await reload();
      await expect(page.getByTestId('seating-guests-notice')).toContainText(S.notice.empty);
      await p.press(page.getByTestId('seating-guests-notice').getByRole('link', { name: S.notice.toList }));
      await page.waitForURL(/\/guests$/);
    });
  });

  test('a table’s panel', async ({ page }, testInfo) => {
    const { id, p, phone, pick, reload } = await start(page, testInfo);
    const area = 'table panel';
    const at = (n: number) => () => storedTable(id, n);
    const field = (label: string) => panel(page).getByLabel(label, { exact: true });

    await p.step(area, 'a press on a table opens it, beside the table', async () => {
      const before = await view(page);
      await pick(6);
      await expectReachable(page, 6);
      if (!phone) expect(await view(page)).toEqual(before);
      await shot(page, testInfo, 'table-panel');
    });
    await p.step(area, 'number: a free one', async () => {
      await pick(6);
      await panel(page).getByTestId('table-number').fill('66');
      await page.keyboard.press('Enter');
      await expect(panel(page).getByRole('heading', { name: 'שולחן 66' })).toBeVisible();
      await untilStored(async () => !!(await storedTable(id, 66)), 'table 66').toBe(true);
    });
    await p.step(area, 'number: a taken one is refused, says so', async () => {
      await pick(66);
      await panel(page).getByTestId('table-number').fill('5');
      await page.keyboard.press('Enter');
      await expect(panel(page).getByRole('alert')).toHaveText(fill(I.numberTaken, { number: 5 }));
      await panel(page).getByTestId('table-number').fill('6');
      await page.keyboard.press('Enter');
      await expect(panel(page).getByRole('heading', { name: 'שולחן 6' })).toBeVisible();
      await expect(panel(page).getByRole('alert')).toHaveCount(0);
    });
    await p.step(area, 'name', async () => {
      await pick(6);
      await panel(page).getByTestId('table-label').fill('שולחן הדודים');
      await page.keyboard.press('Enter');
      await untilStored(async () => (await at(6)())?.label, 'the name').toBe('שולחן הדודים');
    });
    for (const shape of ['square', 'rect', 'knights', 'round'] as const)
      await p.step(area, `shape: ${shape}`, async () => {
        await pick(6);
        const r = panel(page).getByRole('radio', { name: T.shapes[shape], exact: true });
        await p.press(r);
        await chosen(r);
        await untilStored(async () => (await at(6)())?.shape, 'the shape').toBe(shape);
        await expectReachable(page, 6);
      });
    await p.step(area, 'size: a square’s side', async () => {
      await pick(6);
      await p.press(panel(page).getByRole('radio', { name: T.shapes.square, exact: true }));
      await field(I.side).fill('2.4');
      await page.keyboard.press('Enter');
      await untilStored(async () => {
        const t = await at(6)();
        return [t?.w, t?.h];
      }, 'the side').toEqual([2.4, 2.4]);
    });
    await p.step(area, 'size: width and depth', async () => {
      await pick(6);
      await p.press(panel(page).getByRole('radio', { name: T.shapes.rect, exact: true }));
      await field(I.width).fill('3.2');
      await page.keyboard.press('Enter');
      await field(I.depth).fill('1.1');
      await page.keyboard.press('Enter');
      await untilStored(async () => {
        const t = await at(6)();
        return [t?.w, t?.h];
      }, 'the size').toEqual([3.2, 1.1]);
      await p.press(panel(page).getByRole('radio', { name: T.shapes.round, exact: true }));
    });
    await p.step(area, 'more seats', async () => {
      await pick(6);
      await p.press(panelButton(page, I.more));
      await expect(panel(page).getByTestId('table-capacity')).toHaveText('13');
      await untilStored(async () => (await at(6)())?.capacity, 'the seats').toBe(13);
    });
    await p.step(area, 'fewer seats, never below who sits there', async () => {
      await pick(6);
      const less = panelButton(page, I.fewer);
      // 5 people sit at table 6
      for (let i = 0; i < 8; i++) await p.press(less);
      await expect(panel(page).getByTestId('table-capacity')).toHaveText('5');
      await expect(less).toBeDisabled();
      await untilStored(async () => (await at(6)())?.capacity, 'the seats').toBe(5);
    });
    await p.step(area, 'rotate one way', async () => {
      await pick(6);
      await p.press(panelButton(page, I.rotateForward));
      await expect(panel(page)).toContainText('15°');
      await untilStored(async () => (await at(6)())?.rotation, 'the angle').toBe(15);
    });
    await p.step(area, 'rotate the other way', async () => {
      await pick(6);
      await p.press(panelButton(page, I.rotateBack));
      await p.press(panelButton(page, I.rotateBack));
      await untilStored(async () => (await at(6)())?.rotation, 'the angle').toBe(345);
    });
    for (const [i, z] of (['stage', 'dance', 'exit', 'accessible'] as const).entries())
      await p.step(area, `what is near it: ${z}, on and off and on`, async () => {
        await pick(6);
        const b = panelButton(page, I.zones[z]);
        await p.press(b);
        await pressed(b, true);
        await p.press(b);
        await pressed(b, false);
        await p.press(b);
        await untilStored(async () => (await at(6)())?.zones.length, 'the zones').toBe(i + 1);
      });
    await p.step(area, 'lock', async () => {
      await pick(6);
      await p.press(panel(page).getByTestId('lock-table'));
      await expect(panel(page).getByTestId('lock-table')).toHaveText(I.unlock);
      await untilStored(async () => (await at(6)())?.locked, 'locked').toBe(true);
    });
    await p.step(area, 'unlock', async () => {
      await pick(6);
      await p.press(panel(page).getByTestId('lock-table'));
      await expect(panel(page).getByTestId('lock-table')).toHaveText(I.lock);
      await untilStored(async () => (await at(6)())?.locked, 'unlocked').toBe(false);
    });
    await p.step(area, 'all of it is there after a reload', async () => {
      await saved(page);
      await reload();
      await pick(6);
      await expect(panel(page).getByTestId('table-label')).toHaveValue('שולחן הדודים');
      await expect(panel(page).getByTestId('table-capacity')).toHaveText('5');
      await expect(panel(page)).toContainText('345°');
      await pressed(panelButton(page, I.zones.accessible), true);
    });
    await p.step(area, 'duplicate', async () => {
      await pick(8);
      await p.press(panelButton(page, I.duplicate));
      await expect(panel(page).getByRole('heading', { name: 'שולחן 15' })).toBeVisible();
      await expectInHall(page, 15);
      await expectReachable(page, 15);
      await untilStored(async () => (await at(15)())?.capacity, 'the copy').toBe(12);
    });
    await p.step(area, 'delete, and "undo" on its notice', async () => {
      await pick(8);
      await p.press(panelButton(page, I.remove));
      await expect(table(page, 8)).toHaveCount(0);
      const said = toast(page, 'שולחן 8 נמחק');
      await expect(said).toBeVisible();
      await untilStored(async () => !!(await at(8)()), 'deleted').toBe(false);
      await p.press(said.getByRole('button', { name: S.toasts.undo }));
      await expect(table(page, 8)).toHaveCount(1);
      await untilStored(async () => (await storedSeats(id))['משפחת סביון'], 'back with its family').toBe(8);
    });
    await p.step(area, 'seat guests: search, seat one, done', async () => {
      await pick(9);
      await p.press(panel(page).getByTestId('add-guests'));
      const d = dialog(page, fill(S.picker.addTitle, { number: 9 }));
      await d.getByRole('searchbox').fill('רימון');
      await expect(d.getByTestId('add-picker').locator('li')).toHaveCount(1);
      await p.press(d.getByRole('button', { name: `${S.guests.seat}: משפחת רימון` }));
      await expect(d).toContainText(S.guests.emptyFilter);
      await d.getByRole('searchbox').fill('');
      await shot(page, testInfo, 'add-guests');
      await p.press(d.getByRole('button', { name: S.unit.done }));
      await expect(d).toHaveCount(0);
      await expect(panel(page)).toContainText('משפחת רימון');
      await untilStored(async () => (await storedSeats(id))['משפחת רימון'], 'the seat').toBe(9);
    });
    await p.step(area, 'take a family off the table', async () => {
      await pick(9);
      await p.press(panelButton(page, `${I.unseat}: משפחת רימון`));
      await expect(panel(page)).not.toContainText('משפחת רימון');
      await untilStored(async () => (await storedSeats(id))['משפחת רימון'], 'no seat').toBeUndefined();
    });
    await p.step(area, 'X closes it', async () => {
      await pick(9);
      await p.press(panelButton(page, I.close));
      await expect(panel(page)).toHaveCount(0);
      await expect(table(page, 9)).toHaveAttribute('aria-pressed', 'false');
    });

    // a mark's panel
    const mark = 'a mark’s panel';
    const pickMark = async (kind: string, name: string) => {
      await closePanel(page);
      await mapInSight(page);
      const c = await centreOf(landmark(page, name));
      if (phone) await page.touchscreen.tap(c.x, c.y);
      else await page.mouse.click(c.x, c.y);
      await expect(markPanel(page)).toContainText(fill(I.landmarkTitle, { label: name }));
      return async () => (await storedLayout(id)).landmarks.find((m) => m.kind === kind);
    };
    await p.step(mark, 'a press on it opens it; its words', async () => {
      const stored = await pickMark('dance', S.landmarks.dance);
      await markPanel(page).getByTestId('landmark-label').fill('הרחבה הגדולה');
      await page.keyboard.press('Enter');
      await untilStored(async () => (await stored())?.label, 'the words').toBe('הרחבה הגדולה');
      await expect(landmark(page, 'הרחבה הגדולה')).toHaveCount(1);
      await shot(page, testInfo, 'mark-panel');
    });
    await p.step(mark, 'width and depth', async () => {
      const stored = await pickMark('dance', 'הרחבה הגדולה');
      await markPanel(page).getByLabel(I.width, { exact: true }).fill('5');
      await page.keyboard.press('Enter');
      await markPanel(page).getByLabel(I.depth, { exact: true }).fill('4');
      await page.keyboard.press('Enter');
      await untilStored(async () => {
        const m = await stored();
        return [m?.w, m?.h];
      }, 'the size').toEqual([5, 4]);
    });
    await p.step(mark, 'rotate both ways', async () => {
      const stored = await pickMark('dance', 'הרחבה הגדולה');
      const b = (name: string) => markPanel(page).getByRole('button', { name, exact: true });
      await p.press(b(I.rotateForward));
      await p.press(b(I.rotateForward));
      await untilStored(async () => (await stored())?.rotation, 'the angle').toBe(30);
      await p.press(b(I.rotateBack));
      await untilStored(async () => (await stored())?.rotation, 'the angle').toBe(15);
    });
    await p.step(mark, 'delete, and "undo" on its notice', async () => {
      const stored = await pickMark('dance', 'הרחבה הגדולה');
      await p.press(markPanel(page).getByRole('button', { name: I.removeLandmark }));
      await expect(landmark(page, 'הרחבה הגדולה')).toHaveCount(0);
      await p.press(toast(page, 'הרחבה הגדולה').getByRole('button', { name: S.toasts.undo }));
      await expect(landmark(page, 'הרחבה הגדולה')).toHaveCount(1);
      await untilStored(async () => (await stored())?.label, 'back').toBe('הרחבה הגדולה');
    });
    await p.step(mark, 'X closes it', async () => {
      await pickMark('dance', 'הרחבה הגדולה');
      await p.press(markPanel(page).getByRole('button', { name: I.close }));
      await expect(markPanel(page)).toHaveCount(0);
    });
  });

  test('the automatic seating: its choices, the result beside the map', async ({ page }, testInfo) => {
    const { id, p, phone, pick, reload, show } = await start(page, testInfo);
    const A = S.auto;
    const area = 'auto seating';
    const d = dialog(page, A.title);
    const open = async () => {
      if (await d.count()) return;
      await p.press(page.getByTestId('auto-seat').first());
      await expect(d).toBeVisible();
    };
    const settings = async () => (await storedLayout(id)).settings;
    const result = page.getByTestId('auto-result');
    const runIs = (n: number) => expect(result).toHaveAttribute('data-run', String(n), { timeout: 20_000 });
    const hosts = Object.fromEntries(FAMILIES.flatMap((f) => (f.at ? [[f.name, f.at]] : [])));

    for (const mode of ['mix', 'ignore', 'group'] as const)
      await p.step(area, `categories: ${mode}`, async () => {
        await open();
        const r = d.getByRole('radio', { name: A.modes[mode], exact: true });
        await p.press(r);
        await chosen(r);
        await untilStored(async () => (await settings()).categories, 'the choice').toBe(mode);
      });
    await p.step(area, 'how full at least', async () => {
      await open();
      await d.getByRole('slider').focus();
      await page.keyboard.press('Home');
      await expect(d).toContainText('0%');
      for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp');
      await expect(d).toContainText('50%');
      await untilStored(async () => (await settings()).minFill, 'the share').toBe(0.5);
    });
    await p.step(area, 'also who didn’t answer, on and off', async () => {
      await open();
      const s = d.getByRole('switch', { name: A.includePending });
      await p.press(s);
      await chosen(s);
      await untilStored(async () => (await settings()).includePending, 'on').toBe(true);
      await p.press(s);
      await untilStored(async () => (await settings()).includePending, 'off').toBe(false);
    });
    const words = d.getByTestId('seating-words');
    await p.step(area, 'in words: read, untick one, discard', async () => {
      await open();
      await words.getByRole('textbox').fill('רימון תמר ביחד, דקל ליד הבמה');
      await p.press(words.getByTestId('words-read'));
      const answer = words.getByTestId('words-answer');
      await expect(answer.locator('li')).toHaveCount(2);
      await p.press(answer.getByRole('checkbox').first());
      await expect(answer.getByTestId('words-add')).toHaveText('להוסיף');
      await p.press(answer.getByRole('button', { name: A.words.discard }));
      await expect(answer).toHaveCount(0);
    });
    await p.step(area, 'in words: read and add', async () => {
      await open();
      await words.getByRole('textbox').fill('רימון תמר ביחד, דקל ליד הבמה');
      await p.press(words.getByTestId('words-read'));
      await p.press(words.getByTestId('words-add'));
      await expect(words.getByRole('status')).toContainText('נוספו 2 כללים');
      await untilStored(
        () => sql(`select kind, hard from seating_constraints where invitation_id = $1`, [id]),
        'the rule',
      ).toEqual([{ kind: 'together', hard: true }]);
      await shot(page, testInfo, 'auto-dialog');
    });
    await p.step(area, 'seat: only those without a table, nobody is moved', async () => {
      await open();
      await chosen(d.getByTestId('auto-keep').getByRole('switch'));
      await p.press(d.getByTestId('run-auto'));
      await runIs(1);
      await expect(page.getByTestId('seating-summary')).toContainText(S.summary.allSeated);
      await untilStored(async () => Object.keys(await storedSeats(id)).length, 'everyone').toBe(25);
      expect(await storedSeats(id)).toMatchObject(hosts);
      await shot(page, testInfo, 'auto-result');
    });
    await p.step('auto result', 'the score’s ⓘ', async () => {
      await p.press(result.getByRole('button', { name: new RegExp(A.scoreName) }));
      await expect(page.getByText(A.scoreHint)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(result).toBeVisible();
    });
    await p.step('auto result', 'what didn’t work out: folds and opens', async () => {
      const t = result.getByRole('button', { name: new RegExp(A.issuesTitle) });
      if (!(await t.count())) return 'everything worked out: nothing to fold';
      const open = await result.getByTestId('auto-issues').count();
      await p.press(t);
      await expect(result.getByTestId('auto-issues')).toHaveCount(open ? 0 : 1);
      await p.press(t);
      await expect(result.getByTestId('auto-issues')).toHaveCount(open);
    });
    await p.step('auto result', 'rearrange: another arrangement, the host’s own stay', async () => {
      await p.press(result.getByTestId('rerun'));
      await runIs(2);
      await untilStored(async () => Object.keys(await storedSeats(id)).length, 'everyone').toBe(25);
      expect(await storedSeats(id)).toMatchObject(hosts);
    });
    await p.step('auto result', 'undo the arrangement', async () => {
      await p.press(result.getByRole('button', { name: A.undo }));
      await untilStored(
        async () => Object.keys(await storedSeats(id)).length,
        'the previous one',
      ).toBeLessThan(26);
      // (one step back: the first arrangement; the next undo takes that one)
      await p.press(shown(page.getByRole('toolbar').getByRole('button', { name: T.undo, exact: true })));
      await untilStored(async () => storedSeats(id), 'as before').toEqual(hosts);
    });
    await p.step(area, 'seat, letting those who sit move', async () => {
      await open();
      await p.press(d.getByTestId('auto-keep').getByRole('switch'));
      await expect(d.getByTestId('auto-keep')).toContainText('16');
      await p.press(d.getByTestId('run-auto'));
      await expect(result).toBeVisible({ timeout: 20_000 });
      await untilStored(async () => Object.keys(await storedSeats(id)).length, 'everyone').toBe(25);
    });
    await p.step('auto result', 'X closes it, the seating stays', async () => {
      await p.press(result.getByRole('button', { name: A.close }));
      await expect(result).toHaveCount(0);
      await expect(page.getByTestId('seating-summary')).toContainText(S.summary.allSeated);
    });
    await p.step(area, 'everyone sits already: says so', async () => {
      await open();
      await p.press(d.getByTestId('run-auto'));
      await expect(d.getByRole('alert')).toHaveText(A.allKept);
      await p.press(d.getByRole('button', { name: A.close }).last());
      await expect(d).toHaveCount(0);
    });
    await p.step(area, 'a locked table is kept, and said', async () => {
      if (phone) await show('map');
      await pick(6);
      await p.press(panel(page).getByTestId('lock-table'));
      await closePanel(page);
      await open();
      await expect(d).toContainText(A.lockedTables.one);
      await page.keyboard.press('Escape');
    });
    await p.step(area, '"stop" while it is working: nothing changes', async () => {
      // (it takes a moment here; a real one is over before a finger gets to the button)
      await page.addInitScript(() => {
        const Real = window.Worker;
        window.Worker = class extends Real {
          override postMessage(message: unknown) {
            setTimeout(() => super.postMessage(message), 6000);
          }
        } as typeof Worker;
      });
      await reload();
      const before = await storedSeats(id);
      await open();
      await p.press(d.getByTestId('auto-keep').getByRole('switch'));
      await p.press(d.getByTestId('run-auto'));
      await expect(d.getByRole('status').filter({ hasText: A.running })).toBeVisible();
      await p.press(d.getByRole('button', { name: A.cancel, exact: true }));
      await expect(d.getByTestId('run-auto')).toBeVisible();
      await p.press(d.getByRole('button', { name: A.close }).last());
      await expect(d).toHaveCount(0);
      expect(await storedSeats(id)).toEqual(before);
    });
  });

  test('write what to change', async ({ page }, testInfo) => {
    const { id, p, show } = await start(page, testInfo);
    const A = S.arrange;
    const area = 'write what to change';
    const d = dialog(page, A.title);
    const open = async () => {
      if (await d.count()) return;
      await p.press(page.getByTestId('arrange-open').first());
      await expect(d).toBeVisible();
    };
    const ask = async (text: string) => {
      await open();
      if (await d.getByTestId('arrange-back').count()) await p.press(d.getByTestId('arrange-back'));
      await d.getByTestId('arrange-text').fill(text);
      await p.press(d.getByTestId('arrange-ask'));
      await expect(d.getByTestId('arrange-preview')).toBeVisible({ timeout: 20_000 });
    };
    for (const [i, example] of A.examples.entries())
      await p.step(area, `an idea: ${example}`, async () => {
        await open();
        await d.getByTestId('arrange-text').fill('');
        await p.press(d.getByRole('button', { name: example, exact: true }));
        await expect(d.getByTestId('arrange-text')).toHaveValue(example);
        await expect(d.getByTestId('arrange-ask')).toBeEnabled();
        if (i === 0) await shot(page, testInfo, 'arrange-dialog');
      });
    const place = async (n: number) => {
      const t = (await storedTable(id, n))!;
      return { x: t.x, y: t.y };
    };
    await p.step(area, 'move table 10 next to table 11: what will change, nothing yet', async () => {
      const before = await place(10);
      await ask('להזיז את שולחן 10 ליד שולחן 11');
      await expect(d.getByTestId('arrange-preview')).toContainText('שולחן 10 עובר ליד שולחן 11');
      await shot(page, testInfo, 'arrange-preview');
      expect(await place(10)).toEqual(before);
    });
    await p.step(area, 'approve: the table really moves, and is in sight', async () => {
      const before = await place(10);
      await p.press(d.getByTestId('arrange-apply'));
      await expect(d).toHaveCount(0);
      await expect(toast(page, A.done.one)).toBeVisible();
      await untilStored(async () => far(await place(10), before) > 0.4, 'moved').toBe(true);
      expect(far(await place(10), await place(11))).toBeLessThan(5);
      await show('map');
      await expectReachable(page, 10);
      await shot(page, testInfo, 'arrange-done');
    });
    await p.step(area, '"undo" on its notice', async () => {
      await p.press(toast(page, A.done.one).getByRole('button', { name: S.toasts.undo }));
      await untilStored(() => place(10), 'back').toEqual({ x: 10, y: 14 });
    });
    await p.step(area, 'something that is so already: says it, offers nothing to approve', async () => {
      await ask('שולחן 9 של 11');
      await expect(d.getByTestId('arrange-preview')).toContainText(A.wontTitle);
      await expect(d.getByTestId('arrange-preview')).toContainText('שולחן 9 כבר כזה');
      await expect(d.getByTestId('arrange-apply')).toHaveCount(0);
    });
    await p.step(area, '"write it again" keeps the words', async () => {
      await p.press(d.getByTestId('arrange-back'));
      await expect(d.getByTestId('arrange-text')).toHaveValue('שולחן 9 של 11');
    });
    await p.step(area, 'what can’t be done is refused with why', async () => {
      await ask('להושיב את שקד בשולחן 3, לפנות את שולחן 77, לצבוע את הקירות');
      const preview = d.getByTestId('arrange-preview');
      await expect(preview).toContainText('לא נכנסים לשולחן 3');
      await expect(preview).toContainText('אין שולחן 77');
      await expect(preview).toContainText('לצבוע את הקירות');
      await expect(d.getByTestId('arrange-apply')).toHaveCount(0);
      await shot(page, testInfo, 'arrange-refused');
    });
    await p.step(area, 'several at once: seat, clear, name', async () => {
      await ask('להושיב את שקד בשולחן 12, לפנות את שולחן 9, לקרוא לשולחן 13 "החברים"');
      await p.press(d.getByTestId('arrange-apply'));
      await expect(toast(page, '3 שינויים בוצעו')).toBeVisible();
      await untilStored(async () => {
        const s = await storedSeats(id);
        return [s['משפחת שקד'], s['משפחת ערבה'], (await storedTable(id, 13))?.label];
      }, 'all three').toEqual([12, undefined, 'החברים']);
    });
    await p.step(area, 'undo from the toolbar takes all three back', async () => {
      await show('map');
      await p.press(shown(page.getByRole('toolbar').getByRole('button', { name: T.undo, exact: true })));
      await untilStored(async () => {
        const s = await storedSeats(id);
        return [s['משפחת שקד'], s['משפחת ערבה'], (await storedTable(id, 13))?.label];
      }, 'as before').toEqual([undefined, 9, null]);
    });
    await p.step(area, '"seat everyone" leads to the automatic seating', async () => {
      await ask('להושיב את כולם');
      await p.press(d.getByRole('button', { name: A.autoGo }));
      await expect(dialog(page, S.auto.title)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog(page, S.auto.title)).toHaveCount(0);
    });
    await p.step(area, 'cancel while it is being read: the form is back with the words', async () => {
      await page.route('**/seating/arrange', async (r) => {
        await new Promise((ok) => setTimeout(ok, 4000));
        await r.continue().catch(() => undefined);
      });
      await open();
      if (await d.getByTestId('arrange-back').count()) await p.press(d.getByTestId('arrange-back'));
      await d.getByTestId('arrange-text').fill('להזיז את שולחן 5 ליד שולחן 6');
      await p.press(d.getByTestId('arrange-ask'));
      await expect(d.getByTestId('arrange-waiting')).toContainText(A.asking);
      await p.press(d.getByTestId('arrange-cancel'));
      await expect(d.getByTestId('arrange-text')).toBeEnabled();
      await expect(d.getByTestId('arrange-text')).toHaveValue('להזיז את שולחן 5 ליד שולחן 6');
      await page.unroute('**/seating/arrange');
    });
    await p.step(area, 'the service is down: says so, the words stay', async () => {
      await page.route('**/seating/arrange', (r) =>
        r.fulfill({ status: 502, json: { ok: false, code: 'ai_failed' } }),
      );
      await open();
      await d.getByTestId('arrange-text').fill('להזיז את שולחן 5 ליד שולחן 6');
      await p.press(d.getByTestId('arrange-ask'));
      await expect(d.getByRole('alert')).toHaveText(A.errors.failed);
      await expect(d.getByTestId('arrange-text')).toHaveValue('להזיז את שולחן 5 ליד שולחן 6');
      await page.unroute('**/seating/arrange');
    });
    await p.step(area, 'Esc closes it', async () => {
      await open();
      await page.keyboard.press('Escape');
      await expect(d).toHaveCount(0);
    });
  });

  test('the keyboard and the mouse on the map', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'a keyboard and a mouse');
    const { id, p } = await start(page, testInfo);
    const area = 'keyboard';
    const key = (k: string) => page.keyboard.press(k);
    const at = (n: number) => standsAt(table(page, n));
    const focus = async (n: number) => {
      await table(page, n).focus();
      await expect(table(page, n)).toBeFocused();
    };
    await p.step(area, 'Tab goes from table to table and picks each', async () => {
      await focus(1);
      await key('Tab');
      await expect(table(page, 2)).toBeFocused();
      await expect(panel(page).getByRole('heading', { name: 'שולחן 2' })).toBeVisible();
      await key('Shift+Tab');
      await expect(table(page, 1)).toBeFocused();
      await expect(panel(page).getByRole('heading', { name: 'שולחן 1' })).toBeVisible();
      await key('Escape');
    });
    for (const [k, dx, dy] of [
      ['ArrowRight', 0.5, 0],
      ['ArrowLeft', -0.5, 0],
      ['ArrowDown', 0, 0.5],
      ['ArrowUp', 0, -0.5],
      ['Shift+ArrowDown', 0, 2.5],
      ['Shift+ArrowUp', 0, -2.5],
      ['Shift+ArrowRight', 2.5, 0],
      ['Shift+ArrowLeft', -2.5, 0],
    ] as const)
      await p.step(area, k, async () => {
        await focus(6);
        const before = await at(6);
        await key(k);
        const now = await at(6);
        expect(now.x - before.x).toBeCloseTo(dx, 2);
        expect(now.y - before.y).toBeCloseTo(dy, 2);
      });
    await p.step(area, 'R and Shift+R turn it', async () => {
      await focus(6);
      await key('r');
      await expect(panel(page).or(table(page, 6)).first()).toBeVisible();
      await untilStored(async () => (await storedTable(id, 6))?.rotation, 'the angle').toBe(15);
      await focus(6);
      await key('Shift+R');
      await key('Shift+R');
      await untilStored(async () => (await storedTable(id, 6))?.rotation, 'the angle').toBe(345);
    });
    await p.step(area, 'Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z', async () => {
      await focus(12);
      const before = await at(12);
      await key('Shift+ArrowLeft');
      const moved = await at(12);
      expect(moved.x).toBeLessThan(before.x);
      await key('Control+z');
      expect(await at(12)).toEqual(before);
      await key('Control+y');
      expect(await at(12)).toEqual(moved);
      await key('Control+z');
      expect(await at(12)).toEqual(before);
      await key('Control+Shift+z');
      expect(await at(12)).toEqual(moved);
      await key('Control+z');
    });
    await p.step(area, 'Enter: who sits there', async () => {
      await focus(9);
      await key('Enter');
      const d = dialog(page, fill(S.picker.addTitle, { number: 9 }));
      await expect(d).toBeVisible();
      await key('Escape');
      await expect(d).toHaveCount(0);
    });
    await p.step(area, 'Delete removes it, Ctrl+Z brings it back with its family', async () => {
      await focus(9);
      await key('Delete');
      await expect(table(page, 9)).toHaveCount(0);
      await expect(toast(page, 'שולחן 9 נמחק')).toBeVisible();
      await key('Control+z');
      await expect(table(page, 9)).toHaveCount(1);
      await untilStored(async () => (await storedSeats(id))['משפחת ערבה'], 'its family').toBe(9);
    });
    await p.step(area, 'Esc steps back one layer at a time: help, panel, full screen', async () => {
      await page.getByTestId('full-screen').click();
      const c = await centre(page, 6);
      await page.mouse.click(c.x, c.y);
      await expect(panel(page)).toBeVisible();
      await page.getByRole('toolbar').getByRole('button', { name: T.help }).click();
      await expect(dialog(page, S.help.title)).toBeVisible();
      await key('Escape');
      await expect(dialog(page, S.help.title)).toHaveCount(0);
      await expect(panel(page)).toBeVisible();
      await key('Escape');
      await expect(panel(page)).toHaveCount(0);
      const leave = page.getByRole('button', { name: S.actions.exitFullScreen });
      await expect(leave.first()).toBeVisible();
      await key('Escape');
      await expect(leave).toHaveCount(0);
    });
    await p.step(area, 'the arrows at the wall: it stops there', async () => {
      await focus(8);
      for (let i = 0; i < 6; i++) await key('Shift+ArrowRight');
      for (let i = 0; i < 9; i++) await key('Shift+ArrowUp');
      await expectInHall(page, 8);
      const c = await centre(page, 8);
      expect(holds(await box(canvas(page)), c)).toBe(true);
      await key('Escape');
    });

    const mouse = 'mouse';
    const click = async (n: number, shift = false) => {
      const c = await centre(page, n);
      if (shift) await page.keyboard.down('Shift');
      await page.mouse.click(c.x, c.y);
      if (shift) await page.keyboard.up('Shift');
    };
    await p.step(mouse, 'a double click on a table: who sits there', async () => {
      const c = await centre(page, 1);
      await page.mouse.dblclick(c.x, c.y);
      const d = dialog(page, fill(S.picker.addTitle, { number: 1 }));
      await expect(d).toBeVisible();
      await key('Escape');
      await expect(d).toHaveCount(0);
      await closePanel(page);
    });
    await p.step(mouse, 'Shift picks several, and lets one go', async () => {
      await click(5);
      await closePanel(page);
      await click(5);
      await click(9, true);
      await pressed(table(page, 5), true);
      await pressed(table(page, 9), true);
      await click(9, true);
      await pressed(table(page, 9), false);
      await click(9, true);
      await pressed(table(page, 9), true);
    });
    await p.step(mouse, 'dragging one of them moves them together', async () => {
      const [a, b] = [await at(5), await at(9)];
      const c = await centre(page, 5);
      const { scale } = await view(page);
      await drag(page, 5, { x: c.x + 2 * scale, y: c.y - scale });
      const [a2, b2] = [await at(5), await at(9)];
      expect(a2.x - a.x).toBeCloseTo(2, 0);
      expect(b2.x - b.x).toBeCloseTo(a2.x - a.x, 2);
      expect(b2.y - b.y).toBeCloseTo(a2.y - a.y, 2);
      await untilStored(async () => (await storedTable(id, 9))?.x, 'saved').toBeCloseTo(b2.x, 2);
      await key('Control+z');
    });
    await p.step(mouse, 'a press on the floor lets go of everything', async () => {
      const f = await onScreen(page, { x: 13, y: 17.5 });
      await page.mouse.click(f.x, f.y);
      await pressed(table(page, 5), false);
      await expect(panel(page)).toHaveCount(0);
    });
    await p.step(mouse, 'dragging the floor moves the map', async () => {
      const f = await onScreen(page, { x: 13, y: 17.5 });
      const before = await view(page);
      await page.mouse.move(f.x, f.y);
      await page.mouse.down();
      await page.mouse.move(f.x + 60, f.y - 40, { steps: 6 });
      await page.mouse.up();
      const now = await view(page);
      expect(now.tx - before.tx).toBeCloseTo(60, 0);
      expect(now.ty - before.ty).toBeCloseTo(-40, 0);
      expect(now.scale).toBe(before.scale);
    });
    await p.step(mouse, 'the wheel zooms around the pointer', async () => {
      const c = await centre(page, 13);
      await page.mouse.move(c.x, c.y);
      const before = await view(page);
      await page.mouse.wheel(0, -300);
      await expect.poll(async () => (await view(page)).scale).toBeGreaterThan(before.scale);
      expect(far(await centre(page, 13), c)).toBeLessThan(2);
      await page.mouse.wheel(0, 300);
      await expect.poll(async () => (await view(page)).scale).toBeCloseTo(before.scale, 1);
    });
    await p.step(mouse, 'a trackpad’s pinch (ctrl + wheel) zooms the map, not the page', async () => {
      const c = await centre(page, 13);
      await page.mouse.move(c.x, c.y);
      const before = (await view(page)).scale;
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, -15);
      await page.keyboard.up('Control');
      await expect.poll(async () => (await view(page)).scale).toBeGreaterThan(before);
      expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1);
    });
    await p.step(mouse, 'dragging a mark moves it', async () => {
      const bar = landmark(page, S.landmarks.dance);
      const c = await centreOf(bar);
      const before = await standsAt(bar);
      const { scale } = await view(page);
      await page.mouse.move(c.x, c.y);
      await page.mouse.down();
      await page.mouse.move(c.x, c.y + scale, { steps: 6 });
      await page.mouse.up();
      expect((await standsAt(bar)).y - before.y).toBeCloseTo(1, 0);
      await untilStored(
        async () => (await storedLayout(id)).landmarks.find((m) => m.kind === 'dance')!.y > before.y,
        'saved',
      ).toBe(true);
    });
  });

  test('a finger on the map: a phone', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'a phone');
    const { id, p, show, pick } = await start(page, testInfo);
    const hand = await fingers(page);
    const area = 'phone';
    const at = (n: number) => standsAt(table(page, n));
    const letGo = () => closePanel(page);
    await p.step(area, 'map | guests', async () => {
      await show('guests');
      await expect(family(page, 'משפחת אלון')).toBeVisible();
      await expect(canvas(page)).toBeHidden();
      await shot(page, testInfo, 'phone-guests');
      await show('map');
      await expect(canvas(page)).toBeVisible();
      await shot(page, testInfo, 'phone-map');
    });
    await p.step(area, 'two fingers zoom in and out in the page too, and the page stays', async () => {
      const m = middle(await box(canvas(page)));
      const [before, top] = [(await view(page)).scale, await page.evaluate(() => window.scrollY)];
      const [near, wide] = [40, 120].map((by) => [
        { x: m.x - by, y: m.y },
        { x: m.x + by, y: m.y },
      ]) as [{ x: number; y: number }[], { x: number; y: number }[]];
      const starts = [await under(page, wide[0]!), await under(page, wide[1]!)];
      await hand.slide(near, wide);
      expect((await view(page)).scale / before).toBeCloseTo(3, 0);
      // (the first finger landed on a table, which picked it: its panel is where the fingers go next)
      await letGo();
      const between = [await under(page, wide[0]!), await under(page, wide[1]!)];
      await hand.slide(wide, near);
      expect((await view(page)).scale / before, `on ${starts}, then ${between}`).toBeCloseTo(1, 0);
      expect(await page.evaluate(() => window.scrollY)).toBe(top);
      await letGo();
      await page.getByRole('toolbar').getByRole('button', { name: T.fit }).tap();
    });
    await p.step(area, 'full screen', async () => {
      await page.getByTestId('full-screen-phone').tap();
      const b = await box(page.getByTestId('seating-editor'));
      expect([b.x, b.y, b.width, b.height]).toEqual([0, 0, 390, 844]);
    });
    await p.step(
      area,
      'a tap picks a table; its panel lies along the bottom, the table above it',
      async () => {
        await pick(10);
        await expectReachable(page, 10);
        const [sheet, map] = [await box(panel(page)), await box(canvas(page))];
        expect(sheet.width).toBeGreaterThan(map.width * 0.9);
        expect(sheet.y).toBeGreaterThan(map.y + map.height * 0.35);
        await shot(page, testInfo, 'phone-panel');
      },
    );
    await p.step(area, 'every table picked in turn shows above the panel', async () => {
      for (let n = 1; n <= 14; n++) {
        await letGo();
        await page.getByRole('toolbar').getByRole('button', { name: T.fit }).tap();
        await pick(n);
        await expectReachable(page, n);
      }
      await letGo();
    });
    await p.step(area, 'a finger on a table that isn’t picked moves the map, not the table', async () => {
      await letGo();
      const [stood, before, c] = [await at(6), await view(page), await centre(page, 6)];
      await hand.slide([c], [{ x: c.x + 50, y: c.y + 30 }]);
      expect(await at(6)).toEqual(stood);
      expect((await view(page)).tx - before.tx).toBeCloseTo(50, -1);
    });
    await p.step(area, 'one finger on the floor moves the map', async () => {
      await letGo();
      await page.getByRole('toolbar').getByRole('button', { name: T.fit }).tap();
      const before = await view(page);
      const f = await onScreen(page, { x: 13, y: 17.5 });
      await hand.slide([f], [{ x: f.x + 40, y: f.y - 60 }]);
      const now = await view(page);
      expect(now.tx - before.tx).toBeCloseTo(40, -1);
      expect(now.ty - before.ty).toBeCloseTo(-60, -1);
    });
    await p.step(area, 'two fingers zoom in, and out', async () => {
      await page.getByRole('toolbar').getByRole('button', { name: T.fit }).tap();
      const m = middle(await box(canvas(page)));
      const before = (await view(page)).scale;
      await hand.slide(
        [
          { x: m.x - 40, y: m.y },
          { x: m.x + 40, y: m.y },
        ],
        [
          { x: m.x - 120, y: m.y },
          { x: m.x + 120, y: m.y },
        ],
      );
      expect((await view(page)).scale / before).toBeCloseTo(3, 0);
      const heard = await page.evaluateHandle(() => {
        const list: string[] = [];
        for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'lostpointercapture'])
          window.addEventListener(
            type,
            (e) => {
              const p = e as PointerEvent;
              const on = (p.target as Element).closest('[data-testid],[aria-label]');
              list.push(
                `${type} ${p.pointerId} @${Math.round(p.clientX)},${Math.round(p.clientY)} ${on?.getAttribute('data-testid') ?? on?.getAttribute('aria-label')}`,
              );
            },
            true,
          );
        return list;
      });
      await hand.slide(
        [
          { x: m.x - 120, y: m.y },
          { x: m.x + 120, y: m.y },
        ],
        [
          { x: m.x - 40, y: m.y },
          { x: m.x + 40, y: m.y },
        ],
      );
      const said = (await heard.jsonValue()).join(' / ');
      expect((await view(page)).scale / before, said).toBeCloseTo(1, 0);
    });
    await p.step(area, 'pinching far out: the hall doesn’t become a stamp', async () => {
      const m = middle(await box(canvas(page)));
      for (let i = 0; i < 3; i++)
        await hand.slide(
          [
            { x: m.x - 150, y: m.y },
            { x: m.x + 150, y: m.y },
          ],
          [
            { x: m.x - 12, y: m.y },
            { x: m.x + 12, y: m.y },
          ],
        );
      const [hall, map] = [await box(floor(page)), await box(canvas(page))];
      expect(hall.width / map.width).toBeGreaterThan(0.3);
      expect(crosses(hall, map)).toBe(true);
      await page.getByRole('toolbar').getByRole('button', { name: T.fit }).tap();
    });
    await p.step(area, 'a picked table follows the finger, and is saved', async () => {
      await letGo();
      await page.getByRole('toolbar').getByRole('button', { name: T.fit }).tap();
      await pick(6);
      const c = await centre(page, 6);
      const before = await at(6);
      await hand.slide([c], [{ x: c.x + 45, y: c.y + 25 }], 12, false);
      expect(far(await centre(page, 6), { x: c.x + 45, y: c.y + 25 })).toBeLessThan(12);
      await hand.lift();
      const now = await at(6);
      expect(far(now, before)).toBeGreaterThan(2);
      await expectReachable(page, 6);
      await untilStored(async () => (await storedTable(id, 6))?.x, 'saved').toBeCloseTo(now.x, 1);
    });
    await p.step(area, 'a picked table dragged past the edge stays in the hall and in sight', async () => {
      await letGo();
      await page.getByRole('toolbar').getByRole('button', { name: T.fit }).tap();
      await pick(9);
      const c = await centre(page, 9);
      await hand.slide([c], [{ x: 2, y: c.y + 10 }]);
      await expectInHall(page, 9);
      await expectReachable(page, 9);
    });
    await p.step(area, 'a second finger during a drag drops it back and zooms', async () => {
      await letGo();
      await page.getByRole('toolbar').getByRole('button', { name: T.fit }).tap();
      await pick(5);
      const [stood, c] = [await at(5), await centre(page, 5)];
      await hand.slide([c], [{ x: c.x + 30, y: c.y }], 6, false);
      const one = { x: c.x + 30, y: c.y };
      await hand.send('touchStart', [one, { x: c.x + 130, y: c.y }]);
      await hand.send('touchMove', [one, { x: c.x + 170, y: c.y }]);
      await hand.lift();
      expect(await at(5)).toEqual(stood);
      await page.getByRole('toolbar').getByRole('button', { name: T.fit }).tap();
    });
    await p.step(area, 'out of full screen', async () => {
      await letGo();
      await page.getByRole('button', { name: S.actions.exitFullScreen }).tap();
      await expect(page.getByRole('button', { name: S.actions.exitFullScreen })).toHaveCount(0);
    });
  });

  test('the print page and the table cards', async ({ page }, testInfo) => {
    const { id, p } = await start(page, testInfo);
    await page.addInitScript(() => {
      window.print = () => {
        (window as unknown as { printed: number }).printed =
          ((window as unknown as { printed?: number }).printed ?? 0) + 1;
      };
    });
    const printed = () => page.evaluate(() => (window as unknown as { printed?: number }).printed ?? 0);
    const rule = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('style')]
          .map((x) => x.textContent ?? '')
          .find((x) => x.includes('@page'))!,
      );
    const go = async (path: string) => {
      await page.goto(`/app/invitations/${id}/seating/${path}`);
      await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
    };
    const P = S.print;
    await go('print');
    await p.step('print page', 'the map, the list and the tables', async () => {
      await expect(page.getByTestId('print-map').locator('svg')).toBeVisible();
      await expect(page.getByTestId('print-list').locator('li')).toHaveCount(25);
      await expect(page.getByTestId('print-tables')).toContainText('משפחת ורד');
      await shot(page, testInfo, 'print');
    });
    for (const paper of ['A3', 'A4'])
      await p.step('print page', paper, async () => {
        const r = page.getByRole('radio', { name: paper, exact: true });
        await p.press(r);
        await chosen(r);
        expect(await rule()).toContain(`size: ${paper}`);
      });
    for (const way of ['landscape', 'portrait'] as const)
      await p.step('print page', way, async () => {
        await p.press(page.getByRole('radio', { name: P[way], exact: true }));
        expect(await rule()).toContain(way);
      });
    for (const [k, part] of [
      ['map', 'print-map'],
      ['list', 'print-list'],
      ['byTable', 'print-tables'],
    ] as const)
      await p.step('print page', `what to print: ${k}, off and on`, async () => {
        const c = page.getByRole('checkbox', { name: P[k], exact: true });
        await p.press(c);
        await expect(page.getByTestId(part)).toHaveCount(0);
        await p.press(c);
        await expect(page.getByTestId(part)).toHaveCount(1);
      });
    await p.step('print page', 'print / save as PDF', async () => {
      await p.press(page.getByTestId('print-now'));
      expect(await printed()).toBe(1);
    });
    await p.step('print page', 'back to the seating', async () => {
      await p.press(page.getByRole('link', { name: P.back }));
      await page.waitForURL(/\/seating$/);
      await expect(table(page, 1)).toBeAttached();
    });

    const C = D.cards;
    await go('cards');
    const cards = page.getByTestId('cards').locator('[data-card]');
    await p.step('table cards', 'a card for every family with a table', async () => {
      await expect(cards).toHaveCount(16);
      await shot(page, testInfo, 'cards');
    });
    await p.step('table cards', 'by table', async () => {
      await p.press(page.getByRole('radio', { name: C.byTable }));
      await expect(page.getByRole('heading', { name: fill(C.tableHeading, { number: 3 }) })).toBeVisible();
      expect(await cards.first().getAttribute('data-card-table')).toBe('1');
    });
    await p.step('table cards', 'by name', async () => {
      await p.press(page.getByRole('radio', { name: C.byName }));
      await expect(page.getByRole('heading', { name: fill(C.tableHeading, { number: 3 }) })).toHaveCount(0);
      await expect(cards.first()).toHaveAttribute('data-card', 'משפחת אלון');
    });
    await p.step('table cards', 'the entrance code, off and on', async () => {
      const c = page.getByRole('checkbox', { name: C.qr });
      if (!(await c.count())) return 'this event has no check-in: no codes offered';
      await expect(cards.first().locator('svg')).toHaveCount(1);
      await p.press(c);
      await expect(cards.first().locator('svg')).toHaveCount(0);
      await p.press(c);
      await expect(cards.first().locator('svg')).toHaveCount(1);
    });
    await p.step('table cards', 'print / save as PDF', async () => {
      await p.press(page.getByTestId('cards-print'));
      expect(await printed()).toBe(1);
    });
    await p.step('table cards', 'back to the seating', async () => {
      await p.press(page.getByRole('link', { name: C.back }));
      await page.waitForURL(/\/seating$/);
    });
  });

  test('families that were told their table: asked first, kept in the history', async ({
    page,
  }, testInfo) => {
    const { id, p, show, reload } = await start(page, testInfo);
    const area = 'told guests';
    const freeze = dialog(page, /כבר קיבלה את מספר השולחן/);
    await p.step(area, 'mark a family as told (nothing is sent)', async () => {
      await p.press(page.getByTestId('seating-notices'));
      const row = page.locator('[data-notice-row="משפחת סביון"]');
      await p.press(row.getByRole('button', { name: D.notices.markTold }));
      await p.press(
        dialog(page, D.notices.title).getByRole('radio', { name: new RegExp(`^${D.notices.tabs.told}`) }),
      );
      await expect(row).toHaveAttribute('data-notice-state', 'told');
      await p.press(dialog(page, D.notices.title).getByRole('button', { name: D.notices.close }).first());
    });
    const move = async (n: number) => {
      await show('guests');
      const name = 'משפחת סביון';
      await p.press(family(page, name).getByRole('button', { name: fill(S.guests.more, { name }) }));
      await p.press(page.getByRole('menuitem', { name: S.guests.move }));
      await p.press(page.getByTestId('seat-picker').locator(`[data-table-choice="${n}"]`));
    };
    await p.step(area, 'moving it asks first: "cancel" leaves it', async () => {
      await move(14);
      await expect(freeze).toContainText('משפחת סביון');
      await shot(page, testInfo, 'told-first');
      await p.press(freeze.getByRole('button', { name: D.freeze.cancel }));
      await expect(freeze).toHaveCount(0);
      expect((await storedSeats(id))['משפחת סביון']).toBe(8);
      await reload();
    });
    await p.step(area, '"make the change": moved, and in the history', async () => {
      await move(14);
      // never by WhatsApp from here
      const notify = freeze.getByRole('checkbox');
      if ((await notify.count()) && (await notify.isChecked())) await notify.uncheck();
      await p.press(freeze.getByTestId('freeze-confirm'));
      await untilStored(async () => (await storedSeats(id))['משפחת סביון'], 'moved').toBe(14);
      await saved(page);
      await p.press(page.getByTestId('seating-history-button'));
      await expect(page.getByTestId('seating-history').locator('[data-change]')).toHaveCount(1);
      await shot(page, testInfo, 'history');
    });
    await p.step(area, 'undo in the history: asks, "cancel" leaves it', async () => {
      await p.press(page.getByTestId('seating-history').locator('[data-undo-change]'));
      const d = dialog(page, D.history.confirmTitle);
      await p.press(d.getByRole('button', { name: 'ביטול', exact: true }).first());
      await expect(d).toHaveCount(0);
      expect((await storedSeats(id))['משפחת סביון']).toBe(14);
    });
    await p.step(area, 'undo in the history: back at its table, on the map too', async () => {
      await p.press(page.getByTestId('seating-history').locator('[data-undo-change]'));
      const d = dialog(page, D.history.confirmTitle);
      const notify = d.getByRole('checkbox');
      if ((await notify.count()) && (await notify.isChecked())) await notify.uncheck();
      await p.press(d.getByTestId('undo-confirm'));
      await expect(d).toHaveCount(0);
      await untilStored(async () => (await storedSeats(id))['משפחת סביון'], 'back').toBe(8);
      const history = dialog(page, D.history.title);
      await p.press(history.getByRole('button', { name: 'סגירה' }).first());
      await expect(history).toHaveCount(0);
      await show('guests');
      await expect(family(page, 'משפחת סביון').getByTestId('unit-table')).toHaveText('שולחן 8');
    });
    await p.step(area, '"mark that everyone got it" (nothing is sent)', async () => {
      await p.press(page.getByTestId('seating-notices'));
      const d = dialog(page, D.notices.title);
      await p.press(d.getByTestId('notices-mark-all'));
      await expect(d.getByTestId('notices-mark-all')).toBeDisabled();
      const told = d.getByRole('radio', { name: new RegExp(`^${D.notices.tabs.told}`) });
      await expect(told).toContainText('16');
      await p.press(d.getByRole('button', { name: D.notices.close }).first());
      await expect(d).toHaveCount(0);
    });
    await p.step(area, 'a seated family said it isn’t coming: "free their seats"', async () => {
      await sql(
        `update rsvp_responses set attending = false, adults_count = 0 where invitation_id = $1 and primary_name = 'משפחת ערבה'`,
        [id],
      );
      await reload();
      await expect(page.getByText(S.warnings.declined.one)).toBeVisible();
      await p.press(button(page, S.warnings.declinedFix));
      // (everyone was marked as told their table a moment ago: it asks first)
      const notify = freeze.getByRole('checkbox');
      if ((await notify.count()) && (await notify.isChecked())) await notify.uncheck();
      await p.press(freeze.getByTestId('freeze-confirm'));
      await expect(page.getByText(S.warnings.declined.one)).toHaveCount(0);
      await untilStored(async () => (await storedSeats(id))['משפחת ערבה'], 'freed').toBeUndefined();
    });
    await p.step(area, 'a reply grew past the table’s seats: said at the table', async () => {
      await sql(
        `update rsvp_responses set adults_count = 9 where invitation_id = $1 and primary_name = 'משפחת ורד'`,
        [id],
      );
      await reload();
      await expect(page.getByText('בשולחן 3 יושבים 14 ויש רק 11 מקומות')).toBeVisible();
    });
  });

  test('in English, left to right', async ({ page }, testInfo) => {
    const { id, p, phone, show, reload } = await start(page, testInfo);
    await page
      .context()
      .addCookies([{ name: 'ui_lang', value: 'en', url: new URL('/', page.url()).toString() }]);
    await reload();
    const area = 'English';
    await p.step(area, 'the screen', async () => {
      await expect(page.getByRole('heading', { level: 1, name: EN.title })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
      await shot(page, testInfo, 'english');
    });
    await p.step(area, 'a table’s panel, the table beside it', async () => {
      if (phone)
        await page
          .getByRole('radiogroup', { name: EN.mobileTabs.label })
          .first()
          .getByRole('radio')
          .first()
          .tap();
      await mapInSight(page);
      for (const n of [4, 1]) {
        await closePanel(page);
        const c = await centre(page, n);
        if (phone) await page.touchscreen.tap(c.x, c.y);
        else await page.mouse.click(c.x, c.y);
        await expect(
          panel(page).getByRole('heading', { name: fill(EN.inspector.tableTitle, { number: n }) }),
        ).toBeVisible();
        await expectReachable(page, n);
      }
      await shot(page, testInfo, 'english-panel');
      await closePanel(page);
    });
    if (!phone)
      await p.step(area, 'drag a table', async () => {
        const before = await standsAt(table(page, 13));
        const c = await centre(page, 13);
        const { scale } = await view(page);
        await drag(page, 13, { x: c.x - 2 * scale, y: c.y });
        expect((await standsAt(table(page, 13))).x - before.x).toBeCloseTo(-2, 0);
        await untilStored(async () => (await storedTable(id, 13))!.x < 24, 'saved').toBe(true);
      });
    await p.step(area, 'full screen: the top bar is clear', async () => {
      await closePanel(page);
      await p.press(page.getByTestId(phone ? 'full-screen-phone' : 'full-screen'));
      const leave = page.getByRole('button', { name: EN.actions.exitFullScreen }).first();
      const a11y = page.getByTestId('a11y-button');
      expect(crosses(await box(a11y), await box(leave))).toBe(false);
      expect(crosses(await box(a11y), await box(canvas(page)))).toBe(false);
      await shot(page, testInfo, 'english-full');
      await p.press(leave);
      await expect(leave).toHaveCount(0);
    });
    await p.step(area, 'write what to change', async () => {
      await show('map').catch(() => undefined);
      await p.press(page.getByTestId('arrange-open').first());
      const d = dialog(page, EN.arrange.title);
      await d.getByTestId('arrange-text').fill('move table 10 next to table 11');
      await p.press(d.getByTestId('arrange-ask'));
      await expect(d.getByTestId('arrange-preview')).toContainText(/table 10/i, { timeout: 20_000 });
      await expect(d.getByTestId('arrange-apply')).toBeVisible();
      await p.press(d.getByRole('button', { name: 'Close' }).first());
    });
  });
});

/** Every family of the list "send guests their table" (those with a table, and those without). */
const allRows = async (d: Locator) => {
  const label = await d.getByRole('radio', { name: new RegExp(`^${D.notices.tabs.all}`) }).innerText();
  return Number(/\d+/.exec(label)![0]);
};
