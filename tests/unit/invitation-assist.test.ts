import { describe, expect, it, vi } from 'vitest';
import {
  EDIT_PROMPT,
  EDIT_SCHEMA,
  MAX_OPS,
  applyEdits,
  editDigest,
  editFields,
  tidyEdits,
  type EditAnswer,
  type EditContext,
  type EditOp,
} from '@/features/invitations/assist/edits';
import { ASSIST_TEXT_MAX } from '@/features/invitations/assist/limits';
import {
  DIGEST_MAX,
  editInWords,
  type AssistAi,
  type AssistDeps,
} from '@/features/invitations/assist/server';
import { InvitationDocumentSchema } from '@/features/invitations/contracts/schemas';
import type { InvitationDocument, Section } from '@/features/invitations/contracts/types';
import { validateDocument } from '@/features/invitations/contracts/validate';
import { TEMPLATES } from '@/features/invitations/templates/registry';
import { seedDocument } from '@/features/invitations/templates/seed-document';

vi.mock('server-only', () => ({}));

// "Change the invitation in words" (src/features/invitations/assist): what the model is shown of the
// invitation, its answer made safe, what it does to the document — each change kept only when the
// document is still a valid one — and the route's gates.

const ID = '11111111-1111-4111-8111-111111111111';
const OWNER = '22222222-2222-4222-8222-222222222222';

const entry = TEMPLATES.get('sahar-bordeaux')!;
const ctx: EditContext = { template: entry.manifest, defaults: entry.defaults, liveGallery: false };
const seed = (
  locales: ('he' | 'en')[] = ['he'],
  eventType: InvitationDocument['eventType'] = 'wedding',
): InvitationDocument =>
  seedDocument(entry.manifest, entry.defaults, {
    eventType,
    locales,
    defaultLocale: 'he',
    hosts: { primary: { he: 'נועה', en: 'Noa' }, secondary: { he: 'איתי', en: 'Itay' } },
    date: '2027-06-17',
    startTime: '19:30',
    endTime: '01:00',
    timezone: 'Asia/Jerusalem',
  });

const answer = (...ops: EditOp[]): EditAnswer => ({ ops, unclear: [], reply: '' });
const set = (path: string, value: string | number | boolean | null): EditOp => ({
  op: 'set',
  path,
  value,
  note: 'n',
});
const section = <T extends Section['type']>(doc: InvitationDocument, id: string) =>
  doc.sections.find((s) => s.id === id) as Extract<Section, { type: T }>;
const valid = (doc: InvitationDocument) => InvitationDocumentSchema.safeParse(doc).success;

