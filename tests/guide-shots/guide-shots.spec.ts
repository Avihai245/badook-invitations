import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';
import { SHOT_IDS, type ShotId } from '@/features/guide/shots';
import type { UiLocale } from '@/lib/i18n/app';
import { dictFor } from '@/lib/i18n/dict';
import { stubExternalMedia } from '../support/external';
import { PHONE, hydrated, sql } from '../support/phase5b';
import { xlsx } from '../support/xlsx';
import { guestName, seed, type Seeded } from './seed';

/**
 * Takes the guide's screenshots: every screen of src/features/guide/shots.ts on the made-up wedding of
 * ./seed.ts, in Hebrew and English, on a computer and on a phone, with a ring around what the step is
 * about. Writes public/guides-media/<shot>.<hash>.webp and src/features/guide/shots.json.
 *   npm run build && npm run guide-shots
 *   SHOTS=guests,budget npm run guide-shots     only these (the others stay)
 */
const OUT = 'public/guides-media';
const MANIFEST = 'src/features/guide/shots.json';
const STATE = 'tests/.artifacts/guide-shots';
const ONLY = process.env.SHOTS?.split(',').filter(Boolean);
const PORT = Number(process.env.PW_PORT || 3100);
const BASE = `http://127.0.0.1:${PORT}`;
/** the server without the official sending (playwright.guide.config.ts) */
const OWN = `http://127.0.0.1:${PORT + 1}`;

type Device = 'desktop' | 'phone';
type File = { src: string; width: number; height: number };
type Manifest = Record<string, Partial<Record<UiLocale, Partial<Record<Device, File>>>>>;

const DESKTOP = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.25 };

interface Ctx {
  page: Page;
  phone: boolean;
  locale: UiLocale;
  s: Seeded;
  /** a text of the app, by its key */
  t: (key: string, vars?: Record<string, string>) => string;
  go: (path: string) => Promise<void>;
  event: string;
  btn: (key: string) => Locator;
}
/** What to ring, if anything. */
type Take = (c: Ctx) => Promise<Locator | void>;
interface Plan {
  take: Take;
  /** default: both */
  on?: Device[];
  /** someone who isn't signed in: a visitor, a guest, the hall's computer */
  guest?: boolean;
  /** what the picture shows, when it isn't the whole window */
  only?: (c: Ctx) => Locator;
}

const first = (l: Locator) => l.filter({ visible: true }).first();

/** The editor of an event, one of its panels open. */
const panel =
  (tab: 'sections' | 'design' | 'settings', name: string, ring?: (c: Ctx) => Locator): Take =>
  async (c) => {
    await c.go(`${c.event}/edit`);
    if (c.phone) {
      const modes = c.page.getByRole('navigation', { name: c.t('editor.mobileTabs.label') });
      await modes.getByRole('button', { name: c.t('editor.mobileTabs.edit'), exact: true }).click();
    }
    const tabs = first(c.page.getByRole('tab', { name: c.t(`editor.rail.tabs.${tab}`) }));
    if (await tabs.isVisible().catch(() => false)) await tabs.click();
    const item = first(c.page.getByRole('button', { name: c.t(`editor.names.${name}`), exact: true }));
    await item.click();
    await c.page.waitForTimeout(900);
    const at = ring?.(c);
    if (at) await first(at).evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    // on a phone the list gives way to the panel; on a computer it stays beside it
    return at ?? (c.phone ? undefined : item);
  };

