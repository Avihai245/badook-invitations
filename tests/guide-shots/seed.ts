import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import sharp from 'sharp';
import type { UiLocale } from '@/lib/i18n/app';
import { dictFor } from '@/lib/i18n/dict';
import { api, galleryOn, hydrated, open, publish, sql, store } from '../support/phase5b';

/** The made-up wedding the guide's screenshots show. Every name, number and place here is invented. */

const pick = <T>(locale: UiLocale, he: T, en: T): T => (locale === 'he' ? he : en);
export const EVENT_DATE = '2027-06-17';
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

type Reply = 'yes' | 'no' | 'none';
type Row = [
  he: string,
  en: string,
  seats: number,
  group: 'bride' | 'groom' | 'friends' | 'work',
  Reply,
  table?: number,
];
const ROWS: Row[] = [
  ['משפחת אלון', 'The Alon family', 4, 'bride', 'yes', 1],
  ['משפחת ברוש', 'The Brosh family', 3, 'bride', 'yes', 1],
  ['דנה ורועי גפן', 'Dana & Roy Gefen', 2, 'bride', 'yes', 1],
  ['משפחת דקל', 'The Dekel family', 5, 'bride', 'yes', 2],
  ['סבתא הדסה', 'Grandma Hadassa', 1, 'bride', 'yes', 2],
  ['משפחת ורד', 'The Vered family', 4, 'groom', 'yes', 2],
  ['משפחת זית', 'The Zayit family', 5, 'groom', 'yes', 3],
  ['משפחת חרוב', 'The Haruv family', 4, 'groom', 'yes', 3],
  ['יעל ועומר טופז', 'Yael & Omer Topaz', 2, 'groom', 'yes', 4],
  ['משפחת יסמין', 'The Yasmin family', 5, 'groom', 'yes', 4],
  ['משפחת כרמל', 'The Carmel family', 4, 'bride', 'yes', 5],
  ['משפחת לוטם', 'The Lotem family', 3, 'bride', 'yes', 5],
  ['החברים מהטיול', 'Friends from the trip', 4, 'friends', 'yes', 6],
  ['מאיה ואדם נרקיס', 'Maya & Adam Narkis', 2, 'friends', 'yes', 6],
  ['הצוות מהמשרד', 'The office team', 5, 'work', 'yes', 7],
  ['משפחת סביון', 'The Savyon family', 4, 'bride', 'yes', 8],
  ['משפחת ערבה', 'The Arava family', 2, 'groom', 'yes'],
  ['משפחת פרג', 'The Pereg family', 5, 'bride', 'yes'],
  ['משפחת צאלון', 'The Tzalon family', 3, 'bride', 'yes'],
  ['נועם וטל קמה', 'Noam & Tal Kama', 2, 'friends', 'yes'],
  ['משפחת רימון', 'The Rimon family', 4, 'groom', 'no'],
  ['משפחת שקד', 'The Shaked family', 6, 'bride', 'none'],
  ['משפחת תמר', 'The Tamar family', 2, 'groom', 'none'],
  ['ליאור אורן', 'Lior Oren', 1, 'work', 'none'],
];
const GROUPS = {
  bride: ['צד הכלה', 'Bride’s side'],
  groom: ['צד החתן', 'Groom’s side'],
  friends: ['חברים', 'Friends'],
  work: ['עבודה', 'Work'],
} as const;
export const guestName = (locale: UiLocale, i: number) => ROWS[i]![locale === 'he' ? 0 : 1];

export interface Seeded {
  email: string;
  id: string;
  slug: string;
  /** a second event, still a draft */
  draftId: string;
  /** a third one, the guests of which haven't been sent anything */
  ownId: string;
  /** the personal link of a guest who hasn't answered yet */
  token: string;
  uploadUrl: string;
}

async function signUp(page: Page, email: string) {
  await page.goto('/signup');
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await hydrated(page);
}

