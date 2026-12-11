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
import { editInWords, type AssistAi, type AssistDeps } from '@/features/invitations/assist/server';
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
const seed = (locales: ('he' | 'en')[] = ['he']): InvitationDocument =>
  seedDocument(entry.manifest, entry.defaults, {
    eventType: 'wedding',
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
  });

  it('describes the sections, what can be added (with the id it will get), the colours and the fonts', () => {
    const d = editDigest(doc, ctx, 'he');
    expect(d.sections[0]).toEqual({ id: 'hero', kind: 'hero', shown: true, fixed: true });
    expect(d.sections.find((s) => s.id === 'faq')).toMatchObject({
      list: 'sections.@faq.data.items',
      item: ['q', 'a'],
    });
    expect(d.canAdd.find((c) => c.kind === 'quote')).toEqual({ kind: 'quote', id: 'quote' });
    expect(d.canAdd.find((c) => c.kind === 'story')?.id).toBe('story-2');
    // a section there can be only one of, and one this event doesn't have, are not offered
    expect(d.canAdd.some((c) => c.kind === 'rsvp')).toBe(false);
    expect(d.canAdd.some((c) => c.kind === 'live_gallery')).toBe(false);
    expect(Object.keys(d.colours).sort()).toEqual([...entry.manifest.tokens.editablePaletteKeys].sort());
    expect(d.fonts).toContain(d.font);
    expect(d.fields.every((f) => !('at' in f))).toBe(true);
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
      'fixed',
      'same',
    ]);
    const ids = res.doc.sections.map((s) => s.id);
    expect(ids).not.toContain('gifts');
    expect(ids.slice(0, 2)).toEqual(['hero', 'faq']);
    expect(ids.at(-1)).toBe('footer');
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

  it("changes only the design's own colours, and not into ones text can't be read in", () => {
    const doc = seed();
    const res = applyEdits(
      doc,
      ctx,
      answer(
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
      liveGallery: async () => false,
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
    const sent = edit.mock.calls[0]![0] as {
      text: string;
      language: string;
      invitation: { fields: unknown[] };
    };
    expect(sent.language).toBe('Hebrew');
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

  it('503 without a model, 429 past the daily number', async () => {
    const none = deps({ ai: null });
    expect((await editInWords(OWNER, ID, { text: 'לשנות' }, none.d)).body.code).toBe('ai_unavailable');
    expect(none.rateHit).not.toHaveBeenCalled();
    const limited = deps({ rateHit: vi.fn(async (key: string) => !key.startsWith('account')) });
    const res = await editInWords(OWNER, ID, { text: 'לשנות' }, limited.d);
    expect(res.status).toBe(429);
    expect(limited.edit).not.toHaveBeenCalled();
  });

  it('422 when the model declines, or when nothing in its answer can be done', async () => {
    const refused = deps({ ai: { edit: async () => ({ status: 'refused' as const }) } });
    expect((await editInWords(OWNER, ID, { text: 'לשנות' }, refused.d)).body.code).toBe('refused');
    const failed = deps({ ai: { edit: async () => ({ status: 'error' as const, error: 'x' }) } });
    expect((await editInWords(OWNER, ID, { text: 'לשנות' }, failed.d)).status).toBe(502);
    const junk = deps({}, { hello: 'world' });
    expect((await editInWords(OWNER, ID, { text: 'לשנות' }, junk.d)).body.code).toBe('not_understood');
    const nowhere = deps({}, { set: [{ path: 'share.slug', value: 'mine' }] });
    expect((await editInWords(OWNER, ID, { text: 'לשנות' }, nowhere.d)).body.code).toBe('not_understood');
    // "that is not mine to change" is an answer
    const unclear = deps({}, { unclear: ['להחליף את התמונה'] });
    expect((await editInWords(OWNER, ID, { text: 'להחליף תמונה' }, unclear.d)).status).toBe(200);
  });

  it('writes in the language asked for only when the invitation has it', async () => {
    const { d, edit } = deps();
    await editInWords(OWNER, ID, { text: 'make it warmer', locale: 'en' }, d);
    expect((edit.mock.calls[0]![0] as { language: string }).language).toBe('Hebrew');
  });
});