const PLANS: Partial<Record<ShotId, Plan>> = {
  signup: {
    guest: true,
    take: async (c) => {
      await c.go('/signup');
      return first(
        c.page.getByRole('link', { name: 'Google' }).or(c.page.getByRole('button', { name: 'Google' })),
      );
    },
  },
  'new-event': {
    take: async (c) => {
      await c.go('/app/invitations/new');
      await c.page.getByTestId('start-wizard').waitFor();
      return c.page.locator('[data-type="wedding"]');
    },
  },
  'event-details-wizard': {
    take: async (c) => {
      await c.go('/app/invitations/new');
      const w = c.page.getByTestId('start-wizard');
      await w.locator('[data-type="wedding"]').click();
      for (let i = 0; i < 3 && !(await w.locator('input[type=date]').isVisible()); i++) {
        await w.getByRole('button', { name: c.t('start.next'), exact: true }).click();
        await c.page.waitForTimeout(700);
      }
      const names = w.locator('input[type=text], input:not([type])');
      await names.nth(0).fill(c.locale === 'he' ? 'נועה' : 'Noa');
      await names.nth(1).fill(c.locale === 'he' ? 'איתי' : 'Itay');
      await w.locator('input[type=date]').fill('2027-06-17');
      await w.locator('input[type=number], input[inputmode=numeric]').first().fill('180');
    },
  },
  'event-home': {
    take: async (c) => {
      await c.go(c.event);
      return c.page.getByTestId('home-next');
    },
  },
  navigation: {
    take: async (c) => {
      await c.go(c.event);
      return first(c.page.getByTestId(c.phone ? 'event-bottom-bar' : 'event-sidebar'));
    },
  },
  'navigation-tool': {
    take: async (c) => {
      await c.go(c.phone ? c.event : `${c.event}/guests`);
      if (!c.phone) return c.page.getByTestId('event-sidebar').locator('[data-stage="invite"]');
      await c.page
        .getByTestId('event-bottom-bar')
        .getByRole('button', { name: c.t('workspace.nav.stagesShort.invite') })
        .click();
    },
  },
  help: {
    take: async (c) => {
      await c.go(c.phone ? '/app/invitations' : c.event);
      await first(
        c.phone
          ? c.page.getByRole('button', { name: c.t('shell.tabs.help'), exact: true })
          : c.page.locator('[data-tour="help"]'),
      ).click();
      await c.page.getByTestId('help-guide').waitFor();
    },
  },
  designs: {
    take: async (c) => {
      await c.go('/app/invitations/new?gallery=1');
      const skip = first(
        c.page
          .getByRole('button', { name: c.t('start.skip') })
          .or(c.page.getByRole('link', { name: c.t('start.skip') })),
      );
      if (await skip.isVisible().catch(() => false)) await skip.click();
      await first(c.page.getByRole('button', { name: c.t('gallery.animated') })).waitFor();
      await c.page.waitForTimeout(1500);
    },
  },
  'design-preview': {
    take: async (c) => {
      await PLANS.designs!.take(c);
      await first(c.page.getByRole('button', { name: c.locale === 'he' ? /סהר בורדו/ : /Bordeaux/ })).click();
      await c.page.getByRole('dialog').waitFor();
      await c.page.waitForTimeout(4000);
    },
  },
  editor: {
    take: async (c) => {
      await c.go(`${c.event}/edit`);
      if (c.phone)
        await c.page
          .getByRole('navigation', { name: c.t('editor.mobileTabs.label') })
          .getByRole('button', { name: c.t('editor.mobileTabs.preview'), exact: true })
          .click();
      await c.page.waitForTimeout(2500);
    },
  },
  'event-details': { take: panel('settings', 'event') },
  venue: { take: panel('sections', 'venues') },
  'add-section': {
    take: async (c) => {
      await c.go(`${c.event}/edit`);
      if (c.phone)
        await c.page
          .getByRole('navigation', { name: c.t('editor.mobileTabs.label') })
          .getByRole('button', { name: c.t('editor.mobileTabs.edit'), exact: true })
          .click();
      await first(c.page.getByRole('button', { name: c.t('editor.rail.addSection') })).click();
      await c.page.waitForTimeout(700);
      return first(c.page.getByRole('dialog', { name: c.t('editor.rail.addSectionTitle') }));
    },
  },
  opening: { take: panel('sections', 'cover') },
  music: { take: panel('design', 'music') },
  'hero-media': {
    take: panel('sections', 'hero', (c) =>
      first(c.page.locator('div:has(> input[type="file"]), label:has(input[type="file"])')),
    ),
  },
  colors: { take: panel('design', 'palette') },
  fonts: { take: panel('design', 'fonts') },
  languages: { take: panel('settings', 'languages') },
  gifts: { take: panel('sections', 'gifts') },
  'rsvp-form': {
    take: async (c) => {
      await panel('sections', 'rsvp')(c);
      await center(first(c.page.getByText(c.t('editor.f.rsvp.perAttendee'))));
    },
  },
  review: {
    take: async (c) => {
      await c.go(`${c.event}/edit`);
      await openMore(c, 'studio.review.button', 'review-button');
      await c.page.getByTestId('review-drawer').waitFor();
      const make = c.page.getByTestId('review-create');
      if (await make.isVisible().catch(() => false)) await make.click();
      await c.page.getByTestId('review-url').waitFor();
      return c.page.getByTestId('review-url');
    },
  },
  versions: {
    take: async (c) => {
      await c.go(`${c.event}/edit`);
      await openMore(c, 'editor.versions');
      await c.page.waitForTimeout(900);
    },
  },
  publish: {
    take: async (c) => {
      await c.go(`/app/invitations/${c.s.draftId}/edit`);
      await first(c.page.getByRole('button', { name: c.t('editor.publish'), exact: true })).click();
      await c.page.getByRole('dialog').waitFor();
      await c.page.waitForTimeout(1500);
    },
  },
  share: {
    take: async (c) => {
      await c.go(`${c.event}/share`);
    },
  },
  'event-menu': {
    take: async (c) => {
      await c.go('/app/invitations');
      await first(c.page.getByTestId('event-card').getByRole('button')).click();
      return first(c.page.getByRole('menu'));
    },
  },
  guests: {
    take: async (c) => {
      await c.go(`${c.event}/guests`);
      if (c.phone) await center(row(c, 1));
    },
  },
  'add-guests': {
    take: async (c) => {
      await c.go(`${c.event}/guests`);
      await c.page
        .getByTestId('guests-actions')
        .getByRole('button', { name: c.t('guests.actions.add') })
        .click();
      return first(c.page.getByRole('menu'));
    },
  },
  import: {
    take: async (c) => {
      await PLANS['add-guests']!.take(c);
      await c.page.getByRole('menuitem', { name: c.t('guests.actions.import') }).click();
      const he = c.locale === 'he';
      await c.page.getByTestId('guest-file').setInputFiles({
        name: he ? 'מוזמנים.xlsx' : 'guests.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: xlsx(
          he
            ? [
                ['שם מלא', 'טלפון', 'כמות', 'קבוצה'],
                ['משפחת ארז', '050-5552001', 4, 'צד הכלה'],
                ['שירה וגיא מלכה', '050-5552002', 2, 'חברים'],
                ['משפחת נבו', '050-5552003', 5, 'צד החתן'],
                [null, '050-5552004', 2, 'חברים'],
                ['תומר שגיא', '050-5552005', 1, 'עבודה'],
              ]
            : [
                ['Full name', 'Phone', 'Count', 'Group'],
                ['The Erez family', '050-5552001', 4, 'Bride’s side'],
                ['Shira & Guy Malka', '050-5552002', 2, 'Friends'],
                ['The Nevo family', '050-5552003', 5, 'Groom’s side'],
                [null, '050-5552004', 2, 'Friends'],
                ['Tomer Sagi', '050-5552005', 1, 'Work'],
              ],
        ),
      });
      await c.page.getByTestId('import-preview').waitFor();
      await c.page.waitForTimeout(500);
    },
  },
  'guest-menu': {
    take: async (c) => {
      await c.go(`${c.event}/guests`);
      const r = row(c, 2);
      await center(r);
      await first(r.getByRole('button', { name: new RegExp(c.t('guests.actions.more')) })).click();
      return first(c.page.getByRole('menu'));
    },
  },
  'guest-answer': {
    take: async (c) => {
      await c.go(`${c.event}/guests`);
      const r = row(c, 21);
      await center(r);
      await first(
        r.getByRole('button', { name: c.t('guests.answer.edit', { name: guestName(c.locale, 21) }) }),
      ).click();
      const d = c.page.getByTestId('answer-dialog');
      await d.getByRole('radio', { name: c.t('guests.answer.coming'), exact: true }).click();
      return d;
    },
  },
  'send-own': {
    take: async (c) => {
      await c.go(`${OWN}/app/invitations/${c.s.ownId}/guests`);
      const b = first(c.page.getByRole('button', { name: c.t('guests.own.cta') }));
      await center(b);
      return b;
    },
  },
  'send-queue': {
    take: async (c) => {
      await c.go(`${OWN}/app/invitations/${c.s.ownId}/guests`);
      await first(c.page.getByRole('button', { name: c.t('guests.own.cta') })).click();
      await c.page.getByRole('dialog').waitFor();
      await c.page.waitForTimeout(600);
      return first(
        c.page
          .getByRole('link', { name: c.t('guests.own.open') })
          .or(c.page.getByRole('button', { name: c.t('guests.own.open') })),
      );
    },
  },
  messages: {
    take: async (c) => {
      await c.go(`${c.event}/guests/whatsapp`);
      await c.page.waitForTimeout(800);
    },
  },
  'smart-schedule': {
    take: async (c) => {
      await c.go(`${c.event}/guests/whatsapp`);
      await c.page.getByRole('tab', { name: new RegExp(c.t('waMessages.tabs.smart')) }).click();
      const pick = c.page
        .locator('[data-preset="smart"]')
        .getByRole('button', { name: c.t('waMessages.smart.select') });
      await first(pick.or(c.page.getByTestId('schedule-stages'))).waitFor();
      if (await pick.isVisible().catch(() => false)) await pick.click();
      const stages = c.page.getByTestId('schedule-stages');
      await stages.waitFor();
      await top(stages);
    },
  },
  responses: { take: (c) => c.go(`${c.event}/responses`) },
  'guest-invitation': {
    on: ['phone'],
    guest: true,
    take: async (c) => {
      await invitation(c);
    },
  },
  'guest-rsvp': {
    on: ['phone'],
    guest: true,
    take: async (c) => {
      await invitation(c);
      const form = c.page.locator('.form').first();
      await top(form, 40);
      await c.page.waitForTimeout(1500);
      await form.locator('.opt').first().click();
      await c.page.waitForTimeout(900);
      await top(form, 20);
      await c.page.waitForTimeout(900);
    },
  },
  tasks: {
    take: async (c) => {
      await c.go(`${c.event}/plan/tasks`);
      if (c.phone) await top(c.page.getByPlaceholder(c.t('planning.tasks.add.placeholder')), 150);
    },
  },
  task: {
    take: async (c) => {
      await c.go(`${c.event}/plan/tasks`);
      await first(
        c.page.getByText(c.locale === 'he' ? 'לבחור שיר לכניסה לחופה' : 'Pick the song for walking'),
      ).click();
      await c.page.getByRole('dialog').waitFor();
      await c.page.waitForTimeout(700);
    },
  },
  budget: {
    take: async (c) => {
      await c.go(`${c.event}/plan/budget`);
      if (c.phone) await top(c.page.getByTestId('budget-hero'), 150);
    },
  },
  'budget-what-if': {
    take: async (c) => {
      await c.go(`${c.event}/plan/budget`);
      const w = c.page.getByTestId('budget-whatif');
      await center(w);
      await first(w.getByRole('button')).click();
      await c.page.waitForTimeout(700);
      await center(w);
      await c.page.waitForTimeout(300);
      return w;
    },
  },
  vendors: {
    take: async (c) => {
      await c.go(`${c.event}/plan/vendors`);
      if (c.phone) await top(c.page.getByTestId('vendors-groups'), 150);
    },
  },
  vendor: {
    take: async (c) => {
      await c.go(`${c.event}/plan/vendors`);
      await first(
        c.page
          .getByTestId(c.phone ? 'vendors-groups' : 'vendors-columns')
          .getByText(c.locale === 'he' ? 'סטודיו אור' : 'Or Studio', { exact: true }),
      ).click();
      await c.page.getByRole('dialog').waitFor();
      await c.page.waitForTimeout(700);
    },
  },
  ideas: {
    take: async (c) => {
      await c.go(`${c.event}/plan/ideas`);
      if (c.phone)
        await top(
          first(c.page.getByText(c.locale === 'he' ? 'רעיון לחופה' : 'An idea for the chuppah')),
          190,
        );
    },
  },
  seating: {
    take: async (c) => {
      await hall(c);
      if (c.phone) await center(c.page.getByTestId('seating-canvas'));
    },
  },
  'seating-family': {
    take: async (c) => {
      await hall(c);
      if (c.phone)
        await first(
          c.page
            .getByRole('tab', { name: c.t('seating.mobileTabs.guests') })
            .or(c.page.getByRole('radio', { name: c.t('seating.mobileTabs.guests') })),
        ).click();
      const unit = c.page.locator(`[data-unit-name="${guestName(c.locale, 16)}"]`);
      await center(unit);
      await first(
        unit.getByRole('button', { name: c.t('seating.guests.more', { name: guestName(c.locale, 16) }) }),
      ).click();
      await c.page.getByRole('menuitem', { name: c.t('seating.guests.settings') }).click();
      await c.page.getByTestId('unit-dialog').waitFor();
      await c.page.waitForTimeout(600);
    },
  },
  'auto-seat': {
    take: async (c) => {
      await hall(c);
      await first(c.page.getByTestId('auto-seat')).click();
      await c.page.getByTestId('auto-dialog').waitFor();
      await c.page.waitForTimeout(600);
      return first(c.page.getByTestId('run-auto'));
    },
  },
  'seating-print': {
    on: ['desktop'],
    take: async (c) => {
      await c.go(`${c.event}/seating/print`);
      await c.page.waitForTimeout(1200);
      return c.page.getByTestId('print-now');
    },
  },
  'send-table': {
    take: async (c) => {
      await hall(c);
      await first(c.page.getByTestId('seating-notices')).click();
      await c.page.getByTestId('notices-dialog').waitFor();
      await c.page.waitForTimeout(900);
    },
  },
  'table-cards': {
    on: ['desktop'],
    take: async (c) => {
      await c.go(`${c.event}/seating/cards`);
      await c.page.waitForTimeout(1200);
      return c.page.getByTestId('cards-print');
    },
  },
  'event-day': {
    take: async (c) => {
      await c.go(`${c.event}/live`);
      if (c.phone) await top(c.page.getByTestId('live-hall'), 150);
    },
  },
  'check-in': {
    on: ['phone'],
    take: async (c) => {
      await c.go(`${c.event}/live`);
      const url = await c.page.getByTestId('station-link').inputValue();
      await c.go(`${url}&lang=${c.locale}`);
      await c.page.getByTestId('station').waitFor();
      await c.page.getByTestId('station-search').fill(
        guestName(c.locale, 7)
          .replace(/^(משפחת|The) /, '')
          .replace(/ family$/, ''),
      );
      await c.page.getByTestId('station-results').waitFor();
      await c.page.waitForTimeout(600);
    },
  },
  gallery: {
    take: async (c) => {
      await c.go(`${c.event}/gallery`);
      await c.page.waitForTimeout(1200);
      if (c.phone) await top(c.page.getByTestId('gallery-sections'), 150);
    },
  },
  'gallery-settings': {
    take: async (c) => {
      await c.go(`${c.event}/gallery?view=settings`);
      await c.page.waitForTimeout(900);
      await top(c.page.getByTestId('gallery-settings'), 90);
    },
  },
  'guest-gallery': {
    on: ['phone'],
    guest: true,
    take: async (c) => {
      await c.page.addInitScript(() => localStorage.setItem('badook-gallery:asked', '1'));
      await c.go(`${c.s.uploadUrl}&lang=${c.locale}`);
      await first(c.page.getByTestId('gallery-posts')).waitFor();
      await c.page.waitForTimeout(2000);
    },
  },
  'hall-screen': {
    on: ['desktop'],
    take: async (c) => {
      await c.go(`${c.event}/gallery`);
      const href = await c.page.getByTestId('gallery-projector-open').getAttribute('href');
      await c.go(href!);
      await c.page.getByTestId('projector').waitFor();
      await c.page.waitForTimeout(6000);
    },
  },
  album: {
    take: async (c) => {
      await c.go(`${c.event}/gallery?view=extras`);
      const open = c.page.getByTestId('album-card').getByRole('button', { name: c.t('album.card.openNow') });
      await c.page.getByTestId('album-card').waitFor();
      await c.page.waitForTimeout(800);
      if (await open.isVisible().catch(() => false)) {
        await open.click();
        await c.page.waitForTimeout(1200);
      }
      await c.go(`${c.event}/gallery/album`);
      const url = await c.page.getByTestId('album-link-url').inputValue();
      await c.go(`${url}&lang=${c.locale}`);
      await c.page.waitForTimeout(2500);
      await c.page.mouse.move(200, 400);
      await c.page.evaluate(() => window.scrollTo({ top: innerHeight * 1.05, behavior: 'instant' }));
      await c.page.waitForTimeout(2500);
    },
  },
  film: {
    take: async (c) => {
      await c.go(`${c.event}/gallery/film`);
      await c.page.getByTestId('film-studio').waitFor();
      await c.page.waitForTimeout(3500);
      return first(c.page.getByTestId('film-make-button'));
    },
  },
  insights: { take: (c) => c.go(`${c.event}/insights`) },
  account: {
    take: async (c) => {
      await c.go('/app/account');
      await c.page.getByLabel(c.t('accountPage.fullName')).fill(c.locale === 'he' ? 'נועה לוי' : 'Noa Levi');
    },
  },
  settings: { take: (c) => c.go(`${c.event}/settings`) },
  ticket: {
    take: async (c) => {
      await c.go('/app/support/new');
      await c.page.getByTestId('ticket-form').waitFor();
    },
  },
};