describe('what the model is shown (editFields / editDigest)', () => {
  const doc = seed();
  const fields = editFields(doc, 'he');

  it('lists the texts with their value in the language being edited and their longest length', () => {
    expect(fields.get('sections.@hero.data.eyebrow')).toMatchObject({
      kind: 'text',
      value: 'אנחנו מתחתנים',
      max: 40,
    });
    expect(fields.get('event.startTime')).toMatchObject({ kind: 'time', value: '19:30' });
    expect(fields.get('event.rsvpDeadline')).toMatchObject({ kind: 'date', nullable: true });
    expect(fields.get('sections.@timeline.data.items.@t1.icon')?.options).toContain('glass');
  });

  it('never lists the link, identities, media, the design internals or what the plan decides', () => {
    const paths = [...fields.keys()];
    for (const bad of [/^share/, /^slug/, /^theme/, /^templateId/, /^locales/, /\.id$/, /\.type$/])
      expect(paths.filter((p) => bad.test(p))).toEqual([]);
    for (const key of ['media', 'images', 'trackId', 'geo', 'mapsQuery', 'layout', 'animation', 'showCredit'])
      expect(paths.filter((p) => p.split('.').includes(key))).toEqual([]);
    // the opening and the closing can't be hidden
    expect(fields.has('sections.@hero.enabled')).toBe(false);
    expect(fields.has('sections.@footer.enabled')).toBe(false);
    expect(fields.has('sections.@story.enabled')).toBe(true);
    // the music is chosen in its own panel
    expect(paths.filter((p) => p.startsWith('music'))).toEqual([]);
  });

  it('offers a second host only where the event has two, and no opening looks without the plan for them', () => {
    expect(fields.has('hosts.secondary')).toBe(true);
    const one = editFields(seed(['he'], 'bar_mitzvah'), 'he');
    expect(one.has('hosts.primary')).toBe(true);
    expect(one.has('hosts.secondary')).toBe(false);
    expect(one.has('hosts.joiner')).toBe(false);
    const plain = [...editFields(doc, 'he', { cinematic: false }).keys()];
    expect(plain.filter((p) => p.split('.').includes('opening'))).toEqual([]);
  });

  it('gives a number its range', () => {
    const adults = [...fields.values()].find((f) => f.path.endsWith('maxAdults'));
    if (adults) expect(adults).toMatchObject({ kind: 'number', min: 1, max: 10 });
  });

  it('describes the sections, what can be added (with the id it will get), the colours and the fonts', () => {
    const d = editDigest(doc, ctx, 'he');
    expect(d.sections[0]).toEqual({ id: 'hero', kind: 'hero', shown: true, fixed: true });
    expect(d.sections.find((s) => s.id === 'story')).toMatchObject({ kind: 'story', shown: true });
    expect(d.sections.find((s) => s.id === 'story')?.title).toBeTruthy();
    expect(d.sections.find((s) => s.id === 'faq')).toMatchObject({
      list: 'sections.@faq.data.items',
      item: ['q', 'a'],
    });
    // a section to add comes with the id it will get and what of it can be set in the same answer
    expect(d.canAdd.find((c) => c.kind === 'quote')).toEqual({
      kind: 'quote',
      id: 'quote',
      fields: ['enabled', 'data.text', 'data.attribution'],
    });
    expect(d.canAdd.find((c) => c.kind === 'story')?.id).toBe('story-2');
    // a section there can be only one of, and one this event doesn't have, are not offered
    expect(d.canAdd.some((c) => c.kind === 'rsvp')).toBe(false);
    expect(d.canAdd.some((c) => c.kind === 'live_gallery')).toBe(false);
    expect(Object.keys(d.colours).sort()).toEqual([...entry.manifest.tokens.editablePaletteKeys].sort());
    expect(d.fonts).toContain(d.font);
    expect(d.fields.every((f) => !('at' in f))).toBe(true);
    // what a new colour has to stay readable against
    expect(d.contrast).toContainEqual(['accentInk', 'accent']);
    expect(d.fixedColours).toMatchObject({ accentInk: '#FFFFFF' });
    expect(d.otherLanguages).toEqual([]);
    expect(editDigest(seed(['he', 'en']), ctx, 'he').otherLanguages).toEqual(['en']);
    // the schedule's icons are listed once, not on every item
    expect(d.icons).toContain('glass');
    expect(d.fields.find((f) => f.path === 'sections.@timeline.data.items.@t1.icon')).not.toHaveProperty(
      'options',
    );
  });

  it('the prompt and the schema name every change the answer may carry', () => {
    expect(EDIT_PROMPT.startsWith('You edit a digital invitation')).toBe(true);
    const keys = Object.keys((EDIT_SCHEMA as { properties: object }).properties);
    for (const key of keys) expect(EDIT_PROMPT).toContain(`"${key}"`);
    expect(JSON.stringify(EDIT_SCHEMA)).not.toMatch(/"(maxLength|minLength|maximum|minimum|maxItems)"/);
  });
});

