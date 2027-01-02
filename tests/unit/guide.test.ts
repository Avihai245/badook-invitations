/// <reference types="vite/client" />
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GUIDE_ARTICLES, GUIDE_FAQ } from '@/features/guide/articles';
import { FREE_RSVP_WORDS, guideFor } from '@/features/guide/free-rsvp';
import { GUIDE_SCREEN_ARTICLE, GUIDE_SLUGS } from '@/features/guide/catalog';
import { GO_NAMES } from '@/features/guide/go';
import {
  articlesFor,
  guideAsText,
  guideContents,
  guidesFor,
  searchFaq,
  searchGuide,
} from '@/features/guide/search';
import { SHOT_IDS, shotFiles } from '@/features/guide/shots';
import { GUIDE_SECTIONS } from '@/features/guide/types';
import { NAV_PATHS, type NavKey } from '@/features/invitations/app/workspace/stages';
import { resolveSupportPath } from '@/features/support/pages';

/** Every dictionary of the app, by language: the host's screens and the guests'. */
const HE = import.meta.glob('../../src/lib/i18n/*.he.ts', { eager: true });
const EN = import.meta.glob('../../src/lib/i18n/*.en.ts', { eager: true });

/** Quoted in the guides, but not a button: what a host may write, or a screen of another service. */
const EXAMPLES = new Set<string>([
  'חתונה של דנה ויואב, 17.6, 19:30, גני הדר',
  'Dana and Yoav’s wedding, June 17, 19:30, Hadar Gardens',
  'מה לובשים',
  'what do we wear',
  'where do we park',
  'תשנה את הצבע לבורדו ותוסיף את משפחת כהן, 4 אנשים',
  'change the color to burgundy and add the Cohen family, 4 people',
  'תחזיר כמו שהיה',
  'מגיעים: 40 (3 מהקישור הכללי)',
  'Coming: 40 (3 from the general link)',
  'איך אני מאשר?',
  'how do I confirm?',
  'סבתא ליד הבמה, החברים מהצבא ביחד, דוד משה לא עם דודה רחל',
  'grandma near the stage, the army friends together, uncle Moshe not with aunt Rachel',
  'להעביר את משפחת כהן לשולחן 4',
  'move the Cohen family to table 4',
  'us with the couple on a tropical beach',
]);