const row = (c: Ctx, i: number) =>
  c.page
    .locator('[data-guest-row]')
    .filter({ hasText: guestName(c.locale, i), visible: true })
    .first();
const center = (l: Locator) =>
  l.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
/** Scrolls its top edge to `gap` px below the window's. */
const top = (l: Locator, gap = 80) =>
  l.evaluate(
    (el, g) => window.scrollBy({ top: el.getBoundingClientRect().top - g, behavior: 'instant' }),
    gap,
  );

/** A button of the editor's top bar: there itself, or in the "more" menu when there is no room for it. */
async function openMore(c: Ctx, key: string, testid?: string) {
  const own = testid
    ? c.page.getByTestId(testid)
    : c.page.getByRole('button', { name: c.t(key), exact: true });
  await c.page.waitForTimeout(800);
  if (
    await first(own)
      .isVisible()
      .catch(() => false)
  )
    return first(own).click();
  await c.page
    .getByRole('banner')
    .getByRole('button', { name: c.t('editor.moreActions') })
    .click();
  await c.page.getByRole('menuitem', { name: new RegExp(c.t(key)) }).click();
}

async function invitation(c: Ctx) {
  await c.go(`/i/${c.s.slug}/${c.locale}?g=${c.s.token}`);
  await c.page.waitForTimeout(1500);
  const cover = c.page.locator('.cover-tap');
  if (await cover.isVisible().catch(() => false)) await cover.click();
  await expect(c.page.locator('.cover')).toHaveCount(0, { timeout: 15_000 });
  await c.page.waitForTimeout(2500);
}