describe('the answer made safe (tidyEdits)', () => {
  it('is null for anything that is not an answer, or that changes nothing', () => {
    expect(tidyEdits(null)).toBeNull();
    expect(tidyEdits('do it')).toBeNull();
    expect(tidyEdits({})).toBeNull();
    expect(tidyEdits({ set: [{ path: '../../etc', value: 'x' }] })).toBeNull();
    expect(tidyEdits({ set: [{ path: 'event.date', value: { $ne: 1 } }] })).toBeNull();
  });

  it('keeps what is well formed, in the order the changes are made, and drops the rest', () => {
    const a = tidyEdits({
      font: 'modern-serif',
      colours: [
        { key: 'accent', value: '#112233', note: 'כהה יותר' },
        { key: 'bg', value: 'red' },
      ],
      set: [
        { path: 'sections.@story.data.title', value: 'שלום', note: 'כותרת' },
        { path: 'event.startTime', value: 20 },
        { path: 7, value: 'x' },
      ],
      add_items: [
        {
          list: 'sections.@faq.data.items',
          replace: true,
          items: [
            [
              { key: 'q', value: ' יש חניה? ' },
              { key: 'a', value: 'כן' },
              { key: 'bad key!', value: 'x' },
            ],
            [],
          ],
          note: 'שאלות',
        },
      ],
      remove_items: [{ path: 'sections.@timeline.data.items.@t5' }],
      move_sections: [
        { id: 'story', after: 'story' },
        { id: 'faq', after: 'story' },
      ],
      remove_sections: [{ id: 'gifts' }],
      add_sections: [{ kind: 'quote', after: null }, { kind: 'nonsense' }],
      unclear: ['להחליף את התמונה', '', 4],
      reply: 'הכנתי',
    })!;
    expect(a.ops.map((o) => o.op)).toEqual([
      'add_section',
      'remove_section',
      'move_section',
      'remove_item',
      'add_items',
      'set',
      'set',
      'colours',
      'font',
    ]);
    expect(a.ops.find((o) => o.op === 'add_items')).toMatchObject({
      replace: true,
      items: [{ q: 'יש חניה?', a: 'כן' }],
    });
    expect(a.ops.find((o) => o.op === 'colours')).toMatchObject({ values: { accent: '#112233' } });
    expect(a.unclear).toEqual(['להחליף את התמונה']);
    expect(a.reply).toBe('הכנתי');
  });

  it('reads the shapes a model without the schema answers in', () => {
    const a = tidyEdits({
      add_sections: ['quote', { kind: 'menu' }, { kind: 'menu' }],
      remove_sections: ['gifts'],
      remove_items: ['sections.@timeline.data.items.@t5'],
      add_items: [{ list: 'sections.@faq.data.items', items: [{ q: 'יש חניה?', a: 'כן' }] }],
      colours: { accent: '#112233', bg: 'cream' },
      reply: 'x'.repeat(900),
    })!;
    expect(a.ops.map((o) => o.op)).toEqual([
      'add_section',
      'add_section',
      'remove_section',
      'remove_item',
      'add_items',
      'colours',
    ]);
    expect(a.ops.find((o) => o.op === 'add_items')).toMatchObject({
      replace: false,
      items: [{ q: 'יש חניה?', a: 'כן' }],
    });
    expect(a.reply.length).toBeLessThanOrEqual(400);
  });

  it('answers each colour as a change of its own, so one that cannot be read does not take the others with it', () => {
    const a = tidyEdits({
      colours: [
        { key: 'accent', value: '#112233', note: 'כהה' },
        { key: 'bg', value: '#FFFDF8', note: 'רקע' },
        { key: 'accent', value: '#445566', note: 'שוב' },
      ],
    })!;
    expect(a.ops).toHaveLength(2);
    expect(a.ops.map((o) => (o.op === 'colours' ? Object.keys(o.values) : []))).toEqual([['accent'], ['bg']]);
  });

  it('caps the number of changes and the length of a note', () => {
    const a = tidyEdits({
      set: Array.from({ length: MAX_OPS + 20 }, (_, i) => ({
        path: `sections.@s${i}.data.title`,
        value: 'x',
        note: 'א'.repeat(500),
      })),
    })!;
    expect(a.ops).toHaveLength(MAX_OPS);
    expect(a.ops[0]!.note.length).toBeLessThanOrEqual(140);
  });
});

