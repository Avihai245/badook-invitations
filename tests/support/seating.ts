import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { Client } from 'pg';

// What the seating's browser checks share (tests/e2e/seating-buttons.spec.ts, seating-scenarios.spec.ts):
// an invented wedding in a 30×20 m hall, reading the map as it is drawn, the mouse and fingers on it,
// and a list of every control that was pressed with what came of it (test-results/seating/*.json).

export const LOCAL = !process.env.PW_BASE_URL;
const admin = new URL(
  process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/postgres',
);
const DB_URL = Object.assign(new URL(admin), {
  pathname: `/${process.env.PW_DB_NAME || 'badook_e2e'}`,
}).toString();
/** Screenshots and the lists, to look at (gitignored). */
export const OUT = 'test-results/seating';

export type Box = { x: number; y: number; width: number; height: number };
export type Pt = { x: number; y: number };

export async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: DB_URL });
  await c.connect();
  try {
    return (await c.query(text, params)).rows as T[];
  } finally {
    await c.end();
  }
}

// ─── the event ───────────────────────────────────────────────────────────────────────────────────

export interface Family {
  name: string;
  seats: number;
  group: string | null;
  status?: 'pending' | 'declined';
  /** the table it sits at when the event opens */
  at?: number;
  people?: string[];
}
const BRIDE = 'צד הכלה';
const GROOM = 'צד החתן';
/** 29 invented families: 16 seated (table 3 is full), 9 without a table, 3 yet to answer, 1 not coming. */
export const FAMILIES: Family[] = [
  {
    name: 'משפחת אלון',
    seats: 4,
    group: BRIDE,
    at: 1,
    people: ['דנה אלון', 'יואב אלון', 'גל אלון', 'טל אלון'],
  },
  { name: 'משפחת ברוש', seats: 3, group: BRIDE, at: 1 },
  { name: 'משפחת גפן', seats: 2, group: BRIDE, at: 1 },
  { name: 'משפחת דקל', seats: 5, group: BRIDE, at: 2 },
  { name: 'משפחת הדס', seats: 4, group: BRIDE, at: 2 },
  { name: 'משפחת ורד', seats: 6, group: GROOM, at: 3 },
  { name: 'משפחת זית', seats: 5, group: GROOM, at: 3 },
  { name: 'משפחת חרוב', seats: 4, group: GROOM, at: 4 },
  { name: 'משפחת טופז', seats: 3, group: GROOM, at: 4 },
  { name: 'משפחת יסמין', seats: 5, group: GROOM, at: 5 },
  { name: 'משפחת כרמל', seats: 4, group: BRIDE, at: 5 },
  { name: 'משפחת לוטם', seats: 3, group: BRIDE, at: 6 },
  { name: 'משפחת מורן', seats: 2, group: GROOM, at: 6 },
  { name: 'משפחת נרקיס', seats: 6, group: GROOM, at: 7 },
  { name: 'משפחת סביון', seats: 4, group: BRIDE, at: 8 },
  { name: 'משפחת ערבה', seats: 2, group: GROOM, at: 9 },
  { name: 'משפחת פרג', seats: 5, group: BRIDE },
  { name: 'משפחת צאלון', seats: 3, group: BRIDE },
  { name: 'משפחת קמה', seats: 2, group: GROOM },
  { name: 'משפחת רימון', seats: 4, group: GROOM },
  { name: 'משפחת שקד', seats: 6, group: BRIDE },
  { name: 'משפחת תמר', seats: 2, group: GROOM },
  { name: 'חברים מהטיול', seats: 4, group: 'חברים' },
  { name: 'הצוות מהמשרד', seats: 5, group: 'עבודה' },
  { name: 'שכנים מהבניין', seats: 2, group: null },
  { name: 'משפחת אשוח', seats: 4, group: BRIDE, status: 'pending' },
  { name: 'משפחת אורן', seats: 3, group: GROOM, status: 'pending' },
  { name: 'משפחת לבנה', seats: 2, group: GROOM, status: 'pending' },
  { name: 'משפחת סחלב', seats: 4, group: GROOM, status: 'declined' },
];
export interface Spot {
  n: number;
  x: number;
  y: number;
  seats?: number;
}
/** 14 round tables of 11 and 12 around a dance floor, clear of each other. */
export const TABLES: Spot[] = [
  [4.5, 4],
  [9, 4],
  [21, 4],
  [25.5, 4],
  [5, 9],
  [9.5, 9],
  [20.5, 9],
  [25, 9],
  [5, 14],
  [10, 14],
  [15, 14],
  [20, 14],
  [25, 14],
  [20, 17.8],
].map(([x, y], i) => ({ n: i + 1, x: x!, y: y!, seats: i % 2 ? 12 : 11 }));
/** The same with two of them far outside the walls, as a customer's were. */
export const TABLES_TWO_OUT: Spot[] = TABLES.map((t) =>
  t.n === 10 ? { ...t, x: 42.5, y: 28.5 } : t.n === 12 ? { ...t, x: 59, y: 18 } : t,
);
const MARKS = [
  { kind: 'stage', x: 15, y: 1.6, w: 7, h: 2.6, rotation: 0 },
  { kind: 'dance', x: 15, y: 7.5, w: 6, h: 5, rotation: 0 },
  { kind: 'bar', x: 29, y: 10, w: 4, h: 1.2, rotation: 90 },
  { kind: 'buffet', x: 1, y: 11.5, w: 5, h: 1.2, rotation: 90 },
  { kind: 'entrance', x: 15, y: 19.7, w: 2.4, h: 0.6, rotation: 0 },
  { kind: 'exit', x: 28, y: 0.3, w: 1.6, h: 0.5, rotation: 0 },
];