async function hall(c: Ctx) {
  await c.go(`${c.event}/seating`);
  await c.page.getByTestId('seating-canvas').waitFor({ state: 'attached' });
  await c.page.waitForTimeout(1200);
}

// ─── taking them ─────────────────────────────────────────────────────────────────────────────────

const QUIET = `
  .a11y-launcher, .support-launcher, [data-testid="cookie-banner"] { display: none !important }
  * { caret-color: transparent !important }
`;

async function ring(page: Page, target: Locator) {
  const b = await first(target).boundingBox();
  if (!b) throw new Error('nothing to ring');
  await page.evaluate((r) => {
    const el = document.createElement('div');
    const pad = 5;
    const [x, y] = [Math.max(3, r.x - pad), Math.max(3, r.y - pad)];
    Object.assign(el.style, {
      position: 'fixed',
      left: `${x}px`,
      top: `${y}px`,
      width: `${Math.min(innerWidth - 3, r.x + r.width + pad) - x}px`,
      height: `${Math.min(innerHeight - 3, r.y + r.height + pad) - y}px`,
      border: '3px solid #e0245e',
      borderRadius: '14px',
      boxShadow: '0 0 0 4px rgba(224,36,94,.2)',
      zIndex: '2147483647',
      pointerEvents: 'none',
    });
    document.documentElement.append(el);
  }, b);
}