describe('what the answer does to the invitation (applyEdits)', () => {
  it('writes a text in the language being edited and leaves the others, as a new document', () => {
    const doc = seed(['he', 'en']);
    const before = structuredClone(doc);
    const res = applyEdits(doc, ctx, answer(set('sections.@story.data.title', 'הסיפור שלנו')), 'he');
    expect(doc).toEqual(before);
    expect(res.done).toBe(1);
    expect(res.focus).toBe('story');
    const title = section<'text'>(res.doc, 'story').data.title!;
    expect(title.he).toBe('הסיפור שלנו');
    expect(title.en).toBe(section<'text'>(doc, 'story').data.title!.en);
    expect(valid(res.doc)).toBe(true);
  });

  it('says why a change is not made, and makes the others', () => {
    const doc = seed();
    const res = applyEdits(
      doc,
      ctx,
      answer(
        set('sections.@hero.data.eyebrow', 'א'.repeat(41)),
        set('sections.@nope.data.title', 'x'),
        set('share.slug', 'mine'),
        set('theme.fontPairId', 'x'),
        set('sections.@footer.enabled', false),
        set('sections.@footer.data.showCredit', false),
        set('sections.@hero.data.eyebrow', 'אנחנו מתחתנים'),
        set('event.startTime', '25:99'),
        set('event.startTime', null),
        set('sections.@story.enabled', 'no'),
        set('sections.@timeline.data.items.@t1.icon', 'rocket'),
        set('event.startTime', '19:00'),
        // the reply form is on: it needs its last day
        set('event.rsvpDeadline', null),
        set('event.rsvpDeadline', '2027-06-10'),
        set('sections.@countdown.enabled', false),
      ),
      'he',
    );
    expect(res.lines.map((l) => (l.ok ? 'ok' : l.reason))).toEqual([
      'too_long',
      'unknown',
      'unknown',
      'unknown',
      'unknown',
      'unknown',
      'same',
      'invalid',
      'invalid',
      'invalid',
      'invalid',
      'ok',
      'invalid',
      'ok',
      'ok',
    ]);
    expect(res.done).toBe(3);
    expect(res.doc.event.startTime).toBe('19:00');
    expect(res.doc.event.rsvpDeadline).toBe('2027-06-10');
    expect(section(res.doc, 'countdown').enabled).toBe(false);
    expect(res.doc.share).toEqual(doc.share);
    expect(valid(res.doc)).toBe(true);
  });

  it('adds a section where asked and fills it in the same answer', () => {
    const doc = seed();
    const res = applyEdits(
      doc,
      ctx,
      answer(
        { op: 'add_section', kind: 'quote', after: 'story', note: 'ציטוט' },
        { op: 'add_section', kind: 'rsvp', after: null, note: 'עוד טופס' },
        set('sections.@quote.data.text', 'כל ההתחלות יפות, שלנו במיוחד'),
      ),
      'he',
    );
    expect(res.lines.map((l) => (l.ok ? 'ok' : l.reason))).toEqual(['ok', 'not_available', 'ok']);
    const ids = res.doc.sections.map((s) => s.id);
    expect(ids.indexOf('quote')).toBe(ids.indexOf('story') + 1);
    expect(JSON.stringify(section(res.doc, 'quote').data)).toContain('כל ההתחלות יפות, שלנו במיוחד');
    expect(res.focus).toBe('quote');
    expect(valid(res.doc)).toBe(true);
  });

  it('a new section with no place asked for goes before the reply form, never past the closing', () => {
    const doc = seed();
    const res = applyEdits(
      doc,
      ctx,
      answer(
        { op: 'add_section', kind: 'transport', after: null, note: '' },
        { op: 'add_section', kind: 'menu', after: 'footer', note: '' },
      ),
      'he',
    );
    const types = res.doc.sections.map((s) => s.type);
    expect(types[0]).toBe('hero');
    expect(types.at(-1)).toBe('footer');
    const ids = res.doc.sections.map((s) => s.id);
    expect(ids.indexOf('transport')).toBe(ids.indexOf('rsvp') - 1);
    expect(ids.indexOf('menu')).toBe(ids.length - 2);
  });

  it('removes and moves sections, but never the opening or the closing', () => {
    const doc = seed();
    const res = applyEdits(
      doc,
      ctx,
      answer(
        { op: 'remove_section', id: 'gifts', note: '' },
        { op: 'remove_section', id: 'hero', note: '' },
        { op: 'remove_section', id: 'nope', note: '' },
        { op: 'move_section', id: 'faq', after: 'hero', note: '' },
        { op: 'move_section', id: 'footer', after: 'hero', note: '' },
        // "last" is said as "after the closing": the last place there is, just before it
        { op: 'move_section', id: 'story', after: 'footer', note: '' },
        { op: 'move_section', id: 'faq', after: 'hero', note: '' },
      ),
      'he',
    );
    expect(res.lines.map((l) => (l.ok ? 'ok' : l.reason))).toEqual([
      'ok',
      'fixed',
      'unknown',
      'ok',
      'fixed',
      'ok',
      'same',
    ]);
    const ids = res.doc.sections.map((s) => s.id);
    expect(ids).not.toContain('gifts');
    expect(ids.slice(0, 2)).toEqual(['hero', 'faq']);
    expect(ids.slice(-2)).toEqual(['story', 'footer']);
  });

  it('adds list items — replacing the examples when asked — and removes one', () => {
    const doc = seed();
    const res = applyEdits(
      doc,
      ctx,
      answer(
        { op: 'remove_item', path: 'sections.@timeline.data.items.@t5', note: '' },
        { op: 'remove_item', path: 'sections.@timeline.data.title', note: '' },
        {
          op: 'add_items',
          list: 'sections.@faq.data.items',
          replace: true,
          items: [
            { q: 'יש חניה?', a: 'כן, חניה חינם במקום.' },
            { q: 'אפשר להגיע עם ילדים?', a: 'בוודאי.' },
          ],
          note: '',
        },
        {
          op: 'add_items',
          list: 'sections.@timeline.data.items',
          replace: false,
          items: [{ time: '23:30', label: 'קינוחים', icon: 'nope' }],
          note: '',
        },
        {
          op: 'add_items',
          list: 'sections.@timeline.data.items',
          replace: false,
          items: [{ time: 'מאוחר', label: 'סוף' }],
          note: '',
        },
        {
          op: 'add_items',
          list: 'sections.@story.data.items',
          replace: false,
          items: [{ q: 'x' }],
          note: '',
        },
        set('sections.@faq.enabled', true),
      ),
      'he',
    );
    expect(res.lines.map((l) => (l.ok ? 'ok' : l.reason))).toEqual([
      'ok',
      'unknown',
      'ok',
      'ok',
      'invalid',
      'unknown',
      'ok',
    ]);
    const faq = section<'faq'>(res.doc, 'faq');
    expect(faq.enabled).toBe(true);
    expect(faq.data.items.map((i) => i.q.he)).toEqual(['יש חניה?', 'אפשר להגיע עם ילדים?']);
    expect(new Set(faq.data.items.map((i) => i.id)).size).toBe(2);
    const timeline = section<'timeline'>(res.doc, 'timeline');
    expect(timeline.data.items.map((i) => i.id)).not.toContain('t5');
    expect(timeline.data.items.at(-1)).toMatchObject({ time: '23:30', label: { he: 'קינוחים' } });
    expect(valid(res.doc)).toBe(true);
    expect(validateDocument(res.doc, entry.manifest, { mode: 'edit' }).errors).toEqual(
      validateDocument(doc, entry.manifest, { mode: 'edit' }).errors,
    );
  });

  it('a text emptied is "no text", not a text still to write — publishing is not held up by it', () => {
    const doc = seed();
    const before = validateDocument(doc, entry.manifest, { mode: 'publish' }).errors.length;
    const res = applyEdits(doc, ctx, answer(set('sections.@hero.data.eyebrow', '')), 'he');
    expect(res.lines.map((l) => (l.ok ? 'ok' : l.reason))).toEqual(['ok']);
    expect(section<'hero'>(res.doc, 'hero').data.eyebrow ?? null).toBeNull();
    expect(validateDocument(res.doc, entry.manifest, { mode: 'publish' }).errors.length).toBe(before);
    // with another language still written, only this one is emptied
    const two = seed(['he', 'en']);
    const kept = applyEdits(two, ctx, answer(set('sections.@hero.data.eyebrow', '')), 'he');
    expect(section<'hero'>(kept.doc, 'hero').data.eyebrow).toMatchObject({
      he: '',
      en: section<'hero'>(two, 'hero').data.eyebrow!.en,
    });
  });

  it('a rewrite keeps what fills in by itself, and counts it as the text it becomes', () => {
    const doc = seed();
    const res = applyEdits(
      doc,
      ctx,
      answer(
        set('sections.@story.data.body', 'ב־17 ביוני 2027 אנחנו מתחתנים!'),
        set('sections.@story.data.body', 'ב־{date} אנחנו מתחתנים, ואתם איתנו.'),
        set('sections.@rsvp.data.subtitle', ''),
      ),
      'he',
    );
    expect(res.lines.map((l) => (l.ok ? 'ok' : l.reason))).toEqual(['placeholder', 'ok', 'ok']);
    expect(section<'text'>(res.doc, 'story').data.body!.he).toContain('{date}');
  });

  it('a section added where the plan has no cinematic looks carries none (the save would be refused)', () => {
    const doc = seed();
    const plain = { ...ctx, cinematic: false };
    const res = applyEdits(
      doc,
      plain,
      answer(
        { op: 'add_section', kind: 'quote', after: null, note: '' },
        { op: 'add_section', kind: 'menu', after: null, note: '' },
      ),
      'he',
    );
    expect(res.done).toBe(2);
    for (const id of ['quote', 'menu']) {
      const added = section(res.doc, id) as unknown as Record<string, unknown>;
      expect(added.presentation ?? null).toBeNull();
    }
    expect(valid(res.doc)).toBe(true);
  });

  it('a list keeps its limits: a text too long, rows that are no rows, a list that is full', () => {
    const doc = seed();
    const row = (n: number) => ({ q: `שאלה ${n}`, a: 'תשובה' });
    const res = applyEdits(
      doc,
      ctx,
      answer(
        {
          op: 'add_items',
          list: 'sections.@faq.data.items',
          replace: false,
          items: [{ nope: 'x' }],
          note: '',
        },
        {
          op: 'add_items',
          list: 'sections.@timeline.data.items',
          replace: false,
          items: [{ time: '23:30', label: 'קינוחים, קפה ומשהו מתוק לדרך הביתה' }],
          note: '',
        },
        {
          op: 'add_items',
          list: 'sections.@faq.data.items',
          replace: false,
          items: Array.from({ length: 23 }, (_, i) => row(i)),
          note: '',
        },
        { op: 'add_items', list: 'sections.@faq.data.items', replace: false, items: [row(99)], note: '' },
      ),
      'he',
    );
    expect(res.lines.map((l) => (l.ok ? 'ok' : l.reason))).toEqual(['invalid', 'too_long', 'ok', 'full']);
    expect(res.lines[2]).toMatchObject({ ok: true, dropped: 3 });
    expect(section<'faq'>(res.doc, 'faq').data.items).toHaveLength(20);
  });

  it('a list replaced keeps the rows it names again as they were: their id, their other languages', () => {
    const base = seed(['he', 'en']);
    const first = applyEdits(
      base,
      ctx,
      answer({
        op: 'add_items',
        list: 'sections.@faq.data.items',
        replace: false,
        items: [
          { q: 'יש חניה?', a: 'כן' },
          { q: 'יש הסעות?', a: 'לא' },
        ],
        note: '',
      }),
      'he',
    ).doc;
    const withEnglish: InvitationDocument = {
      ...first,
      sections: first.sections.map((s) =>
        s.type === 'faq'
          ? {
              ...s,
              data: {
                ...s.data,
                items: s.data.items.map((i) => ({ ...i, q: { ...i.q, en: 'Q' }, a: { ...i.a, en: 'A' } })),
              },
            }
          : s,
      ),
    };
    const ids = section<'faq'>(withEnglish, 'faq').data.items.map((i) => i.id);
    const res = applyEdits(
      withEnglish,
      ctx,
      answer({
        op: 'add_items',
        list: 'sections.@faq.data.items',
        replace: true,
        items: [
          { q: 'מה ללבוש?', a: 'חגיגי' },
          { q: 'יש חניה?', a: 'כן, חינם' },
        ],
        note: '',
      }),
      'he',
    );
    expect(res.lines[0]).toMatchObject({ ok: true, replaced: 2 });
    const items = section<'faq'>(res.doc, 'faq').data.items;
    expect(items.map((i) => i.q.he)).toEqual(['מה ללבוש?', 'יש חניה?']);
    expect(items[1]).toMatchObject({ id: ids[0], q: { en: 'Q' }, a: { he: 'כן, חינם', en: 'A' } });
    expect(new Set(items.map((i) => i.id)).size).toBe(2);
    expect(valid(res.doc)).toBe(true);
  });

  it("changes only the design's own colours, and not into ones text can't be read in", () => {
    const doc = seed();
    const res = applyEdits(
      doc,
      ctx,
      answer(
        // a bright gold under the white text of a button can't be read; a deep one can
        { op: 'colours', values: { accent: '#D4AF37' }, note: 'זהב בהיר' },
        { op: 'colours', values: { accent: '#7A5C1E' }, note: 'זהב' },
        { op: 'colours', values: { ink: '#FBF8F4' }, note: 'בהיר' },
        { op: 'colours', values: { surface: '#000000' } as never, note: '' },
        { op: 'colours', values: { accent: '#7A5C1E' }, note: '' },
        { op: 'font', id: 'comic-sans', note: '' },
        { op: 'font', id: doc.theme.fontPairId, note: '' },
        { op: 'font', id: 'modern-serif', note: '' },
      ),
      'he',
    );
    expect(res.lines.map((l) => (l.ok ? 'ok' : l.reason))).toEqual([
      'unreadable',
      'ok',
      'unreadable',
      'unknown',
      'same',
      'unknown',
      'same',
      'ok',
    ]);
    expect(res.doc.theme.palette).toMatchObject({ accent: '#7A5C1E' });
    expect(res.doc.theme.palette?.ink).toBeUndefined();
    expect(res.doc.theme.fontPairId).toBe('modern-serif');
    // a change to the design alone shows no section
    expect(res.focus).toBeNull();
  });

  it('a place written anew is looked up on the map again', () => {
    const base = seed();
    const doc: InvitationDocument = {
      ...base,
      sections: base.sections.map((s) =>
        s.type === 'venues'
          ? {
              ...s,
              data: {
                ...s.data,
                items: s.data.items.map((v) => ({
                  ...v,
                  name: { he: 'האחוזה' },
                  address: { he: 'הדרך 1, מודיעין' },
                  geo: { lat: 31.9, lng: 35.0 },
                })),
              },
            }
          : s,
      ),
    };
    const res = applyEdits(
      doc,
      ctx,
      answer(set('sections.@venues.data.items.@venue-1.address', 'הנמל 4, תל אביב')),
      'he',
    );
    expect(res.done).toBe(1);
    const venue = section<'venues'>(res.doc, 'venues').data.items[0]!;
    expect(venue.address.he).toBe('הנמל 4, תל אביב');
    expect(venue.geo).toBeNull();
  });

  it('is applied again on a document that changed in between, with the same checks', () => {
    const doc = seed();
    const a = answer(set('sections.@gifts.data.title', 'מתנות באהבה'));
    const without = { ...doc, sections: doc.sections.filter((s) => s.id !== 'gifts') };
    const res = applyEdits(without, ctx, a, 'he');
    expect(res.done).toBe(0);
    expect(res.doc).toBe(without);
    expect(res.lines[0]).toMatchObject({ ok: false, reason: 'unknown' });
  });
});