export interface EventOptions {
  plan?: 'free' | 'pro' | 'business';
  families?: Family[];
  tables?: Spot[];
  marks?: boolean;
  /** the video's card above the map was closed before (true unless said) */
  cardSeen?: boolean;
}

/** A new host with the wedding above, saved the way the editor saves it. */
export async function newEvent(
  page: Page,
  {
    plan = 'business',
    families = FAMILIES,
    tables = TABLES,
    marks = true,
    cardSeen = true,
  }: EventOptions = {},
): Promise<{ id: string; email: string }> {
  const email = `seat-hands-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  await page.goto('/signup');
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  if (cardSeen) await page.evaluate(() => window.localStorage.setItem('seating:learn-card', '0'));
  await sql(
    `insert into accounts (user_id, plan) select id, $2 from auth.users where email = $1
     on conflict (user_id) do update set plan = excluded.plan`,
    [email, plan],
  );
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
  for (const [i, f] of families.entries()) {
    const [guest] = await sql<{ id: string }>(
      `insert into invitation_guests (invitation_id, name, party_size, group_name, token)
       values ($1, $2, $3, $4, $5) returning id`,
      [
        id,
        f.name,
        f.seats,
        f.group,
        `hands${i}${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`,
      ],
    );
    if (f.status === 'pending') continue;
    const [reply] = await sql<{ id: string }>(
      `insert into rsvp_responses (invitation_id, attending, locale, primary_name, adults_count, children_count, edit_token_hash, guest_id)
       values ($1, $2, 'he', $3, $4, 0, $5, $6) returning id`,
      [
        id,
        f.status !== 'declined',
        f.name,
        f.status === 'declined' ? 0 : f.seats,
        `h-${Math.random()}`,
        guest!.id,
      ],
    );
    for (const [k, person] of (f.people ?? []).entries())
      await sql(
        `insert into rsvp_attendees (response_id, kind, position, full_name) values ($1, 'adult', $2, $3)`,
        [reply!.id, k, person],
      );
  }
  if (tables.length || marks)
    await page.evaluate(
      async ({ id, tables, marks, seats }) => {
        const url = `/api/invitations/${id}/seating`;
        const { state } = (await (await fetch(url)).json()) as {
          state: { version: number; plan: { layout: object }; units: { id: string; name: string }[] };
        };
        const made = tables.map((t) => {
          const side = Math.round((((t.seats ?? 10) * 0.56) / Math.PI) * 10) / 10;
          return {
            id: crypto.randomUUID(),
            number: t.n,
            label: null,
            shape: 'round',
            capacity: t.seats ?? 10,
            x: t.x,
            y: t.y,
            w: side,
            h: side,
            rotation: 0,
            zones: [],
            locked: false,
          };
        });
        const at = new Map(made.map((t) => [t.number, t.id]));
        const plan = {
          ...state.plan,
          layout: {
            ...state.plan.layout,
            landmarks: marks.map((m) => ({ ...m, id: crypto.randomUUID(), label: null })),
          },
          tables: made,
          assignments: Object.fromEntries(
            state.units.flatMap((u) => {
              const table = at.get(seats[u.name] ?? -1);
              return table ? [[u.id, { tableId: table, source: 'host' }]] : [];
            }),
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
      {
        id,
        tables,
        marks: marks ? MARKS : [],
        seats: Object.fromEntries(families.flatMap((f) => (f.at ? [[f.name, f.at]] : []))),
      },
    );
  return { id, email };
}

/** Opens the seating screen, the map in the middle of the window. */
export async function openSeating(page: Page, id: string) {
  await page.goto(`/app/invitations/${id}/seating`);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  await expect(canvas(page)).toBeAttached();
  await mapInSight(page);
}
export const mapInSight = (page: Page) =>
  canvas(page).evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));

// ─── what is stored ──────────────────────────────────────────────────────────────────────────────

export interface Stored {
  number: number;
  label: string | null;
  shape: string;
  capacity: number;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  zones: string[];
  locked: boolean;
}
export const storedTables = async (id: string): Promise<Stored[]> =>
  (
    await sql<Record<keyof Stored, unknown>>(
      `select number, label, shape, capacity, x, y, w, h, rotation, zones, locked from seating_tables
       where invitation_id = $1 and deleted_at is null order by number`,
      [id],
    )
  ).map(
    (t) => ({ ...t, x: Number(t.x), y: Number(t.y), w: Number(t.w), h: Number(t.h) }) as unknown as Stored,
  );
export const storedTable = async (id: string, n: number) =>
  (await storedTables(id)).find((t) => t.number === n);
/** family → its table's number */
export const storedSeats = async (id: string): Promise<Record<string, number>> =>
  Object.fromEntries(
    (
      await sql<{ name: string; number: number }>(
        `select coalesce(g.name, r.primary_name) as name, t.number from seat_assignments a
         join seating_tables t on t.id = a.table_id join seating_units u on u.id = a.unit_id
         left join invitation_guests g on g.id = u.guest_id
         left join rsvp_responses r on r.id = u.response_id
         where a.invitation_id = $1 and t.deleted_at is null`,
        [id],
      )
    ).map((r) => [r.name, r.number]),
  );
export interface StoredLayout {
  background_path: string | null;
  meters_per_pixel: string | null;
  landmarks: {
    kind: string;
    label: string | null;
    x: number;
    y: number;
    w: number;
    h: number;
    rotation: number;
  }[];
  settings: { categories: string; minFill: number; includePending: boolean };
  version: number;
}
export const storedLayout = async (id: string): Promise<StoredLayout> =>
  (await sql<StoredLayout>(`select * from venue_layouts where invitation_id = $1`, [id]))[0]!;
/** Tables whose top isn't inside the 30×20 m hall. */
export const storedOutside = async (id: string) =>
  (await storedTables(id))
    .filter(
      (t) => t.x < t.w / 2 - 0.02 || t.y < t.h / 2 - 0.02 || t.x > 30.02 - t.w / 2 || t.y > 20.02 - t.h / 2,
    )
    .map((t) => t.number);
/** Waits until what is stored says so (the autosave takes a moment). */
export const untilStored = <T>(read: () => Promise<T>, what: string) =>
  expect.poll(read, { message: what, timeout: 9_000, intervals: [150, 300, 500] });
export const saved = (page: Page, text = 'כל השינויים נשמרו') =>
  expect(page.getByTestId('seating-summary').getByRole('status')).toContainText(text, { timeout: 12_000 });

// ─── the screen ──────────────────────────────────────────────────────────────────────────────────

export const canvas = (page: Page) => page.getByTestId('seating-canvas');
export const table = (page: Page, n: number) => canvas(page).locator(`[data-table-number="${n}"]`);
export const tables = (page: Page) => canvas(page).locator('[data-table-number]');
export const landmark = (page: Page, name: string) =>
  canvas(page).locator(`[data-item-id][aria-label="סימון: ${name}"]`);
export const floor = (page: Page) => canvas(page).locator('svg > g > rect').first();
export const panel = (page: Page) => page.getByTestId('table-inspector');
export const markPanel = (page: Page) => page.getByTestId('landmark-inspector');
export const family = (page: Page, name: string) => page.locator(`[data-unit-name="${name}"]`);
export const toast = (page: Page, text: string | RegExp) =>
  page.locator('li[data-state="open"]').filter({ hasText: text });
/** The visible one of a button that is on the page twice (the header's and full screen's). */
export const shown = (l: Locator) => l.filter({ visible: true }).first();
export const button = (page: Page, name: string | RegExp) =>
  shown(page.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name }));

export const box = async (l: Locator): Promise<Box> => {
  const b = await l.boundingBox();
  if (!b) throw new Error(`not on the page: ${l}`);
  return b;
};
export const middle = (b: Box): Pt => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
export const crosses = (a: Box, b: Box) =>
  a.x < b.x + b.width - 0.5 &&
  b.x < a.x + a.width - 0.5 &&
  a.y < b.y + b.height - 0.5 &&
  b.y < a.y + a.height - 0.5;
export const holds = (outer: Box, p: Pt, by = 0) =>
  p.x >= outer.x - by &&
  p.y >= outer.y - by &&
  p.x <= outer.x + outer.width + by &&
  p.y <= outer.y + outer.height + by;
export const far = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** The map's zoom (pixels a meter) and pan, as drawn. */
export async function view(page: Page): Promise<{ tx: number; ty: number; scale: number }> {
  const t = await canvas(page).locator('svg > g').first().getAttribute('transform');
  const m = t?.match(/translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/);
  if (!m) throw new Error(`the map's transform: ${t}`);
  return { tx: Number(m[1]), ty: Number(m[2]), scale: Number(m[3]) };
}
/** The middle of a table (or a landmark) on the screen: where its own drawing starts. */
export const centreOf = (item: Locator): Promise<Pt> =>
  item.evaluate((el) => {
    const m = (el.querySelector('g') as SVGGElement).getScreenCTM()!;
    return { x: m.e, y: m.f };
  });
export const centre = (page: Page, n: number) => centreOf(table(page, n));
/** Where it stands in the hall, meters, as drawn right now (a drag shows it before it is saved). */
export const standsAt = (item: Locator): Promise<Pt> =>
  item.evaluate((el) => {
    const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(el.querySelector('g')!.getAttribute('transform')!)!;
    return { x: Number(m[1]), y: Number(m[2]) };
  });
/** A spot of the hall (meters) on the screen. */
export async function onScreen(page: Page, p: Pt): Promise<Pt> {
  const [v, at] = [await view(page), await box(canvas(page))];
  return { x: at.x + v.tx + p.x * v.scale, y: at.y + v.ty + p.y * v.scale };
}
/** What a press at this point would land on: the table's number, or a word for what is there instead. */
export const under = (page: Page, p: Pt): Promise<string> =>
  page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    if (!el) return 'off the screen';
    const item = el.closest<SVGGElement>('[data-table-number]');
    if (item) return `table ${item.dataset.tableNumber}`;
    const named = el.closest('[data-testid],[aria-label]');
    return named?.getAttribute('data-testid') ?? named?.getAttribute('aria-label') ?? el.tagName;
  }, p);