async function create(page: Page, locale: UiLocale, type = 'wedding', templateId = 'sahar-bordeaux') {
  const wedding = type === 'wedding';
  const res = await api<{ id: string; slug: string }>(page, '/api/invitations', 'POST', {
    templateId,
    eventType: type,
    locales: [locale],
    defaultLocale: locale,
    hosts: wedding
      ? {
          primary: { [locale]: pick(locale, 'נועה', 'Noa') },
          secondary: { [locale]: pick(locale, 'איתי', 'Itay') },
        }
      : { primary: { [locale]: pick(locale, 'אורי', 'Uri') } },
    date: wedding ? EVENT_DATE : '2027-09-02',
    startTime: '19:30',
    timezone: 'Asia/Jerusalem',
  });
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

async function editDraft(page: Page, id: string, change: (d: Record<string, unknown>) => void) {
  const got = await api<{ draft: Record<string, unknown>; updatedAt: string }>(
    page,
    `/api/invitations/${id}`,
  );
  change(got.body.draft);
  const saved = await api(page, `/api/invitations/${id}`, 'PATCH', {
    draft: got.body.draft,
    updatedAt: got.body.updatedAt,
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
}

async function guests(locale: UiLocale, id: string, replies: boolean) {
  let asked = '';
  for (const [i, [he, en, seats, group, reply]] of ROWS.entries()) {
    const name = pick(locale, he, en);
    const token = `guide${i}x${randomUUID().replace(/-/g, '').slice(0, 18)}`;
    if (!asked && reply === 'none') asked = token;
    const sent = replies && i < ROWS.length - 1;
    const [g] = await sql<{ id: string }>(
      `insert into invitation_guests (invitation_id, name, party_size, group_name, token, phone, send_status, sent_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [
        id,
        name,
        seats,
        pick(locale, ...(GROUPS[group] as readonly [string, string])),
        token,
        // 555: numbers nobody has
        `+97250555${String(1000 + i * 37).slice(-4)}`,
        sent ? (reply === 'none' ? 'delivered' : 'read') : 'none',
        sent ? new Date(Date.now() - 5 * 86_400_000) : null,
      ],
    );
    if (!replies || reply === 'none') continue;
    const at = new Date(Date.now() - (ROWS.length - i) * 3 * 3_600_000);
    await sql(
      `insert into rsvp_responses (invitation_id, attending, locale, primary_name, adults_count, children_count, edit_token_hash, guest_id, created_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        id,
        reply === 'yes',
        locale,
        name,
        reply === 'no' ? 0 : Math.min(seats, 2),
        reply === 'no' ? 0 : Math.max(0, seats - 2),
        `guide-${randomUUID()}`,
        g!.id,
        at,
      ],
    );
  }
  return asked;
}

async function seating(page: Page, locale: UiLocale, id: string) {
  const at = [
    [4.5, 5],
    [9.5, 5],
    [20.5, 5],
    [25.5, 5],
    [4.5, 11],
    [9.5, 11],
    [20.5, 11],
    [25.5, 11],
    [7, 16.5],
    [15, 16.5],
    [23, 16.5],
  ];
  const marks = [
    { kind: 'stage', x: 15, y: 1.6, w: 7, h: 2.6, rotation: 0 },
    { kind: 'dance', x: 15, y: 8.5, w: 6, h: 6, rotation: 0 },
    { kind: 'bar', x: 29, y: 15, w: 4, h: 1.2, rotation: 90 },
    { kind: 'entrance', x: 15, y: 19.7, w: 2.4, h: 0.6, rotation: 0 },
  ];
  const url = `/api/invitations/${id}/seating`;
  type Unit = { id: string; name: string };
  const got = await api<{ state: { version: number; plan: { layout: object }; units: Unit[] } }>(page, url);
  const { state } = got.body;
  const tables = at.map(([x, y], i) => ({
    id: randomUUID(),
    number: i + 1,
    label: null,
    shape: 'round',
    capacity: 10,
    x,
    y,
    w: 1.8,
    h: 1.8,
    rotation: 0,
    zones: [],
    locked: false,
  }));
  const tableOf = new Map(ROWS.map((r) => [pick(locale, r[0], r[1]), r[5]]));
  const res = await api(page, url, 'POST', {
    version: state.version,
    plan: {
      ...state.plan,
      layout: {
        ...state.plan.layout,
        landmarks: marks.map((m) => ({ ...m, id: randomUUID(), label: null })),
      },
      tables,
      assignments: Object.fromEntries(
        state.units.flatMap((u) => {
          const n = tableOf.get(u.name);
          return n ? [[u.id, { tableId: tables[n - 1]!.id, source: 'host' }]] : [];
        }),
      ),
      rules: [],
      units: {},
    },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return state.units;
}

async function planning(page: Page, locale: UiLocale, id: string) {
  const L = (he: string, en: string) => pick(locale, he, en);
  const post = async <T>(tool: string, body: unknown) => {
    const res = await api<T>(page, `/api/invitations/${id}/planning${tool}`, 'POST', body);
    expect(res.status, `${tool} ${JSON.stringify(res.body)}`).toBeLessThan(300);
    return res.body;
  };
  await post('', {
    op: 'init',
    template: 'wedding',
    totalBudget: 180000,
    integrationsMode: 'full',
    guestBasis: 'invited',
  });
  const { view } = (
    await api<{ view: { tasks: { id: string }[]; categories: { id: string; key: string | null }[] } }>(
      page,
      `/api/invitations/${id}/planning`,
    )
  ).body;
  await post('/tasks', {
    op: 'bulk',
    ids: view.tasks.slice(0, 7).map((t) => t.id),
    patch: { status: 'done' },
  });
  await post('/tasks', {
    op: 'save',
    task: {
      title: L('לבחור שיר לכניסה לחופה', 'Pick the song for walking down the aisle'),
      dueDate: day(3),
      assignee: L('נועה', 'Noa'),
      notes: L('להעביר לדיג׳יי עד סוף השבוע', 'Send it to the DJ by the end of the week'),
    },
  });
  await post('/tasks', {
    op: 'save',
    task: { title: L('לקנות נעליים לחתונה', 'Buy wedding shoes'), dueDate: day(5), priority: 1 },
  });
  const cat = (key: string) => view.categories.find((c) => c.key === key)!.id;
  await post('/budget', {
    op: 'category_save',
    category: { id: cat('catering'), costBasis: 'per_adult', unitPrice: 320, plannedAmount: 60000 },
  });
  await post('/budget', {
    op: 'item_save',
    item: {
      categoryId: cat('venue'),
      title: L('גני הדר', 'Hadar Gardens'),
      estimate: 45000,
      quoted: 44000,
      final: 43500,
      status: 'booked',
    },
    payments: [
      { label: L('מקדמה', 'Deposit'), amount: 10000, dueDate: day(-20), paidAt: day(-20) },
      { label: L('תשלום שני', 'Second payment'), amount: 20000, dueDate: day(18) },
      { label: L('יתרה', 'Balance'), amount: 13500, dueDate: day(150) },
    ],
  });
  await post('/budget', {
    op: 'item_save',
    item: {
      categoryId: cat('photographer'),
      title: L('סטודיו אור', 'Or Studio'),
      estimate: 9000,
      quoted: 8500,
      status: 'quoted',
    },
  });
  await post('/budget', {
    op: 'item_save',
    item: {
      categoryId: cat('dj'),
      title: L('DJ שחר', 'DJ Shahar'),
      estimate: 6000,
      final: 5800,
      status: 'booked',
    },
    payments: [
      { label: L('מקדמה', 'Deposit'), amount: 1800, dueDate: day(6) },
      { label: L('יתרה', 'Balance'), amount: 4000, payOnEventDay: true },
    ],
  });
  for (const v of [
    {
      name: L('גני הדר', 'Hadar Gardens'),
      category: 'venue',
      status: 'booked',
      quoteAmount: 43500,
      rating: 5,
    },
    {
      name: L('סטודיו אור', 'Or Studio'),
      category: 'photographer',
      status: 'quote',
      quoteAmount: 8500,
      included: L('8 שעות צילום, אלבום, גלריה אונליין', '8 hours, an album, an online gallery'),
      paymentTerms: L('30% מקדמה, 70% ביום האירוע', '30% deposit, 70% on the day'),
      rating: 4,
    },
    {
      name: L('רגע צילום', 'Moment Photo'),
      category: 'photographer',
      status: 'quote',
      quoteAmount: 7200,
      rating: 3,
    },
    { name: L('DJ שחר', 'DJ Shahar'), category: 'dj', status: 'booked', quoteAmount: 5800 },
    { name: L('קייטרינג שפע', 'Shefa Catering'), category: 'catering', status: 'contacted' },
    { name: L('פרחי הבוקר', 'Morning Flowers'), category: 'flowers', status: 'idea' },
  ])
    await post('/vendors', { op: 'save', vendor: v });
  for (const idea of [
    {
      type: 'note',
      title: L('רעיון לחופה', 'An idea for the chuppah'),
      body: L('חופה מעץ זית עם פרחי בר, בלי בד לבן.', 'Olive wood with wild flowers, no white cloth.'),
      color: 'brand',
      tags: [L('חופה', 'chuppah'), L('עיצוב', 'design')],
      pinned: true,
    },
    {
      type: 'list',
      title: L('לקחת לאולם', 'Bring to the venue'),
      items: [
        { text: L('טבעות', 'Rings'), done: true },
        { text: L('כתובה', 'Ketubah'), done: false },
        { text: L('נעליים להחלפה', 'Shoes to change into'), done: false },
      ],
      tags: [L('יום האירוע', 'the day')],
    },
    {
      type: 'note',
      title: L('שירים לריקודים', 'Songs to dance to'),
      body: L('לבקש מכל חבר שיר אחד.', 'Ask each friend for one song.'),
      color: 'info',
    },
  ])
    await post('/ideas', { op: 'save', idea });
}

const PICTURES = [
  'enchanted-garden/scene-path',
  'sunset-shore/scene-chuppah',
  'gala-night/scene-champagne',
  'forest-lights/scene-tables',
  'celestial/scene-dusk',
  'sunset-shore/scene-sea',
  'forest-lights/scene-lanterns',
  'gala-night/scene-chandelier',
  'enchanted-garden/scene-swing',
  'gala-night/scene-terrace',
  'celestial/scene-garden',
  'sunset-shore/scene-lanterns',
];

/** The app's own drawings as the guests' photos (no photo of a real person is in the guide). */
async function photos(locale: UiLocale, invitationId: string) {
  const who = pick(locale, ['דנה', 'רועי', 'מאיה', 'סבתא הדסה'], ['Dana', 'Roy', 'Maya', 'Grandma Hadassa']);
  for (const [i, name] of PICTURES.entries()) {
    const person = i % who.length;
    const uploader = createHash('sha256').update(`guide-${invitationId}-${person}`).digest('hex');
    const id = randomUUID();
    const folder = `${invitationId}/${id}`;
    const [width, height] = i % 3 === 2 ? [1600, 1200] : [1200, 1600];
    const bytes = await sharp(readFileSync(`public/templates/${name}.webp`))
      .resize({ width, height, fit: 'cover' })
      .jpeg({ quality: 88 })
      .toBuffer();
    const thumb = await sharp(bytes).resize({ width: 480 }).jpeg({ quality: 82 }).toBuffer();
    await store('gallery-originals', `${folder}/original.jpg`, bytes);
    await store('gallery-media', `${folder}/display.jpg`, bytes);
    await store('gallery-media', `${folder}/thumb.jpg`, thumb);
    const item = {
      id,
      kind: 'image',
      originalPath: `${folder}/original.jpg`,
      originalType: 'image/jpeg',
      originalSize: bytes.length,
      displayPath: `${folder}/display.jpg`,
      displaySize: bytes.length,
      thumbPath: `${folder}/thumb.jpg`,
      thumbSize: thumb.length,
      width,
      height,
      durationMs: null,
      takenAt: new Date(Date.parse(`${EVENT_DATE}T16:30:00Z`) + i * 14 * 60_000).toISOString(),
      placement: i < 4 ? 'story' : 'feed',
    };
    const [reserved] = await sql<{ r: { ok: boolean } }>(
      `select public.gallery_reserve($1, $2, null, $4, $3, 3000) as r`,
      [invitationId, uploader, JSON.stringify([item]), who[person]],
    );
    expect(reserved!.r.ok).toBe(true);
    await sql(`select public.gallery_complete($1, $2, $3, 'published', 'ok', $4, '[]', '{}', true)`, [
      invitationId,
      id,
      uploader,
      JSON.stringify({
        sharpness: 220 + i,
        brightness: 0.5,
        phash: createHash('sha256').update(id).digest('hex').slice(0, 16),
        enhanced: false,
      }),
    ]);
  }
}

async function insights(locale: UiLocale, id: string) {
  for (let back = 9; back >= 0; back--) {
    const v = [6, 9, 14, 11, 18, 25, 21, 16, 12, 8][9 - back]!;
    const sent = Math.round(v * 0.4);
    await sql(
      `insert into insight_daily (invitation_id, day, visits, opened, read_end, rsvp_started, rsvp_sent, calendar, map, gallery, lang_switch, depth, by_lang, by_source, by_device, time_hist)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,0,$10,$11,$12,$13,$14)`,
      [
        id,
        day(-back),
        v,
        Math.round(v * 0.92),
        Math.round(v * 0.7),
        Math.round(v * 0.52),
        sent,
        Math.round(v * 0.2),
        Math.round(v * 0.25),
        { 25: v, 50: Math.round(v * 0.85), 75: Math.round(v * 0.76), 100: Math.round(v * 0.7) },
        { [locale]: { visits: v, sent } },
        {
          personal: { visits: Math.round(v * 0.7), sent: Math.round(sent * 0.8) },
          shared: { visits: Math.round(v * 0.3), sent: Math.round(sent * 0.2) },
        },
        { phone: { visits: Math.round(v * 0.9), sent }, desktop: { visits: Math.round(v * 0.1), sent: 0 } },
        { 30: Math.round(v * 0.4), 60: Math.round(v * 0.6) },
      ].map((x) => (typeof x === 'object' ? JSON.stringify(x) : x)),
    );
  }
}

export async function seed(page: Page, locale: UiLocale): Promise<Seeded> {
  const email = `noa-${locale}-${Date.now().toString(36)}@example.com`;
  await signUp(page, email);
  await sql(
    `insert into accounts (user_id, plan, plan_status, plan_renews_at, message_credits)
       select id, 'business', 'active', now() + interval '30 days', 300 from auth.users where email = $1
     on conflict (user_id) do update
       set plan = 'business', plan_status = 'active', plan_renews_at = excluded.plan_renews_at, message_credits = 300`,
    [email],
  );
  const [draft, own, main] = [
    await create(page, locale, 'bar_mitzvah', 'jerusalem-gold'),
    await create(page, locale),
    await create(page, locale),
  ];
  for (const e of [own, main])
    await editDraft(page, e.id, (d) => {
      type Venue = { name: Record<string, string>; address: Record<string, string> };
      const s = (d.sections as { type: string; data: { items: Venue[] } }[]).find((x) => x.type === 'venues');
      if (!s?.data.items[0]) return;
      s.data.items[0].name = { [locale]: pick(locale, 'גני הדר', 'Hadar Gardens') };
      s.data.items[0].address = { [locale]: pick(locale, 'דרך הפרדסים 12', '12 Orchard Road') };
    });
  await guests(locale, own.id, false);
  const token = await guests(locale, main.id, true);
  await publish(own.id);
  await publish(main.id);
  // published twice by the app itself: the versions list has something in it
  for (let i = 0; i < 2; i++) {
    const res = await api(page, `/api/invitations/${main.id}/publish`, 'POST', {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }
  await planning(page, locale, main.id);
  await seating(page, locale, main.id);
  const uploadUrl = await galleryOn(page, main.id);
  await photos(locale, main.id);
  await insights(locale, main.id);
  const units = (
    await api<{ state: { units: { id: string; name: string }[] } }>(
      page,
      `/api/invitations/${main.id}/seating`,
    )
  ).body.state.units;
  for (const [i, count] of [
    [0, 4],
    [2, 2],
    [3, 3],
    [6, 5],
  ] as const) {
    const unit = units.find((u) => u.name === guestName(locale, i))!;
    const res = await api(page, `/api/invitations/${main.id}/event-day/checkin`, 'POST', {
      id: randomUUID(),
      unitId: unit.id,
      count,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }
  // the "number of guests changed" notes, read
  await open(page, `/app/invitations/${main.id}/plan/tasks`);
  const note = page.getByRole('button', { name: dictFor(locale).planning.banners.headcountSeen });
  await note.click({ timeout: 8000 }).catch(() => undefined);
  await page.waitForTimeout(1000);
  return { email, ...main, draftId: draft.id, ownId: own.id, token, uploadUrl };
}