async function save(id: ShotId, locale: UiLocale, device: Device, png: Buffer): Promise<File> {
  const { data, info } = await sharp(png)
    .resize({ width: device === 'phone' ? 640 : 1440, withoutEnlargement: true })
    .webp({ quality: 76, effort: 6, smartSubsample: true })
    .toBuffer({ resolveWithObject: true });
  const hash = createHash('sha256').update(data).digest('hex').slice(0, 10);
  const name = `${id}-${locale}-${device}.${hash}.webp`;
  mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT))
    if (f.startsWith(`${id}-${locale}-${device}.`) && f !== name) rmSync(`${OUT}/${f}`);
  writeFileSync(`${OUT}/${name}`, data);
  return { src: `/guides-media/${name}`, width: info.width, height: info.height };
}

async function remember(id: ShotId, locale: UiLocale, device: Device, file: File) {
  // the languages and sizes may run side by side: one writes the list at a time
  const lock = `${STATE}/lock`;
  for (let i = 0; i < 100; i++)
    try {
      mkdirSync(lock);
      break;
    } catch {
      await new Promise((done) => setTimeout(done, 50));
    }
  const all = JSON.parse(readFileSync(MANIFEST, 'utf8')) as Manifest;
  ((all[id] ??= {})[locale] ??= {})[device] = file;
  const sorted = Object.fromEntries(SHOT_IDS.filter((k) => all[k]).map((k) => [k, all[k]]));
  writeFileSync(MANIFEST, `${JSON.stringify(sorted, null, 2)}\n`);
  rmSync(lock, { recursive: true, force: true });
}