/** The table, whole and uncovered: its middle is on the map, a press there lands on it. */
export async function expectReachable(page: Page, n: number) {
  const at = await centre(page, n);
  expect(holds(await box(canvas(page)), at), `table ${n} is on the map`).toBe(true);
  expect(await under(page, at), `a press on table ${n}`).toBe(`table ${n}`);
}
/** Its top stands inside the walls (its chairs may touch them). */
export async function expectInHall(page: Page, n: number) {
  const p = await standsAt(table(page, n));
  expect(p.x, `table ${n} across`).toBeGreaterThanOrEqual(0.4);
  expect(p.x, `table ${n} across`).toBeLessThanOrEqual(29.6);
  expect(p.y, `table ${n} down`).toBeGreaterThanOrEqual(0.4);
  expect(p.y, `table ${n} down`).toBeLessThanOrEqual(19.6);
}

/**
 * What stands in the way on the screen, in words (nothing: an empty list): each button of `scope` that
 * a press in its middle wouldn't land on, or that is past the window's edge — and what is there instead.
 */
export const blocked = (scope: Locator): Promise<string[]> =>
  scope.evaluate((root) => {
    const name = (el: Element | null): string => {
      const at = el?.closest('[data-testid],[aria-label],button');
      return (
        at?.getAttribute('data-testid') ??
        at?.getAttribute('aria-label') ??
        (at?.textContent?.trim().slice(0, 40) || (el ? el.tagName : 'nothing'))
      );
    };
    const out: string[] = [];
    for (const el of root.querySelectorAll<HTMLElement>('button, a[href], [role=radio], input, select')) {
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || getComputedStyle(el).visibility !== 'visible') continue;
      const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
      // further down a list that scrolls: reached by scrolling it
      let away = false;
      for (let box = el.parentElement; box && root.contains(box); box = box.parentElement) {
        const b = box.getBoundingClientRect();
        if (/auto|scroll/.test(getComputedStyle(box).overflowY) && (y < b.top || y > b.bottom)) away = true;
      }
      if (away) continue;
      if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) {
        out.push(`${name(el)}: past the window's edge`);
        continue;
      }
      const top = document.elementFromPoint(x, y);
      // (a closed button lets the pointer through to its own wrapper)
      if (top && (el.contains(top) || top.contains(el))) continue;
      out.push(`${name(el)}: under ${name(top)}`);
    }
    return out;
  });