describe('the written guide (UX report §4.4)', () => {
  const slugs = new Set(GUIDE_ARTICLES.map((a) => a.slug));
  it('has unique slugs, links only to articles that exist, and 3–6 steps each, in both languages', () => {
    expect(slugs.size).toBe(GUIDE_ARTICLES.length);
    for (const a of GUIDE_ARTICLES) {
      expect(GUIDE_SECTIONS).toContain(a.section);
      expect(a.steps.length, a.slug).toBeGreaterThanOrEqual(3);
      expect(a.steps.length, a.slug).toBeLessThanOrEqual(6);
      for (const s of [a.title, a.what, a.why, ...a.steps]) {
        expect(s.he.trim(), a.slug).not.toBe('');
        expect(s.en.trim(), a.slug).not.toBe('');
      }
      for (const n of a.next) expect(slugs.has(n), `${a.slug} → ${n}`).toBe(true);
    }
    for (const f of GUIDE_FAQ) if (f.more) expect(slugs.has(f.more), f.more).toBe(true);
  });
  it('has a catalog (the slugs and each screen’s article, on every page) in step with the articles', () => {
    expect([...GUIDE_SLUGS]).toEqual(GUIDE_ARTICLES.map((a) => a.slug));
    for (const key of Object.keys(NAV_PATHS) as NavKey[])
      expect(GUIDE_SCREEN_ARTICLE[key], key).toBe(articlesFor(GUIDE_ARTICLES, key)[0]?.slug);
  });

  it('covers every feature the report lists', () => {
    for (const slug of [
      'quick-start',
      'create-invitation',
      'design-from-photos',
      'publish-and-share',
      'import-guests',
      'personal-links',
      'whatsapp-sending',
      'rsvp-and-notifications',
      'budget-gauge',
      'tasks',
      'vendors',
      'seating',
      'send-table',
      'event-day',
      'live-gallery',
      'hall-screen',
      'moments-film',
      'insights-privacy',
      'plans-billing',
    ])
      expect(slugs.has(slug), slug).toBe(true);
  });
  it('finds articles in either language and by the screen they explain', () => {
    expect(searchGuide(GUIDE_ARTICLES, 'אקסל')[0]?.article.slug).toBe('import-guests');
    expect(searchGuide(GUIDE_ARTICLES, 'budget gauge')[0]?.article.slug).toBe('budget-gauge');
    expect(searchGuide(GUIDE_ARTICLES, 'zzzz-nothing')).toEqual([]);
    expect(articlesFor(GUIDE_ARTICLES, 'budget').map((a) => a.slug)).toContain('budget-gauge');
  });
  it('finds articles by the words hosts ask with: no "how do I", prefixes, other words for the same thing', () => {
    const top = (q: string, n = 3) =>
      searchGuide(GUIDE_ARTICLES, q)
        .slice(0, n)
        .map((h) => h.article.slug);
    // the seating, however it's asked for
    expect(top('איך אני מסדר שולחנות', 1)).toEqual(['seating']);
    expect(top('להושיב', 1)).toEqual(['seating']);
    expect(top('הושבה', 1)).toEqual(['seating']);
    expect(top('איך מושיבים', 1)).toEqual(['seating']);
    expect(top('שולחן')).toContain('seating');
    expect(top('how do i seat my guests')).toContain('seating');
    // sending and the replies
    expect(top('איך אני שולח את ההזמנה בוואטסאפ', 1)).toEqual(['whatsapp-sending']);
    expect(top('לשלוח', 1)).toEqual(['whatsapp-sending']);
    expect(top('מי אישר הגעה', 1)).toEqual(['rsvp-and-notifications']);
    expect(top('אישורים', 1)).toEqual(['rsvp-and-notifications']);
    expect(top('RSVP', 1)).toEqual(['rsvp-and-notifications']);
    // a Hebrew prefix doesn't hide the word, and a word the guide doesn't have still finds nothing
    expect(top('בתקציב', 1)).toEqual(['budget-gauge']);
    expect(top('להושיב zzzz-nothing')).toEqual([]);
    // only words that say nothing: searched as typed (the search runs while typing)
    expect(searchGuide(GUIDE_ARTICLES, 'איך').length).toBeGreaterThan(0);
    // the questions and answers, the same way
    expect(searchFaq(GUIDE_FAQ, 'איך אני מסדר שולחנות').length).toBeGreaterThan(0);
    expect(searchFaq(GUIDE_FAQ, 'zzzz-nothing')).toEqual([]);
  });
  it('is the assistant’s knowledge too, and its links resolve', () => {
    expect(guideAsText(GUIDE_ARTICLES, 'he')).toContain('(/guides/budget-gauge)');
    expect(guideAsText(GUIDE_ARTICLES, 'en')).toContain('(/en/guides/budget-gauge)');
    const contents = guideContents(GUIDE_ARTICLES, GUIDE_FAQ, 'he');
    for (const slug of GUIDE_SLUGS) expect(contents).toContain(`](/guides/${slug})`);
    expect(resolveSupportPath('/guides/budget-gauge', null)).toBe('/guides/budget-gauge');
    expect(resolveSupportPath('/en/guides/budget-gauge', null)).toBe('/en/guides/budget-gauge');
    // where the guides used to be (a saved chat)
    expect(resolveSupportPath('/app/guide/budget-gauge', null)).toBe('/guides/budget-gauge');
    expect(resolveSupportPath('/guides/not-an-article', null)).toBeNull();
  });
  it('gives the assistant the guide that answers a whole question, and none for small talk', () => {
    const first = (q: string) => guidesFor(GUIDE_ARTICLES, q)[0]?.slug;
    expect(first('איך מעלים רשימת מוזמנים מאקסל?')).toBe('import-guests');
    expect(first('איך אני מבטל את המנוי שלי?')).toBe('cancel-plan');
    expect(first('שכחתי סיסמה')).toBe('fix-sign-in');
    expect(first('איך מוסיפים מוזיקה להזמנה')).toBe('opening-music');
    expect(first('how do I add a song')).toBe('opening-music');
    expect(first('איך שולחים תזכורת למי שלא ענה')).toBe('whatsapp-messages');
    expect(first('תודה רבה!')).not.toBe('fix-sign-in');
    expect(guidesFor(GUIDE_ARTICLES, 'zzzz')).toEqual([]);
  });
  it('has the thirty common questions, each with its guide', () => {
    expect(GUIDE_FAQ).toHaveLength(30);
    expect(new Set(GUIDE_FAQ.map((f) => f.q.he)).size).toBe(30);
    for (const f of GUIDE_FAQ) expect(f.more && slugs.has(f.more), f.q.en).toBe(true);
  });
  it('links only to guides and screens that exist, and never from a guide to itself', () => {
    for (const a of GUIDE_ARTICLES) {
      for (const s of [...a.steps, ...(a.tips ?? [])]) {
        if (s.see) expect(slugs.has(s.see) && s.see !== a.slug, `${a.slug} → ${s.see}`).toBe(true);
        if (s.go) expect(GO_NAMES[s.go], `${a.slug}: ${s.go}`).toBeTruthy();
      }
      expect(a.next, a.slug).not.toContain(a.slug);
      // the page's "do it in the app" button has somewhere to lead
      expect(a.go ?? a.screens?.[0], a.slug).toBeTruthy();
    }
  });
  it('writes the app’s own button names: every quoted label is in the app’s dictionaries', () => {
    const plain = (x: string) =>
      x
        .replace(/[״׳"'’“”]/g, '')
        .replace(/[־-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const collect = (node: unknown, out: string[]) => {
      if (typeof node === 'string') out.push(plain(node));
      else if (node && typeof node === 'object') for (const v of Object.values(node)) collect(v, out);
      return out;
    };
    const missing: string[] = [];
    for (const [locale, quote] of [
      ['he', /"([^"]+)"/g],
      ['en', /“([^”]+)”/g],
    ] as const) {
      const words = collect(locale === 'he' ? HE : EN, []);
      const all = `\n${words.join('\n')}\n`;
      const texts = [
        ...GUIDE_ARTICLES.flatMap((a) =>
          [a.what, a.why, ...a.steps, ...(a.tips ?? [])].map((x) => [a.slug, x[locale]] as const),
        ),
        ...GUIDE_FAQ.map((f) => [`faq ${f.q.en}`, f.a[locale]] as const),
      ];
      for (const [where, text] of texts)
        for (const m of text.matchAll(quote)) {
          const label = plain(m[1]!);
          // "+2 ביקשו", "שליחה ל-N": a number in the app's text is a placeholder
          const pattern = label
            .split(/(?:\bN\b|\d+)/)
            .map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .join('(?:\\{\\w+\\}|\\d+)');
          if (!all.includes(label) && !new RegExp(pattern).test(all) && !EXAMPLES.has(m[1]!))
            missing.push(`${where}: ${m[0]}`);
        }
    }
    expect(missing).toEqual([]);
  });
});

describe('the guide’s screenshots', () => {
  it('each one is there in both languages, is used, and its file exists', () => {
    const used = new Set(GUIDE_ARTICLES.flatMap((a) => [a.shot, ...a.steps.map((x) => x.shot)]));
    // missing: `npm run build && SHOTS=<id> npm run guide-shots`
    expect(SHOT_IDS.filter((id) => !used.has(id))).toEqual([]);
    for (const id of SHOT_IDS)
      for (const locale of ['he', 'en'] as const) {
        const files = Object.values(shotFiles(id, locale) ?? {});
        expect(files.length, `${id} (${locale})`).toBeGreaterThan(0);
        for (const f of files) expect(existsSync(`public${f.src}`), f.src).toBe(true);
      }
  });
});

describe('the guide where the free plan has the replies (INVITES_FREE_RSVP)', () => {
  const words = (g: ReturnType<typeof guideFor>, locale: 'he' | 'en') =>
    [
      ...g.articles.flatMap((a) => [a.what, a.why, ...a.steps, ...(a.tips ?? [])]),
      ...g.faq.map((f) => f.a),
    ].map((t) => t[locale]);

  it('is the written one while it is off, and says so in both languages while it is on', () => {
    expect(guideFor(false).articles).toBe(GUIDE_ARTICLES);
    for (const locale of ['he', 'en'] as const) {
      const off = words(guideFor(false), locale).join('\n');
      const on = words(guideFor(true), locale);
      // a sentence that changed in the articles: change it in free-rsvp.ts too
      for (const [from, to] of FREE_RSVP_WORDS) {
        expect(off).toContain(from[locale]);
        expect(on.join('\n')).not.toContain(from[locale]);
        expect(on.join('\n')).toContain(to[locale]);
      }
      // and nothing else still says the replies are a paid plan's
      const paid = on
        .flatMap((t) => t.split(/(?<=[.!?])\s/))
        .filter((t) => /אישורי? ה?הגעה|RSVP/.test(t) && /\bPro\b|בתשלום|paid|upgrade/.test(t));
      expect(paid).toEqual([]);
    }
  });

  it('the articles about the replies lose their plan; the others, their links and pictures keep', () => {
    const plan = (on: boolean, slug: string) => guideFor(on).articles.find((a) => a.slug === slug)?.plan;
    expect(plan(false, 'rsvp-and-notifications')).toBe('pro');
    expect(plan(true, 'rsvp-and-notifications')).toBeUndefined();
    expect(plan(true, 'rsvp-form')).toBeUndefined();
    expect(plan(true, 'seating')).toBe('pro');
    const tips = (on: boolean) =>
      guideFor(on).articles.flatMap((a) => (a.tips ?? []).map((t) => [t.see, t.go, t.shot]));
    expect(tips(true)).toEqual(tips(false));
  });
});