async function context(browser: Browser, locale: UiLocale, device: Device, signedIn?: string) {
  const ctx: BrowserContext = await browser.newContext({
    ...(device === 'phone' ? PHONE : DESKTOP),
    locale: locale === 'he' ? 'he-IL' : 'en-US',
    timezoneId: 'Asia/Jerusalem',
    ...(signedIn ? { storageState: signedIn } : {}),
  });
  await ctx.addCookies([{ name: 'ui_lang', value: locale, url: BASE }]);
  await stubExternalMedia(ctx);
  return ctx;
}

for (const locale of ['he', 'en'] as const) {
  const stateFile = `${STATE}/${locale}.json`;
  const login = `${STATE}/${locale}-login.json`;

  test(`the made-up wedding (${locale})`, async ({ browser }) => {
    test.setTimeout(300_000);
    if (existsSync(stateFile)) {
      const s = JSON.parse(readFileSync(stateFile, 'utf8')) as Seeded;
      if ((await sql('select 1 from invitations where id = $1', [s.id])).length) return;
    }
    mkdirSync(STATE, { recursive: true });
    const ctx = await context(browser, locale, 'desktop');
    const page = await ctx.newPage();
    const s = await seed(page, locale);
    // a first visit's extras (the short tour, the seating video's card) seen and closed
    await page.goto(`/app/invitations/${s.id}`);
    await hydrated(page);
    await page.evaluate(() => localStorage.setItem('seating:learn-card', '0'));
    const tour = page.getByTestId('tour');
    await tour.waitFor({ timeout: 6000 }).catch(() => undefined);
    if (await tour.isVisible().catch(() => false)) {
      await tour
        .getByRole('button', { name: dictFor(locale).tour.skip })
        .first()
        .click();
      await page.waitForTimeout(800);
    }
    await ctx.storageState({ path: login });
    writeFileSync(stateFile, JSON.stringify(s));
    await ctx.close();
  });

  for (const device of ['desktop', 'phone'] as const)
    test(`${locale}, ${device}`, async ({ browser }) => {
      test.setTimeout(1_800_000);
      const s = JSON.parse(readFileSync(stateFile, 'utf8')) as Seeded;
      const dict = dictFor(locale) as unknown as Record<string, unknown>;
      const t: Ctx['t'] = (key, vars = {}) => {
        const v = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], dict);
        if (typeof v !== 'string') throw new Error(`no such text: ${key}`);
        return v.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');
      };
      const failed: string[] = [];
      for (const id of SHOT_IDS) {
        const plan = PLANS[id];
        if (!plan) {
          failed.push(`${id}: no plan`);
          continue;
        }
        if ((ONLY && !ONLY.includes(id)) || (plan.on && !plan.on.includes(device))) continue;
        const ctx = await context(browser, locale, device, plan.guest ? undefined : login);
        const page = await ctx.newPage();
        page.setDefaultTimeout(12_000);
        try {
          const c: Ctx = {
            page,
            phone: device === 'phone',
            locale,
            s,
            t,
            event: `/app/invitations/${s.id}`,
            btn: (key) => first(page.getByRole('button', { name: t(key), exact: true })),
            go: async (path) => {
              await page.goto(path.startsWith('http') ? path : `${BASE}${path}`);
              await page.addStyleTag({ content: QUIET });
              await hydrated(page).catch(() => undefined);
              await page.evaluate(() => document.fonts.ready);
              await page.waitForTimeout(500);
            },
          };
          const target = await plan.take(c);
          await page.waitForTimeout(400);
          if (target) await ring(page, target);
          await page.evaluate(
            ([email, slug]) => {
              // the local stack's address, sign-up address and made-up link, as they read on the real site
              const real = (v: string) =>
                v
                  .replace(/https?:\/\/127\.0\.0\.1:\d+/g, 'https://rsvp.badooks.com')
                  .replace(/127\.0\.0\.1(:\d+)?/g, 'rsvp.badooks.com')
                  .replaceAll(email!, 'noa@example.com')
                  .replaceAll(slug!, 'example-noa-itay');
              const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
              while (walk.nextNode()) {
                const v = walk.currentNode.nodeValue ?? '';
                if (real(v) !== v) walk.currentNode.nodeValue = real(v);
              }
              for (const el of document.querySelectorAll<HTMLInputElement>('input, textarea'))
                if (real(el.value) !== el.value) el.value = real(el.value);
            },
            [s.email, s.slug],
          );
          const png = await page.screenshot({ animations: 'allow' });
          await remember(id, locale, device, await save(id, locale, device, png));
        } catch (e) {
          failed.push(`${id}: ${String(e).split('\n').slice(0, 4).join(' | ').slice(0, 400)}`);
          await page
            .screenshot({ path: `${STATE}/failed-${id}-${locale}-${device}.png` })
            .catch(() => undefined);
        }
        await ctx.close();
      }
      expect(failed, failed.join('\n')).toEqual([]);
    });
}