/** What doesn't fit: buttons whose words are cut, and a page (or `scope`) wider than its place. */
export const cut = (scope: Locator): Promise<string[]> =>
  scope.evaluate((root) => {
    const out: string[] = [];
    for (const el of root.querySelectorAll<HTMLElement>(
      'button, a[href], [role=radio], h1, h2, h3, legend',
    )) {
      if (!el.offsetWidth || el.offsetWidth < 2 || getComputedStyle(el).textOverflow === 'ellipsis') continue;
      if (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX !== 'visible')
        out.push(`${el.textContent?.trim().slice(0, 40)}: its words are cut`);
    }
    if (root.scrollWidth > root.clientWidth + 1 && getComputedStyle(root).overflowX !== 'auto')
      out.push(`wider than its place: ${root.scrollWidth} in ${root.clientWidth}`);
    const page = document.documentElement;
    if (page.scrollWidth > window.innerWidth + 1) out.push(`the page scrolls sideways: ${page.scrollWidth}`);
    return out;
  });

export async function shot(page: Page, testInfo: TestInfo, name: string) {
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: `${OUT}/${testInfo.project.name}-${name}.png` });
}

/** Presses the mouse on a table and moves it to `to`, still pressed. */
export async function grab(page: Page, n: number, to: Pt, steps = 10) {
  const from = await centre(page, n);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 6, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps });
}
export async function drag(page: Page, n: number, to: Pt) {
  await grab(page, n, to);
  await page.mouse.up();
}