describe('POST /api/invitations/:id/assist (editInWords)', () => {
  const good = { set: [{ path: 'sections.@story.data.title', value: 'הסיפור שלנו', note: 'כותרת' }] };
  function deps(over: Partial<AssistDeps> = {}, json: unknown = good) {
    const edit = vi.fn(async (_input: Parameters<AssistAi['edit']>[0]) => ({ status: 'ok' as const, json }));
    const rateHit = vi.fn(async (_key: string, _limit: number, _window: number) => true);
    const d: AssistDeps = {
      draft: async (id, owner) => (id === ID && owner === OWNER ? seed() : null),
      template: (id) => TEMPLATES.get(id),
      features: async () => ({ liveGallery: false, cinematic: false }),
      allowed: async () => true,
      now: () => new Date('2027-03-01T22:30:00Z'),
      ai: { edit },
      rateHit,
      rateKey: (scope, value) => `${scope}:${value}`,
      limits: { perAccount: 30, site: 300 },
      ...over,
    };
    return { d, edit, rateHit };
  }

  it('answers the changes for the editor to apply, and saves nothing', async () => {
    const { d, edit, rateHit } = deps();
    const res = await editInWords(OWNER, ID, { text: 'לשנות את הכותרת של הסיפור', locale: 'he' }, d);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, locale: 'he' });
    expect((res.body.answer as EditAnswer).ops).toHaveLength(1);
    const sent = edit.mock.calls[0]![0]!;
    expect(sent.language).toBe('Hebrew');
    expect(sent.hostLanguage).toBe('Hebrew');
    // the day it is where the event is (past midnight there), and the weekday of the event
    expect(sent.today).toBe('2027-03-02');
    expect(sent.eventWeekday).toBe('Thursday');
    expect(sent.invitation.fields.length).toBeGreaterThan(20);
    expect(JSON.stringify(sent.invitation)).not.toContain('"share"');
    expect(rateHit.mock.calls.map((c) => c[0])).toEqual([`account:${OWNER}`, 'site:all']);
  });

  it("is not found for another host's invitation, and asks no model", async () => {
    const { d, edit } = deps();
    expect((await editInWords('33333333-3333-4333-8333-333333333333', ID, { text: 'לשנות' }, d)).status).toBe(
      404,
    );
    expect((await editInWords(OWNER, 'not-an-id', { text: 'לשנות' }, d)).status).toBe(404);
    expect(edit).not.toHaveBeenCalled();
  });

  it('refuses a bad request before anything is counted', async () => {
    const { d, edit, rateHit } = deps();
    for (const raw of [
      {},
      { text: 'x' },
      { text: 'א'.repeat(ASSIST_TEXT_MAX + 1) },
      { text: 'שלום', more: 1 },
    ])
      expect((await editInWords(OWNER, ID, raw, d)).body).toMatchObject({ ok: false, code: 'invalid' });
    expect(rateHit).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
  });

  it('402 on a plan without the AI tools, before anything is asked or counted', async () => {
    const { d, edit, rateHit } = deps({ allowed: async () => false });
    const res = await editInWords(OWNER, ID, { text: 'לשנות' }, d);
    expect(res).toEqual({ status: 402, body: { ok: false, code: 'plan' } });
    expect(edit).not.toHaveBeenCalled();
    expect(rateHit).not.toHaveBeenCalled();
  });

  it('503 without a model, 429 past the daily number', async () => {
    const none = deps({ ai: null });
    expect((await editInWords(OWNER, ID, { text: 'לשנות' }, none.d)).body.code).toBe('ai_unavailable');
    expect(none.rateHit).not.toHaveBeenCalled();
    // a host past their own number never touches the number every host shares
    const mine = vi.fn(async (key: string) => !key.startsWith('account'));
    const limited = deps({ rateHit: mine });
    const res = await editInWords(OWNER, ID, { text: 'לשנות' }, limited.d);
    expect(res.status).toBe(429);
    expect(mine.mock.calls.map((c) => c[0])).toEqual([`account:${OWNER}`]);
    expect(limited.edit).not.toHaveBeenCalled();
    const site = deps({ rateHit: vi.fn(async (key: string) => key.startsWith('account')) });
    expect((await editInWords(OWNER, ID, { text: 'לשנות' }, site.d)).status).toBe(429);
    expect(site.edit).not.toHaveBeenCalled();
  });

  it('413 for an invitation too long to answer whole, before anything is counted', async () => {
    const long = seed();
    const huge: InvitationDocument = {
      ...long,
      sections: long.sections.map((s) =>
        s.type === 'faq'
          ? {
              ...s,
              data: {
                ...s.data,
                items: Array.from({ length: 20 }, (_, i) => ({
                  id: `q${i}`,
                  q: { he: `שאלה ${i}` },
                  a: { he: 'ת'.repeat(Math.ceil(DIGEST_MAX / 20)) },
                })),
              },
            }
          : s,
      ),
    };
    const { d, edit, rateHit } = deps({ draft: async () => huge });
    const res = await editInWords(OWNER, ID, { text: 'לשנות' }, d);
    expect(res).toMatchObject({ status: 413, body: { code: 'too_large' } });
    expect(rateHit).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
  });

  it('422 when the model declines or its answer is none, 504 when it takes too long', async () => {
    const refused = deps({ ai: { edit: async () => ({ status: 'refused' as const }) } });
    expect((await editInWords(OWNER, ID, { text: 'לשנות' }, refused.d)).body.code).toBe('refused');
    const failed = deps({ ai: { edit: async () => ({ status: 'error' as const, error: 'x' }) } });
    expect((await editInWords(OWNER, ID, { text: 'לשנות' }, failed.d)).status).toBe(502);
    const junk = deps({}, { hello: 'world' });
    expect((await editInWords(OWNER, ID, { text: 'לשנות' }, junk.d)).body.code).toBe('not_understood');
    const slow = deps({ ai: { edit: async () => ({ status: 'error' as const, error: 'timeout' }) } });
    expect(await editInWords(OWNER, ID, { text: 'לשנות' }, slow.d)).toMatchObject({
      status: 504,
      body: { code: 'ai_slow' },
    });
    // understood, but the editor will turn it down: the host is shown why, change by change
    const nowhere = deps({}, { set: [{ path: 'share.slug', value: 'mine' }] });
    expect((await editInWords(OWNER, ID, { text: 'לשנות' }, nowhere.d)).status).toBe(200);
    // "that is not mine to change" is an answer
    const unclear = deps({}, { unclear: ['להחליף את התמונה'] });
    expect((await editInWords(OWNER, ID, { text: 'להחליף תמונה' }, unclear.d)).status).toBe(200);
  });

  it('writes in the language asked for only when the invitation has it', async () => {
    const { d, edit } = deps();
    await editInWords(OWNER, ID, { text: 'make it warmer', locale: 'en', ui: 'en' }, d);
    expect(edit.mock.calls[0]![0]!.language).toBe('Hebrew');
    // the notes and the reply are in the language of the host's screen
    expect(edit.mock.calls[0]![0]!.hostLanguage).toBe('English');
  });
});