/** Fingers on the screen, through the browser's own input (Playwright has no drag or pinch by touch). */
export async function fingers(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: Pt[]) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map((p, id) => ({ x: Math.round(p.x), y: Math.round(p.y), id })),
    });
  const slide = async (from: Pt[], to: Pt[], steps = 12, lift = true) => {
    await send('touchStart', from);
    for (let i = 1; i <= steps; i++) {
      await send(
        'touchMove',
        from.map((p, k) => ({
          x: p.x + ((to[k]!.x - p.x) * i) / steps,
          y: p.y + ((to[k]!.y - p.y) * i) / steps,
        })),
      );
      await page.waitForTimeout(16);
    }
    if (lift) await send('touchEnd', []);
  };
  return { send, slide, lift: () => send('touchEnd', []) };
}

// ─── every control, one by one ───────────────────────────────────────────────────────────────────

interface Row {
  area: string;
  control: string;
  result: 'ok' | 'failed';
  note: string;
  ms: number;
  test: string;
  retry: number;
}

/**
 * Presses controls one by one: each is a named step, and one that fails is written down (with a
 * screenshot) and doesn't stop the ones after it — the test fails at its end. The list goes to
 * test-results/seating/<list>-<project>.json.
 */
export class Presses {
  readonly phone: boolean;
  private after: () => Promise<void> = async () => undefined;
  constructor(
    private readonly page: Page,
    private readonly testInfo: TestInfo,
    private readonly list: 'buttons' | 'scenarios',
    /** after a failure: back to a screen the next control can be pressed on */
    private readonly recover: () => Promise<void>,
  ) {
    this.phone = testInfo.project.name === 'mobile';
    // a control that can't be pressed is said in seconds, not when the whole test runs out
    page.setDefaultTimeout(10_000);
  }

  /** What else brings the screen back after a failure (the guest list on a phone, say). */
  onRecovered(then: () => Promise<void>) {
    this.after = then;
  }

  /** A real press: a finger on the phone, the mouse on a computer. */
  async press(l: Locator) {
    if (this.phone) await l.tap();
    else await l.click();
  }

  async step(area: string, control: string, run: () => Promise<string | void>) {
    await test.step(`${area} · ${control}`, async () => {
      const start = Date.now();
      let row: Pick<Row, 'result' | 'note'>;
      try {
        row = { result: 'ok', note: (await run()) ?? '' };
      } catch (err) {
        const text = String((err as Error)?.message ?? err)
          // (colours of the terminal)
          .replace(/\u001b\[[0-9;]*m/g, '')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(0, 6)
          .join(' | ');
        row = { result: 'failed', note: text.slice(0, 600) };
        await shot(
          this.page,
          this.testInfo,
          `failed-${area}-${control}`.replace(/[^\p{L}\d-]+/gu, '_').slice(0, 90),
        ).catch(() => undefined);
      }
      this.write({
        area,
        control,
        ...row,
        ms: Date.now() - start,
        test: this.testInfo.title,
        retry: this.testInfo.retry,
      });
      if (row.result === 'failed') {
        expect.soft(row.note, `${area} · ${control}`).toBe('');
        await this.recover()
          .then(() => this.after())
          .catch(() => undefined);
      }
    });
  }

  private write(row: Row) {
    mkdirSync(OUT, { recursive: true });
    const base = `${OUT}/${this.list}-${this.testInfo.project.name}`;
    // (tests run side by side: each adds its line, and whoever is last writes the whole list)
    appendFileSync(`${base}.jsonl`, `${JSON.stringify(row)}\n`);
    const rows = readFileSync(`${base}.jsonl`, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Row);
    writeFileSync(`${base}.json`, `${JSON.stringify(rows, null, 1)}\n`);
  }
}
