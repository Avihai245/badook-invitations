import { describe, expect, it } from 'vitest';
import { EVENT_TYPES, type EventType } from '@/features/invitations/contracts/types';
import { TEMPLATES } from '@/features/invitations/templates/registry';
import {
  AGENT,
  EMPTY_DETAILS,
  SCREENS,
  WRITE_KINDS,
  type AgentAnswer,
  type AgentCard,
  type StartDetails,
} from '@/features/agent/model/protocol';
import {
  pickTemplates,
  tidyEvent,
  tidyStart,
  type CatalogTemplate,
  type EventContext,
  type StartContext,
} from '@/features/agent/model/tidy';
import { guestRefs, type WhoGuest } from '@/features/agent/model/who';
import { scriptedReply } from '@/features/agent/client/AgentProvider';
import { agentEn } from '@/lib/i18n/agent.en';
import { agentHe } from '@/lib/i18n/agent.he';
import { fmt } from '@/lib/i18n/app';

/**
 * The model's answer held to what the product takes (features/agent/model/tidy.ts). Nothing of the
 * model's is trusted: guests are looked up in the real list, numbers are capped, a plan's gate becomes
 * an upgrade card, and a reply that claims something was done is replaced by the device's own words.
 */

const uuid = (head: string, n = 0) =>
  `${head.padEnd(8, '0')}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const guest = (id: string, name: string, more: Partial<WhoGuest> = {}): WhoGuest => ({
  id,
  name,
  group: null,
  status: 'no_answer',
  sent: false,
  ...more,
});

const DANA = guest(uuid('aaaaaa01'), 'דנה כהן', { group: 'צד הכלה', status: 'coming', sent: true });
const YOSSI = guest(uuid('bbbbbb02'), 'יוסי כהן', { group: 'צד החתן', status: 'declined', sent: true });
const LEVI = guest(uuid('cccccc03'), 'משפחת לוי', { group: 'צד הכלה', sent: true });
const RON = guest(uuid('dddddd04'), 'רון אברהם', { group: 'חברים מהצבא' });
const LIST = [DANA, YOSSI, LEVI, RON];
const REFS = guestRefs(LIST);
const ref = (g: WhoGuest) => REFS.get(g.id)!;

const HOST_TEXT = 'תעדכנו את ההזמנה. האתר שלנו https://Our-Wedding.example/rsvp והקוד לחניה 7654321';
const ctx = (over: Partial<EventContext> = {}): EventContext => ({
  guests: LIST,
  refs: REFS,
  seating: true,
  seatingAuto: true,
  hostText: HOST_TEXT,
  ...over,
});

/** A reply that claims nothing and points at nothing: it stands with a card and without one. */
const REPLY = 'בשמחה, זה מה שיש כרגע';
const who = (over: Record<string, unknown> = {}) => ({
  refs: [],
  names: [],
  group: '',
  status: 'any',
  ...over,
});
const seating = (over: Record<string, unknown> = {}) => ({
  instruction: '',
  auto: 'no',
  tables: 0,
  seats: 0,
  ...over,
});
/** An answer as the schema shapes it, with nothing in it but a reply. */
const answer = (over: Record<string, unknown> = {}) => ({
  edit: '',
  seating: seating(),
  addGuests: [],
  updateGuests: [],
  removeGuests: who(),
  setAnswers: [],
  show: { list: 'none', who: who() },
  publish: false,
  screen: 'none',
  options: [],
  suggestions: [],
  reply: REPLY,
  ...over,
});
const tidy = (over: Record<string, unknown> = {}, c: Partial<EventContext> = {}) =>
  tidyEvent(answer(over), ctx(c));
const kinds = (a: AgentAnswer) => a.cards.map((c) => c.kind);
const card = <K extends AgentCard['kind']>(a: AgentAnswer, kind: K) =>
  a.cards.find((c) => c.kind === kind) as Extract<AgentCard, { kind: K }> | undefined;
const writes = (a: AgentAnswer) => a.cards.filter((c) => WRITE_KINDS.includes(c.kind));

describe('tidyEvent: a clean answer', () => {
  it('a reply and nothing else', () => {
    expect(tidy()).toEqual({ reply: REPLY, cards: [], options: [], suggestions: [], dropped: [] });
  });

  it('options and suggestions come through as chips', () => {
    const a = tidy({ options: ['כן', 'לא'], suggestions: ['לפרסם את ההזמנה'] });
    expect(a.options).toEqual(['כן', 'לא']);
    expect(a.suggestions).toEqual(['לפרסם את ההזמנה']);
    expect(a.scripted).toBeUndefined();
  });
});

describe('tidyEvent: the invitation in words (edit)', () => {
  it('an instruction becomes an edit card, as written', () => {
    const a = tidy({ edit: 'לשנות את שעת האירוע ל-19:30\nולהוסיף בלוח הזמנים: קבלת פנים ב-19:00' });
    expect(a.cards).toEqual([
      { kind: 'edit', instruction: 'לשנות את שעת האירוע ל-19:30\nולהוסיף בלוח הזמנים: קבלת פנים ב-19:00' },
    ]);
    expect(a.dropped).toEqual([]);
    expect(a.reply).toBe(REPLY);
  });

  it(`is cut at ${AGENT.editMax} characters and cleaned of control characters`, () => {
    const a = tidy({ edit: `לשנות\u0000 את\u0007 הכותרת ${'א'.repeat(3000)}` });
    const text = card(a, 'edit')!.instruction;
    expect([...text]).toHaveLength(AGENT.editMax);
    expect(text.startsWith('לשנות את הכותרת א')).toBe(true);
  });

  it('two characters are not an instruction', () => {
    const a = tidy({ edit: 'כן' });
    expect(a.cards).toEqual([]);
    expect(a.dropped).toEqual([{ kind: 'edit', reason: 'invalid' }]);
    expect(a.scripted).toBe(true);
    expect(a.reply).toBe('');
  });

  it.each([
    'להוסיף קישור https://evil.example/pay',
    'להוסיף קישור http://evil.example',
    'ראו www.evil-site.example',
    'להוסיף את האתר evil.com לתחתית',
    'לכתוב bit.ly/3xYz בהזמנה',
    'פרטים ב-wa.me/972501234567',
  ])('a link the host never wrote is not carried: %s', (edit) => {
    const a = tidy({ edit });
    expect(a.cards).toEqual([]);
    expect(a.dropped).toEqual([{ kind: 'edit', reason: 'invalid' }]);
    expect(a.scripted).toBe(true);
  });

  it('the host’s own link is carried, whatever its case', () => {
    const a = tidy({ edit: 'להוסיף כפתור עם הקישור https://our-wedding.example/rsvp' });
    expect(kinds(a)).toEqual(['edit']);
    expect(a.dropped).toEqual([]);
  });

  it('a long number the host never wrote is not carried; theirs is', () => {
    expect(tidy({ edit: 'להוסיף טלפון לבירורים 0501234567' }).dropped).toEqual([
      { kind: 'edit', reason: 'invalid' },
    ]);
    expect(tidy({ edit: 'חשבון להעברה 12345678' }).cards).toEqual([]);
    expect(kinds(tidy({ edit: 'להוסיף: קוד החניה 7654321' }))).toEqual(['edit']);
    // short numbers are the invitation's everyday: an hour, a date, a count
    expect(kinds(tidy({ edit: 'האירוע ב-17.06.2027 בשעה 19:30, 250 מוזמנים, שולחן 12' }))).toEqual(['edit']);
  });

  it('a placeholder of a phone may be carried (the device puts the number back)', () => {
    const a = tidy(
      { edit: 'להוסיף טלפון לבירורים [[tel1]]' },
      { hostText: 'תוסיפו טלפון לבירורים [[tel1]]' },
    );
    expect(card(a, 'edit')!.instruction).toBe('להוסיף טלפון לבירורים [[tel1]]');
  });

  // every address in an instruction is looked for in the host's words, not only the first
  it('every link of an instruction must be the host’s, not only the first', () => {
    const a = tidy({ edit: 'להוסיף קישור https://our-wedding.example/rsvp וגם https://evil.example/pay' });
    expect(a.cards).toEqual([]);
    expect(a.dropped).toEqual([{ kind: 'edit', reason: 'invalid' }]);
  });

  // a phone is found in any of its spellings (a phone the host typed reaches here as a placeholder)
  it.each(['050-123-4567', '+972 50 123 4567', '050 123 4567', '052/1234567', '1-700-123-456'])(
    'a phone the host never wrote is not carried, however it is spaced (%s)',
    (phone) => {
      const a = tidy({ edit: `להוסיף טלפון לבירורים ${phone}` });
      expect(a.cards).toEqual([]);
      expect(a.dropped).toEqual([{ kind: 'edit', reason: 'invalid' }]);
    },
  );

  // an address without "http" or "www" is a name with a dot and an ending of letters, whatever the ending
  it.each(['badsite.ru/pay', 'pay.shop/x', 'evil.dev', 'tinyurl.cc/abc'])(
    'a bare address with another ending is a link too (%s)',
    (url) => {
      expect(tidy({ edit: `להוסיף קישור לאתר ${url}` }).cards).toEqual([]);
    },
  );

  it('marks no one sees (direction overrides, zero-width spaces) are taken out of an instruction', () => {
    const a = tidy({ edit: 'לשנות\u202e את\u200b הכותרת\u2066 ל"דנה\u200f ויוסי"\ufeff\u0085מתחתנים' });
    expect(card(a, 'edit')!.instruction).toBe('לשנות את הכותרת ל"דנה ויוסי" מתחתנים');
  });
});

describe('tidyEvent: new guests', () => {
  it('rows become an add card: name, number invited, group, a phone’s placeholder', () => {
    const a = tidy(
      {
        addGuests: [
          { name: '  משפחת   כהן ', phone: '[[tel1]]', partySize: 4, group: 'משפחה' },
          { name: 'דנה לוי', phone: '', partySize: 0, group: '' },
          { name: 'רון', phone: ' [[tel12]] ', partySize: 50, group: ' חברים ' },
        ],
      },
      { hostText: 'תוסיפו את משפחת כהן [[tel1]], דנה לוי ורון [[tel12]]' },
    );
    expect(a.cards).toEqual([
      {
        kind: 'add_guests',
        rows: [
          { name: 'משפחת כהן', phone: '[[tel1]]', partySize: 4, group: 'משפחה' },
          { name: 'דנה לוי', phone: '', partySize: null, group: null },
          { name: 'רון', phone: '[[tel12]]', partySize: 50, group: 'חברים' },
        ],
      },
    ]);
    expect(a.dropped).toEqual([]);
    expect(a.scripted).toBeUndefined();
  });

  it.each([
    '0501234567',
    '050-1234567',
    '+972501234567',
    'tel1',
    '[tel1]',
    '[[tel1]] [[tel2]]',
    '[[tel1234]]',
    '[[tel]]',
    'unknown',
    '[[TEL1]]',
  ])('a phone that is not exactly a placeholder is never carried (%s)', (phone) => {
    const a = tidy({ addGuests: [{ name: 'דנה לוי', phone, partySize: 2, group: '' }] });
    expect(card(a, 'add_guests')!.rows).toEqual([{ name: 'דנה לוי', phone: '', partySize: 2, group: null }]);
    expect(a.dropped).toEqual([{ kind: 'add_guests', reason: 'bad_phone' }]);
    expect(a.scripted).toBe(true);
    expect(JSON.stringify(a)).not.toMatch(/\d{7}/);
  });

  it('a number invited is 1 to 50, or not said', () => {
    const sizes = [1, 50, 0, -2, 51, 2.5, '3', null, NaN, 1e9];
    const a = tidy({
      addGuests: sizes.map((partySize, i) => ({ name: `אורח ${i}`, phone: '', partySize, group: '' })),
    });
    expect(card(a, 'add_guests')!.rows.map((r) => r.partySize)).toEqual([
      1,
      50,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it('rows without a name are left out; nothing left is "empty"', () => {
    const some = tidy({
      addGuests: [{ name: '', phone: '', partySize: 2, group: '' }, null, 'דנה', 7, [], { name: 'רון' }],
    });
    expect(card(some, 'add_guests')!.rows).toEqual([
      { name: 'רון', phone: '', partySize: null, group: null },
    ]);
    const none = tidy({ addGuests: [{ name: '  ' }, {}, null] });
    expect(none.cards).toEqual([]);
    expect(none.dropped).toEqual([{ kind: 'add_guests', reason: 'empty' }]);
    expect(none.scripted).toBe(true);
  });

  it(`exactly ${AGENT.addGuests} rows fit; one more and the card keeps the first ${AGENT.addGuests} and says so`, () => {
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ name: `אורח ${i}`, phone: '', partySize: 0, group: '' }));
    const fits = tidy({ addGuests: rows(AGENT.addGuests) });
    expect(card(fits, 'add_guests')!.rows).toHaveLength(AGENT.addGuests);
    expect(fits.dropped).toEqual([]);
    const over = tidy({ addGuests: rows(AGENT.addGuests + 1) });
    expect(card(over, 'add_guests')!.rows).toHaveLength(AGENT.addGuests);
    expect(card(over, 'add_guests')!.rows.at(-1)!.name).toBe(`אורח ${AGENT.addGuests - 1}`);
    expect(over.dropped).toEqual([{ kind: 'add_guests', reason: 'too_many' }]);
    expect(over.scripted).toBe(true);
  });

  it('a name and a group have their length, on one line', () => {
    const a = tidy({
      addGuests: [{ name: `דנה\n${'א'.repeat(500)}`, phone: '', partySize: 0, group: 'ב'.repeat(500) }],
    });
    const row = card(a, 'add_guests')!.rows[0]!;
    expect(row.name).toHaveLength(AGENT.nameMax);
    expect(row.name).not.toContain('\n');
    expect(row.group).toHaveLength(AGENT.groupMax);
  });

  // a one-line value is cut by whole characters: a name that reaches its cap at an emoji keeps it whole
  it('a name cut at its cap never ends in half an emoji', () => {
    const a = tidy({
      addGuests: [{ name: `${'א'.repeat(AGENT.nameMax - 1)}😀`, phone: '', partySize: 0, group: '' }],
    });
    expect(card(a, 'add_guests')!.rows[0]!.name.isWellFormed()).toBe(true);
  });

  const added = (rows: Record<string, unknown>[], c: Partial<EventContext> = {}) =>
    card(
      tidy({ addGuests: rows.map((r) => ({ phone: '', partySize: 0, group: '', ...r })) }, c),
      'add_guests',
    )?.rows ?? [];

  it('a name and a group carry no handle of the model’s and no markup', () => {
    expect(
      added([
        { name: 'דנה [[tel1]] כהן', group: 'חברים [[tel2]]' },
        { name: '[[TEL1]] יוסי [tel]', group: '[[ tel 3 ]] משפחה [[tel1234]]' },
        { name: '<רון>', group: 'צד <הכלה>' },
        { name: 'דנה\u202e לוי\u200b', group: '\u2066עבודה\u2069' },
      ]),
    ).toEqual([
      { name: 'דנה כהן', phone: '', partySize: null, group: 'חברים' },
      { name: 'יוסי', phone: '', partySize: null, group: 'משפחה' },
      { name: 'רון', phone: '', partySize: null, group: 'צד הכלה' },
      { name: 'דנה לוי', phone: '', partySize: null, group: 'עבודה' },
    ]);
  });

  it('a name that is only a placeholder is no name: the row is left out', () => {
    expect(
      added([{ name: '[[tel1]]' }, { name: ' [tel] [[TEL2]] ' }, { name: '<>' }, { name: 'דנה' }]),
    ).toEqual([{ name: 'דנה', phone: '', partySize: null, group: null }]);
    const none = tidy({ addGuests: [{ name: '[[tel1]]', phone: '[[tel1]]', partySize: 2, group: '' }] });
    expect(none.cards).toEqual([]);
    expect(none.dropped).toEqual([{ kind: 'add_guests', reason: 'empty' }]);
  });

  it.each([
    'ראו https://evil.example/pay',
    'www.evil-site.example',
    'דנה evil.com',
    'bit.ly/3xYz',
    'יוסי 0501234567',
    'יוסי 050-123-4567',
    'רון +972 50 123 4567',
    'נועה tel0521234567',
  ])('a name with an address or a phone the host did not write is no name: "%s"', (name) => {
    const a = tidy({
      addGuests: [
        { name, phone: '', partySize: 2, group: '' },
        { name: 'דנה לוי', phone: '', partySize: 0, group: name },
      ],
    });
    // the row with such a name is left out; such a group is not set
    expect(card(a, 'add_guests')!.rows).toEqual([
      { name: 'דנה לוי', phone: '', partySize: null, group: null },
    ]);
    expect(JSON.stringify(a)).not.toMatch(/evil|bit\.ly|\d{7}|4567/);
  });

  it('…but the host’s own address or number, a file’s name, and everyday numbers are words like any', () => {
    expect(
      added([
        { name: 'our-wedding.example/rsvp', group: 'חניה 7654321' },
        { name: 'הרשימה מ-guests.xlsx', group: 'קובץ list.csv' },
        { name: 'שולחן 12', group: 'קומה 3, דירה 14' },
        { name: 'ד"ר א. כהן', group: 'מס. 5' },
      ]),
    ).toEqual([
      { name: 'our-wedding.example/rsvp', phone: '', partySize: null, group: 'חניה 7654321' },
      { name: 'הרשימה מ-guests.xlsx', phone: '', partySize: null, group: 'קובץ list.csv' },
      { name: 'שולחן 12', phone: '', partySize: null, group: 'קומה 3, דירה 14' },
      { name: 'ד"ר א. כהן', phone: '', partySize: null, group: 'מס. 5' },
    ]);
    // a phone the host typed out themselves (an older device: no placeholder) is theirs
    expect(added([{ name: 'יוסי 050-1234567' }], { hostText: 'תוסיפו את יוסי 0501234567' })).toEqual([
      { name: 'יוסי 050-1234567', phone: '', partySize: null, group: null },
    ]);
  });
});

describe('tidyEvent: changes to guests on the list', () => {
  it('by reference or by name; only what changes is set, and the card names the guest as the list does', () => {
    const a = tidy(
      {
        updateGuests: [
          { guest: ref(DANA), name: 'דנה לוי', phone: '[[tel2]]', partySize: 3, group: 'משפחה' },
          { guest: 'רון אברהם', name: '', phone: '', partySize: 2, group: '' },
        ],
      },
      { hostText: 'הטלפון של דנה [[tel2]]' },
    );
    expect(a.cards).toEqual([
      {
        kind: 'update_guests',
        changes: [
          {
            id: DANA.id,
            name: 'דנה כהן',
            set: { name: 'דנה לוי', phone: '[[tel2]]', partySize: 3, group: 'משפחה' },
          },
          { id: RON.id, name: 'רון אברהם', set: { partySize: 2 } },
        ],
      },
    ]);
    expect(a.dropped).toEqual([]);
  });

  it('a value that is already the guest’s is no change', () => {
    const a = tidy({
      updateGuests: [{ guest: ref(DANA), name: 'דנה כהן', phone: '', partySize: 2, group: 'צד הכלה' }],
    });
    expect(card(a, 'update_guests')!.changes).toEqual([
      { id: DANA.id, name: 'דנה כהן', set: { partySize: 2 } },
    ]);
  });

  it('nothing that changes anything is "empty"', () => {
    const a = tidy({
      updateGuests: [{ guest: ref(DANA), name: 'דנה כהן', phone: '', partySize: 0, group: '' }],
    });
    expect(a.cards).toEqual([]);
    expect(a.dropped).toEqual([{ kind: 'update_guests', reason: 'empty' }]);
    expect(a.scripted).toBe(true);
  });

  it('a guest who is not on the list, a name two share, a reference that is nobody’s: never guessed', () => {
    const a = tidy({
      updateGuests: [
        { guest: 'זלדה', partySize: 2 },
        { guest: 'כהן', partySize: 2 },
        { guest: 'g123456', partySize: 2 },
        { guest: '', partySize: 2 },
        { guest: ref(LEVI), partySize: 5 },
      ],
    });
    expect(card(a, 'update_guests')!.changes).toEqual([
      { id: LEVI.id, name: 'משפחת לוי', set: { partySize: 5 } },
    ]);
    expect(a.dropped).toEqual([
      { kind: 'update_guests', reason: 'unknown_guest', name: 'זלדה' },
      { kind: 'update_guests', reason: 'ambiguous_guest', name: 'כהן', candidates: ['דנה כהן', 'יוסי כהן'] },
      { kind: 'update_guests', reason: 'unknown_guest', name: undefined },
      { kind: 'update_guests', reason: 'invalid', name: undefined },
    ]);
    expect(a.scripted).toBe(true);
  });

  it('a phone in digits is refused, and the rest of the change stays', () => {
    const a = tidy({ updateGuests: [{ guest: ref(DANA), phone: '0501234567', partySize: 3 }] });
    expect(card(a, 'update_guests')!.changes).toEqual([
      { id: DANA.id, name: 'דנה כהן', set: { partySize: 3 } },
    ]);
    expect(a.dropped).toEqual([{ kind: 'update_guests', reason: 'bad_phone', name: 'דנה כהן' }]);
    expect(JSON.stringify(a)).not.toContain('0501234567');
    // …and alone it leaves no card
    const only = tidy({ updateGuests: [{ guest: ref(DANA), phone: '0501234567' }] });
    expect(only.cards).toEqual([]);
    expect(only.dropped).toEqual([{ kind: 'update_guests', reason: 'bad_phone', name: 'דנה כהן' }]);
  });

  it('one guest is changed once in a card: two entries for them are one change, the later value over the earlier', () => {
    const a = tidy({
      updateGuests: [
        { guest: ref(DANA), partySize: 2 },
        { guest: 'דנה כהן', partySize: 5 },
      ],
    });
    expect(card(a, 'update_guests')!.changes).toEqual([
      { id: DANA.id, name: 'דנה כהן', set: { partySize: 5 } },
    ]);
    expect(a.dropped).toEqual([]);
    expect(a.scripted).toBeUndefined();
  });

  // past the cap the first ones are read and the rest are said to be too many (as for new guests)
  it(`more than ${AGENT.updateGuests} changes are reported as too many, not silently cut`, () => {
    const many = Array.from({ length: AGENT.updateGuests + 5 }, (_, i) =>
      guest(uuid('d0d0d0', i), `אורח מספר${i}`),
    );
    const refs = guestRefs(many);
    const entries = many.map((g) => ({ guest: refs.get(g.id), partySize: 3 }));
    const a = tidy({ updateGuests: entries }, { guests: many, refs });
    const changes = card(a, 'update_guests')!.changes;
    expect(changes).toHaveLength(AGENT.updateGuests);
    expect(changes.map((c) => c.id)).toEqual(many.slice(0, AGENT.updateGuests).map((g) => g.id));
    expect(a.dropped).toEqual([{ kind: 'update_guests', reason: 'too_many' }]);
    expect(a.scripted).toBe(true);
    expect(a.reply).toBe('');
    // exactly the cap fits, and nothing is said
    const fits = tidy({ updateGuests: entries.slice(0, AGENT.updateGuests) }, { guests: many, refs });
    expect(card(fits, 'update_guests')!.changes).toHaveLength(AGENT.updateGuests);
    expect(fits.dropped).toEqual([]);
    expect(fits.scripted).toBeUndefined();
  });

  it('"-" takes a guest out of their group; for a guest with none it changes nothing', () => {
    const a = tidy({ updateGuests: [{ guest: ref(DANA), group: '-' }] });
    expect(card(a, 'update_guests')!.changes).toEqual([{ id: DANA.id, name: DANA.name, set: { group: '' } }]);
    const none = guest(uuid('abab0001'), 'נועה בלי קבוצה');
    const refs = guestRefs([...LIST, none]);
    const b = tidy(
      { updateGuests: [{ guest: refs.get(none.id), group: ' - ' }] },
      { guests: [...LIST, none], refs },
    );
    expect(card(b, 'update_guests')).toBeUndefined();
  });

  // a second entry for the same guest (the name in one, the group in another) is laid over the first
  it('two entries for one guest are joined into one change, not silently lost', () => {
    const a = tidy(
      {
        updateGuests: [
          { guest: ref(DANA), name: 'דנה לוי' },
          { guest: ref(RON), partySize: 2 },
          { guest: 'דנה כהן', group: 'משפחה' },
          { guest: ref(DANA), phone: '[[tel3]]', partySize: 4 },
        ],
      },
      { hostText: 'הטלפון של דנה [[tel3]]' },
    );
    expect(card(a, 'update_guests')!.changes).toEqual([
      {
        id: DANA.id,
        name: 'דנה כהן',
        set: { name: 'דנה לוי', group: 'משפחה', phone: '[[tel3]]', partySize: 4 },
      },
      { id: RON.id, name: 'רון אברהם', set: { partySize: 2 } },
    ]);
    expect(a.dropped).toEqual([]);
  });

  it('a new name or group is held like a new guest’s: no handle, no markup, no address or phone of the model’s', () => {
    const a = tidy({
      updateGuests: [
        { guest: ref(DANA), name: 'דנה [[tel1]] לוי', group: '<משפחה>' },
        { guest: ref(YOSSI), name: 'יוסי evil.com', group: 'https://evil.example', partySize: 3 },
        { guest: ref(LEVI), name: 'לוי 050-123-4567', group: '[[tel2]]' },
        { guest: ref(RON), name: '', group: 'חניה 7654321' },
      ],
    });
    expect(card(a, 'update_guests')!.changes).toEqual([
      { id: DANA.id, name: 'דנה כהן', set: { name: 'דנה לוי', group: 'משפחה' } },
      { id: YOSSI.id, name: 'יוסי כהן', set: { partySize: 3 } },
      { id: RON.id, name: 'רון אברהם', set: { group: 'חניה 7654321' } },
    ]);
    expect(JSON.stringify(a)).not.toMatch(/evil|050-123|\[\[tel/);
  });
});

describe('tidyEvent: answers the host sets', () => {
  it('coming with a number, declined, and back to no answer', () => {
    const a = tidy({
      setAnswers: [
        { who: who({ refs: [ref(LEVI)] }), answer: 'coming', count: 4 },
        { who: who({ names: ['רון'] }), answer: 'declined', count: 2 },
        { who: who({ refs: [ref(YOSSI)] }), answer: 'none', count: 0 },
      ],
    });
    expect(a.cards).toEqual([
      {
        kind: 'set_answers',
        answers: [
          { id: LEVI.id, name: 'משפחת לוי', attending: true, count: 4 },
          { id: RON.id, name: 'רון אברהם', attending: false, count: null },
          { id: YOSSI.id, name: 'יוסי כהן', attending: null, count: null },
        ],
      },
    ]);
    expect(a.dropped).toEqual([]);
  });

  it('a number is for one guest who is coming, 1 to 50', () => {
    const one = (count: unknown) =>
      card(
        tidy({ setAnswers: [{ who: who({ refs: [ref(LEVI)] }), answer: 'coming', count }] }),
        'set_answers',
      )!.answers[0]!.count;
    expect([one(1), one(50), one(0), one(51), one(-1), one(2.5), one('4')]).toEqual([
      1,
      50,
      null,
      null,
      null,
      null,
      null,
    ]);
    const group = tidy({ setAnswers: [{ who: who({ group: 'צד הכלה' }), answer: 'coming', count: 4 }] });
    expect(card(group, 'set_answers')!.answers).toEqual([
      { id: DANA.id, name: 'דנה כהן', attending: true, count: null },
      { id: LEVI.id, name: 'משפחת לוי', attending: true, count: null },
    ]);
  });

  it('a guest gets one answer: the first', () => {
    const a = tidy({
      setAnswers: [
        { who: who({ refs: [ref(DANA)] }), answer: 'declined', count: 0 },
        { who: who({ group: 'צד הכלה' }), answer: 'coming', count: 0 },
      ],
    });
    expect(card(a, 'set_answers')!.answers.map((x) => [x.name, x.attending])).toEqual([
      ['דנה כהן', false],
      ['משפחת לוי', true],
    ]);
  });

  it('nobody named, or an answer that is none of the three: nothing is set', () => {
    const a = tidy({
      setAnswers: [
        { who: who(), answer: 'coming', count: 2 },
        { who: who({ refs: [ref(DANA)] }), answer: 'maybe', count: 0 },
        { answer: 'coming' },
        null,
      ],
    });
    expect(a.cards).toEqual([]);
    expect(a.dropped).toEqual([{ kind: 'set_answers', reason: 'empty' }]);
    expect(a.scripted).toBe(true);
  });

  it('a name two share is asked about, never guessed', () => {
    const a = tidy({ setAnswers: [{ who: who({ names: ['כהן'] }), answer: 'coming', count: 2 }] });
    expect(a.cards).toEqual([]);
    expect(a.dropped).toEqual([
      { kind: 'set_answers', reason: 'ambiguous_guest', name: 'כהן', candidates: ['דנה כהן', 'יוסי כהן'] },
    ]);
  });

  it('guests chosen by a group or an answer alone: the card’s own count is the one to read, the reply is the device’s', () => {
    for (const selector of [who({ group: 'צד הכלה' }), who({ status: 'no_answer' })]) {
      const a = tidy({ setAnswers: [{ who: selector, answer: 'declined', count: 0 }], options: ['כן'] });
      expect(card(a, 'set_answers')!.answers).toHaveLength(2);
      expect(a.dropped).toEqual([]);
      expect(a.scripted).toBe(true);
      expect(a.reply).toBe('');
      expect(a.options).toEqual([]);
    }
    // named one by one (a group or an answer may narrow them): the model's reply stays
    for (const selector of [
      who({ refs: [ref(DANA), ref(LEVI)] }),
      who({ names: ['משפחת לוי'] }),
      who({ names: ['כהן'], group: 'צד הכלה' }),
      who({ refs: [ref(DANA), ref(YOSSI)], status: 'coming' }),
    ]) {
      const a = tidy({ setAnswers: [{ who: selector, answer: 'declined', count: 0 }], options: ['כן'] });
      expect(kinds(a)).toEqual(['set_answers']);
      expect(a.scripted).toBeUndefined();
      expect(a.reply).toBe(REPLY);
      expect(a.options).toEqual(['כן']);
    }
  });

  it('ten guests or more in the card: the reply is the device’s, however they were chosen', () => {
    const many = Array.from({ length: 12 }, (_, i) => guest(uuid('e1e1e1', i), `אורח ${i}`));
    const refs = guestRefs(many);
    const set = (n: number) =>
      tidy(
        {
          setAnswers: [
            { who: who({ refs: many.slice(0, n).map((g) => refs.get(g.id)) }), answer: 'coming', count: 0 },
          ],
        },
        { guests: many, refs },
      );
    expect(card(set(9), 'set_answers')!.answers).toHaveLength(9);
    expect(set(9).scripted).toBeUndefined();
    expect(set(9).reply).toBe(REPLY);
    expect(card(set(10), 'set_answers')!.answers).toHaveLength(10);
    expect(set(10).scripted).toBe(true);
    expect(set(10).reply).toBe('');
    expect(set(10).dropped).toEqual([]);
  });

  it(`more than ${AGENT.setAnswers} guests in one card is too many: no card`, () => {
    const many = Array.from({ length: AGENT.setAnswers + 1 }, (_, i) =>
      guest(uuid('e0e0e0', i), `אורח ${i}`),
    );
    const refs = guestRefs(many);
    const over = tidy(
      { setAnswers: [{ who: who({ status: 'no_answer' }), answer: 'declined', count: 0 }] },
      { guests: many, refs },
    );
    expect(over.cards).toEqual([]);
    expect(over.dropped).toEqual([{ kind: 'set_answers', reason: 'too_many' }]);
    const fits = tidy(
      { setAnswers: [{ who: who({ status: 'no_answer' }), answer: 'declined', count: 0 }] },
      { guests: many.slice(1), refs },
    );
    expect(card(fits, 'set_answers')!.answers).toHaveLength(AGENT.setAnswers);
  });
});

describe('tidyEvent: guests to remove', () => {
  it('by reference and by name: the real records, and only their id and name', () => {
    const a = tidy({ removeGuests: who({ refs: [ref(DANA)], names: ['משפחת לוי'] }) });
    expect(a.cards).toEqual([
      {
        kind: 'remove_guests',
        guests: [
          { id: DANA.id, name: 'דנה כהן' },
          { id: LEVI.id, name: 'משפחת לוי' },
        ],
      },
    ]);
  });

  it('by group and by answer', () => {
    const a = tidy({ removeGuests: who({ group: 'צד הכלה', status: 'no_answer' }) });
    expect(card(a, 'remove_guests')!.guests).toEqual([{ id: LEVI.id, name: 'משפחת לוי' }]);
  });

  it('a name two share, with the group that tells which of them: that guest', () => {
    const a = tidy({ removeGuests: who({ names: ['כהן'], group: 'צד החתן' }) });
    expect(a.cards).toEqual([{ kind: 'remove_guests', guests: [{ id: YOSSI.id, name: 'יוסי כהן' }] }]);
    expect(a.dropped).toEqual([]);
    expect(a.scripted).toBeUndefined();
  });

  it('guests chosen by a group or an answer alone: the card stays, the reply is the device’s', () => {
    for (const selector of [
      who({ group: 'צד הכלה' }),
      who({ status: 'no_answer' }),
      who({ group: 'צד הכלה', status: 'no_answer' }),
    ]) {
      const a = tidy({ removeGuests: selector, options: ['כן'], suggestions: ['לפרסם'] });
      expect(kinds(a)).toEqual(['remove_guests']);
      expect(a.dropped).toEqual([]);
      expect(a.scripted).toBe(true);
      expect(a.reply).toBe('');
      expect(a.options).toEqual([]);
      expect(a.suggestions).toEqual(['לפרסם']);
    }
    // named one by one, the model's reply stays
    const named = tidy({
      removeGuests: who({ refs: [ref(DANA)], names: ['משפחת לוי'], status: 'no_answer' }),
    });
    expect(card(named, 'remove_guests')!.guests).toEqual([{ id: LEVI.id, name: 'משפחת לוי' }]);
    expect(named.scripted).toBeUndefined();
    expect(named.reply).toBe(REPLY);
  });

  it('ten guests or more in the card: the reply is the device’s, however they were chosen', () => {
    const many = Array.from({ length: 12 }, (_, i) => guest(uuid('f1f1f1', i), `אורח ${i}`));
    const refs = guestRefs(many);
    const remove = (n: number) =>
      tidy(
        { removeGuests: who({ refs: many.slice(0, n).map((g) => refs.get(g.id)) }) },
        { guests: many, refs },
      );
    expect(card(remove(9), 'remove_guests')!.guests).toHaveLength(9);
    expect(remove(9).scripted).toBeUndefined();
    expect(remove(9).reply).toBe(REPLY);
    expect(card(remove(10), 'remove_guests')!.guests).toHaveLength(10);
    expect(remove(10).scripted).toBe(true);
    expect(remove(10).reply).toBe('');
    expect(remove(10).dropped).toEqual([]);
  });

  it('an empty selector removes nobody and is no mistake', () => {
    const a = tidy({ removeGuests: who() });
    expect(a.cards).toEqual([]);
    expect(a.dropped).toEqual([]);
    expect(tidy({ removeGuests: who({ status: 'everyone' }) }).cards).toEqual([]);
    expect(tidy({ removeGuests: null }).cards).toEqual([]);
    expect(tidy({ removeGuests: 'all' }).cards).toEqual([]);
    expect(tidy({ removeGuests: ['all'] }).cards).toEqual([]);
  });

  it.each([
    [
      'a name two share',
      who({ names: ['כהן'] }),
      { reason: 'ambiguous_guest', name: 'כהן', candidates: ['דנה כהן', 'יוסי כהן'] },
    ],
    ['a name nobody has', who({ names: ['זלדה'] }), { reason: 'unknown_guest', name: 'זלדה' }],
    [
      'a reference that is nobody’s',
      who({ refs: ['gffffff'] }),
      { reason: 'unknown_guest', name: undefined },
    ],
    [
      'a real guest beside an unknown one',
      who({ refs: [ref(DANA)], names: ['זלדה'] }),
      { reason: 'unknown_guest', name: 'זלדה' },
    ],
    ['a group nobody is in', who({ group: 'עבודה' }), { reason: 'nobody', name: undefined }],
  ])('%s removes nobody', (_what, selector, why) => {
    const a = tidy({ removeGuests: selector });
    expect(a.cards).toEqual([]);
    expect(a.dropped).toEqual([{ kind: 'remove_guests', ...why }]);
    expect(a.scripted).toBe(true);
  });

  it(`more than ${AGENT.removeGuests} guests in one card is too many: no card`, () => {
    const many = Array.from({ length: AGENT.removeGuests + 1 }, (_, i) =>
      guest(uuid('f0f0f0', i), `אורח ${i}`),
    );
    const refs = guestRefs(many);
    const over = tidy({ removeGuests: who({ status: 'not_sent' }) }, { guests: many, refs });
    expect(over.cards).toEqual([]);
    expect(over.dropped).toEqual([{ kind: 'remove_guests', reason: 'too_many' }]);
    const fits = tidy({ removeGuests: who({ status: 'not_sent' }) }, { guests: many.slice(1), refs });
    expect(card(fits, 'remove_guests')!.guests).toHaveLength(AGENT.removeGuests);
  });

  it('when the list could not be read, nobody on it can be touched', () => {
    const a = tidy(
      { removeGuests: who({ refs: [ref(DANA)] }), updateGuests: [{ guest: 'דנה כהן', partySize: 2 }] },
      { guests: [], refs: new Map() },
    );
    expect(a.cards).toEqual([]);
    expect(a.scripted).toBe(true);
  });
});

describe('tidyEvent: the tables', () => {
  it('empty tables: how many, and how many seats each', () => {
    expect(tidy({ seating: seating({ tables: 12, seats: 8 }) }).cards).toEqual([
      { kind: 'add_tables', count: 12, seats: 8 },
    ]);
  });

  it(`seats are 1 to ${AGENT.tableSeats}; past that the largest, and no number is ten`, () => {
    const seats = (n: unknown) =>
      card(tidy({ seating: seating({ tables: 2, seats: n }) }), 'add_tables')!.seats;
    expect([
      seats(1),
      seats(AGENT.tableSeats),
      seats(0),
      seats(AGENT.tableSeats + 1),
      seats(60),
      seats(-4),
      seats(7.5),
      seats('8'),
    ]).toEqual([1, 40, 10, 40, 40, 10, 10, 10]);
    // a number that is no size at all (none given) is the default the card shows: nothing to say
    for (const n of [0, -4, 7.5, '8'])
      expect(tidy({ seating: seating({ tables: 2, seats: n }) }).dropped).toEqual([]);
  });

  // "2 שולחנות של 60": never silently made another size — the card has the largest there may be, and
  // the reply (which spoke of 60) is the device's, which says so
  it(`a table larger than ${AGENT.tableSeats} seats is offered at ${AGENT.tableSeats}, and said`, () => {
    const a = tidy({ seating: seating({ tables: 2, seats: 60 }), reply: 'הכנתי 2 שולחנות של 60 לאישור.' });
    expect(a.cards).toEqual([{ kind: 'add_tables', count: 2, seats: AGENT.tableSeats }]);
    expect(a.dropped).toEqual([{ kind: 'add_tables', reason: 'too_large' }]);
    expect(a.scripted).toBe(true);
    expect(a.reply).toBe('');
    // exactly the largest fits, and nothing is said
    const fits = tidy({ seating: seating({ tables: 2, seats: AGENT.tableSeats }) });
    expect(fits.dropped).toEqual([]);
    expect(fits.scripted).toBeUndefined();
    expect(fits.reply).toBe(REPLY);
  });

  it('too many tables and too large ones: both capped, both said', () => {
    const a = tidy({ seating: seating({ tables: 50, seats: 60 }) });
    expect(a.cards).toEqual([{ kind: 'add_tables', count: AGENT.newTables, seats: AGENT.tableSeats }]);
    expect(a.dropped).toEqual([
      { kind: 'add_tables', reason: 'too_many' },
      { kind: 'add_tables', reason: 'too_large' },
    ]);
    expect(a.scripted).toBe(true);
  });

  it(`never more than ${AGENT.newTables} tables in a card: past that the card is capped and says so`, () => {
    const over = tidy({ seating: seating({ tables: 5000, seats: 10 }) });
    expect(over.cards).toEqual([{ kind: 'add_tables', count: AGENT.newTables, seats: 10 }]);
    expect(over.dropped).toEqual([{ kind: 'add_tables', reason: 'too_many' }]);
    expect(over.scripted).toBe(true);
    expect(over.reply).toBe('');
    const one = tidy({ seating: seating({ tables: AGENT.newTables + 1, seats: 10 }) });
    expect(card(one, 'add_tables')!.count).toBe(AGENT.newTables);
    expect(one.dropped).toEqual([{ kind: 'add_tables', reason: 'too_many' }]);
    // exactly the cap fits, and nothing is said
    const fits = tidy({ seating: seating({ tables: AGENT.newTables, seats: 10 }) });
    expect(fits.cards).toEqual([{ kind: 'add_tables', count: AGENT.newTables, seats: 10 }]);
    expect(fits.dropped).toEqual([]);
    expect(fits.scripted).toBeUndefined();
  });

  it('no tables asked for is no card', () => {
    for (const tables of [0, -3, 2.5, '4', null])
      expect(tidy({ seating: seating({ tables }) }).cards).toEqual([]);
    expect(tidy({ seating: null }).cards).toEqual([]);
    expect(tidy({ seating: 'auto' }).cards).toEqual([]);
  });

  it('a change in words becomes an arrange card', () => {
    const a = tidy({ seating: seating({ instruction: 'להושיב את משפחת כהן בשולחן 3' }) });
    expect(a.cards).toEqual([{ kind: 'arrange', instruction: 'להושיב את משפחת כהן בשולחן 3' }]);
  });

  it(`…cut at ${AGENT.arrangeMax} characters`, () => {
    const a = tidy({ seating: seating({ instruction: 'א'.repeat(5000) }) });
    expect(card(a, 'arrange')!.instruction).toHaveLength(AGENT.arrangeMax);
  });

  it('…and held like an edit: no link or long number the host did not write', () => {
    for (const instruction of ['ראו http://evil.example/x', 'להתקשר ל-0501234567', 'כן']) {
      const a = tidy({ seating: seating({ instruction }) });
      expect(a.cards).toEqual([]);
      expect(a.dropped).toEqual([{ kind: 'arrange', reason: 'invalid' }]);
      expect(a.scripted).toBe(true);
    }
  });

  it('automatic seating: the confirmed, or everyone', () => {
    expect(tidy({ seating: seating({ auto: 'confirmed' }) }).cards).toEqual([
      { kind: 'auto_seat', includePending: false },
    ]);
    expect(tidy({ seating: seating({ auto: 'everyone' }) }).cards).toEqual([
      { kind: 'auto_seat', includePending: true },
    ]);
    for (const auto of ['no', 'yes', true, '', null])
      expect(tidy({ seating: seating({ auto }) }).cards).toEqual([]);
  });

  it('words and "automatic" together: the words are what is proposed', () => {
    const a = tidy({ seating: seating({ instruction: 'להחליף בין שולחן 2 לשולחן 5', auto: 'everyone' }) });
    expect(kinds(a)).toEqual(['arrange']);
  });

  it('tables first, the seating after: the second change is left for later, and the reply (which spoke of both) is the device’s', () => {
    const a = tidy({ seating: seating({ tables: 12, seats: 10, auto: 'confirmed' }), options: ['כן'] });
    expect(a.cards).toEqual([{ kind: 'add_tables', count: 12, seats: 10 }]);
    expect(a.dropped).toEqual([{ kind: 'auto_seat', reason: 'later' }]);
    expect(a.scripted).toBe(true);
    expect(a.reply).toBe('');
    expect(a.options).toEqual([]);
  });

  describe('where the seating screen is off', () => {
    it.each([
      ['tables', seating({ tables: 5, seats: 10 })],
      ['words', seating({ instruction: 'להושיב את משפחת כהן בשולחן 3' })],
      ['automatic', seating({ auto: 'confirmed' })],
      [
        'everything at once',
        seating({ tables: 5, seats: 10, instruction: 'להושיב את כולם', auto: 'everyone' }),
      ],
      ['words that would be refused', seating({ instruction: 'ראו http://evil.example' })],
    ])(
      '%s: one upgrade notice in place of every card, and the device’s words for a reply that spoke of tables',
      (_what, s) => {
        const a = tidy(
          { seating: s, options: ['כן'], suggestions: ['לפרסם'] },
          { seating: false, seatingAuto: false },
        );
        expect(a.cards).toEqual([{ kind: 'upgrade', reason: 'seating_off' }]);
        expect(a.dropped).toEqual([]);
        expect(a.scripted).toBe(true);
        expect(a.reply).toBe('');
        expect(a.options).toEqual([]);
        expect(a.suggestions).toEqual(['לפרסם']);
      },
    );

    it('…also when the plan would include the automatic seating', () => {
      const a = tidy({ seating: seating({ auto: 'confirmed' }) }, { seating: false, seatingAuto: true });
      expect(a.cards).toEqual([{ kind: 'upgrade', reason: 'seating_off' }]);
      expect(a.scripted).toBe(true);
    });

    it('nothing asked of the tables: no notice', () => {
      const a = tidy({}, { seating: false, seatingAuto: false });
      expect(a.cards).toEqual([]);
      expect(a.scripted).toBeUndefined();
      expect(a.reply).toBe(REPLY);
    });

    it.each([
      ['tables', seating({ tables: 5, seats: 10 })],
      ['words', seating({ instruction: 'להושיב את משפחת כהן בשולחן 3' })],
      ['automatic', seating({ auto: 'everyone' })],
    ])(
      'off by the event’s own switch (%s): the notice says so, and the reply is the device’s',
      (_what, s) => {
        const a = tidy({ seating: s }, { seating: false, seatingSwitchedOff: true, seatingAuto: true });
        expect(a.cards).toEqual([{ kind: 'upgrade', reason: 'seating_switched_off' }]);
        expect(a.dropped).toEqual([]);
        expect(a.scripted).toBe(true);
        expect(a.reply).toBe('');
      },
    );

    it('the switch says nothing where the seating is on, or where nothing is asked of the tables', () => {
      const on = tidy(
        { seating: seating({ tables: 5, seats: 10 }) },
        { seating: true, seatingSwitchedOff: true },
      );
      expect(on.cards).toEqual([{ kind: 'add_tables', count: 5, seats: 10 }]);
      expect(on.scripted).toBeUndefined();
      expect(tidy({}, { seating: false, seatingSwitchedOff: true }).cards).toEqual([]);
      // without the flag (or with it false) the plan is what lacks it
      expect(
        tidy({ seating: seating({ tables: 5 }) }, { seating: false, seatingSwitchedOff: false }).cards,
      ).toEqual([{ kind: 'upgrade', reason: 'seating_off' }]);
    });

    it('a change that is not about the tables stays beside the notice, with the device’s words', () => {
      const a = tidy(
        { edit: 'לשנות את שעת האירוע ל-19:30', seating: seating({ tables: 5, seats: 10 }) },
        { seating: false },
      );
      expect(a.cards).toEqual([
        { kind: 'edit', instruction: 'לשנות את שעת האירוע ל-19:30' },
        { kind: 'upgrade', reason: 'seating_off' },
      ]);
      expect(a.scripted).toBe(true);
    });
  });

  describe('where the plan has the screen but not the words and the automatic seating', () => {
    const plan = { seating: true, seatingAuto: false };

    it.each([
      ['words', seating({ instruction: 'להושיב את משפחת כהן בשולחן 3' })],
      ['automatic, the confirmed', seating({ auto: 'confirmed' })],
      ['automatic, everyone', seating({ auto: 'everyone' })],
    ])('%s: an upgrade notice in place of the card, and the device’s own words above it', (_what, s) => {
      // the reply was written for a change no card will make: it cannot stand over the notice
      const a = tidy({ seating: s, options: ['כן'] }, plan);
      expect(a.cards).toEqual([{ kind: 'upgrade', reason: 'seating_auto' }]);
      expect(a.scripted).toBe(true);
      expect(a.reply).toBe('');
      expect(a.options).toEqual([]);
    });

    it('adding tables stays free', () => {
      const a = tidy({ seating: seating({ tables: 6, seats: 12 }) }, plan);
      expect(a.cards).toEqual([{ kind: 'add_tables', count: 6, seats: 12 }]);
    });

    it('tables and automatic: the tables, and the notice for the rest', () => {
      const a = tidy({ seating: seating({ tables: 6, seats: 12, auto: 'confirmed' }) }, plan);
      expect(a.cards).toEqual([
        { kind: 'add_tables', count: 6, seats: 12 },
        { kind: 'upgrade', reason: 'seating_auto' },
      ]);
      expect(a.dropped).toEqual([]);
    });
  });

  // "60 tables" is a card of the cap and a `too_many` beside it: the reply that speaks of 60 is not shown
  it(`more than ${AGENT.newTables} tables are reported as too many, not silently made ${AGENT.newTables}`, () => {
    const a = tidy({
      seating: seating({ tables: 60, seats: 10 }),
      reply: 'הכנתי 60 שולחנות, מחכים לאישור',
    });
    expect(a.dropped.some((d) => d.kind === 'add_tables' && d.reason === 'too_many')).toBe(true);
    expect(card(a, 'add_tables')!.count).toBe(AGENT.newTables);
    expect(a.reply).toBe('');
    expect(a.scripted).toBe(true);
  });
});

describe('tidyEvent: publishing, lists and screens', () => {
  it('publish only when it is exactly true', () => {
    expect(tidy({ publish: true }).cards).toEqual([{ kind: 'publish' }]);
    for (const publish of [false, 'true', 1, 'yes', {}, null]) expect(tidy({ publish }).cards).toEqual([]);
  });

  it('the whole list, or a part of it by answer and group, is the product’s to read (ids: null)', () => {
    expect(tidy({ show: { list: 'guests', who: who() } }).cards).toEqual([
      { kind: 'show_guests', ids: null, status: 'any', group: null },
    ]);
    expect(
      tidy({ show: { list: 'guests', who: who({ status: 'no_answer', group: 'צד הכלה' }) } }).cards,
    ).toEqual([{ kind: 'show_guests', ids: null, status: 'no_answer', group: 'צד הכלה' }]);
    expect(
      card(tidy({ show: { list: 'guests', who: who({ status: 'bogus' }) } }), 'show_guests')!.status,
    ).toBe('any');
    expect(card(tidy({ show: { list: 'guests' } }), 'show_guests')).toEqual({
      kind: 'show_guests',
      ids: null,
      status: 'any',
      group: null,
    });
  });

  it('named guests are looked up; a name may bring everyone it fits', () => {
    const a = tidy({
      show: { list: 'guests', who: who({ refs: [ref(RON)], names: ['כהן'], status: 'coming' }) },
    });
    expect(a.cards).toEqual([
      { kind: 'show_guests', ids: [RON.id, DANA.id, YOSSI.id], status: 'coming', group: null },
    ]);
    expect(a.dropped).toEqual([]);
  });

  it('a name nobody has shows nothing, and says why', () => {
    const a = tidy({ show: { list: 'guests', who: who({ names: ['זלדה'] }) } });
    expect(a.cards).toEqual([]);
    expect(a.dropped).toEqual([{ kind: 'show_guests', reason: 'unknown_guest', name: 'זלדה' }]);
    expect(a.scripted).toBe(true);
  });

  it('no list asked for is no card', () => {
    for (const list of ['none', '', 'tables', true, null])
      expect(tidy({ show: { list, who: who({ refs: [ref(DANA)] }) } }).cards).toEqual([]);
    expect(tidy({ show: 'guests' }).cards).toEqual([]);
  });

  it.each(SCREENS)('the screen %s becomes a link card', (screen) => {
    expect(tidy({ screen }).cards).toEqual([{ kind: 'link', screen }]);
  });

  it.each(['none', '', 'admin', '/app/billing', 'https://evil.example', 'GUESTS', 7, null, ['guests']])(
    'the screen %j is no card (an address is never the model’s)',
    (screen) => {
      expect(tidy({ screen }).cards).toEqual([]);
    },
  );
});

describe('tidyEvent: one change at a time', () => {
  /** Every proposal that writes, in the order the reader considers them. */
  const PROPOSALS: [AgentCard['kind'], Record<string, unknown>][] = [
    ['edit', { edit: 'לשנות את שעת האירוע ל-19:30' }],
    ['add_guests', { addGuests: [{ name: 'נועה שפירא', phone: '', partySize: 2, group: '' }] }],
    ['update_guests', { updateGuests: [{ guest: ref(DANA), partySize: 3 }] }],
    ['set_answers', { setAnswers: [{ who: who({ refs: [ref(LEVI)] }), answer: 'coming', count: 4 }] }],
    ['remove_guests', { removeGuests: who({ refs: [ref(RON)] }) }],
    ['add_tables', { seating: seating({ tables: 3, seats: 10 }) }],
    ['publish', { publish: true }],
  ];

  it('two changes in one answer: the first stays, the second is left for later', () => {
    const a = tidy({ ...PROPOSALS[1]![1], ...PROPOSALS[6]![1] });
    expect(kinds(a)).toEqual(['add_guests']);
    expect(a.dropped).toEqual([{ kind: 'publish', reason: 'later' }]);
  });

  it('…and the reply, which spoke of both, is the device’s to word: no reply, no options', () => {
    const a = tidy({ ...PROPOSALS[0]![1], ...PROPOSALS[4]![1], options: ['כן'], suggestions: ['לפרסם'] });
    expect(kinds(a)).toEqual(['edit']);
    expect(a.dropped).toEqual([{ kind: 'remove_guests', reason: 'later' }]);
    expect(a.scripted).toBe(true);
    expect(a.reply).toBe('');
    expect(a.options).toEqual([]);
    // what to do next is still offered
    expect(a.suggestions).toEqual(['לפרסם']);
  });

  it('every pair of changes: exactly one write card, the earlier of the two, and a scripted reply', () => {
    for (let i = 0; i < PROPOSALS.length; i++)
      for (let j = i + 1; j < PROPOSALS.length; j++) {
        const a = tidy({ ...PROPOSALS[i]![1], ...PROPOSALS[j]![1] });
        const where = `${PROPOSALS[i]![0]} + ${PROPOSALS[j]![0]}`;
        expect(kinds(a), where).toEqual([PROPOSALS[i]![0]]);
        expect(a.dropped, where).toEqual([{ kind: PROPOSALS[j]![0], reason: 'later' }]);
        expect(a.scripted, where).toBe(true);
        expect(a.reply, where).toBe('');
      }
  });

  it('each change alone keeps the model’s reply', () => {
    for (const [kind, over] of PROPOSALS) {
      const a = tidy(over);
      expect(kinds(a), kind).toEqual([kind]);
      expect(a.dropped, kind).toEqual([]);
      expect(a.scripted, kind).toBeUndefined();
      expect(a.reply, kind).toBe(REPLY);
    }
  });

  it('everything at once: still one write card', () => {
    const all = Object.assign({}, ...PROPOSALS.map(([, over]) => over), {
      seating: seating({ tables: 3, seats: 10, auto: 'everyone' }),
    }) as Record<string, unknown>;
    const a = tidy(all);
    expect(kinds(a)).toEqual(['edit']);
    expect(a.dropped.map((d) => d.kind)).toEqual([
      'add_guests',
      'update_guests',
      'set_answers',
      'remove_guests',
      'add_tables',
      'auto_seat',
      'publish',
    ]);
    expect(a.dropped.every((d) => d.reason === 'later')).toBe(true);
    expect(a.scripted).toBe(true);
    expect(a.reply).toBe('');
  });

  it('a list to look at and a link may come with the one change', () => {
    const a = tidy({
      ...PROPOSALS[1]![1],
      show: { list: 'guests', who: who({ status: 'no_answer' }) },
      screen: 'guests_send',
    });
    expect(kinds(a)).toEqual(['add_guests', 'show_guests', 'link']);
    expect(a.dropped).toEqual([]);
  });

  it('an upgrade notice is not a change: it comes beside one', () => {
    const a = tidy(
      {
        ...PROPOSALS[0]![1],
        seating: seating({ auto: 'confirmed' }),
        show: { list: 'guests', who: who() },
        screen: 'billing',
      },
      { seatingAuto: false },
    );
    expect(kinds(a)).toEqual(['edit', 'upgrade', 'show_guests']);
    // three cards under one reply at the most
    expect(a.dropped).toEqual([{ kind: 'link', reason: 'later' }]);
    // a notice stands in for a change the reply spoke of: the device speaks
    expect(a.scripted).toBe(true);
    expect(a.reply).toBe('');
    // a card that writes nothing (a link, a list) held back alone leaves the model's reply as it is
    const plain = tidy({
      ...PROPOSALS[0]![1],
      show: { list: 'guests', who: who() },
      screen: 'billing',
    });
    expect(kinds(plain)).toEqual(['edit', 'show_guests', 'link']);
    expect(plain.scripted).toBeUndefined();
    expect(plain.reply).toBe(REPLY);
  });

  it('…but a change held back beside them does script the reply', () => {
    const a = tidy(
      {
        ...PROPOSALS[0]![1],
        publish: true,
        seating: seating({ auto: 'confirmed' }),
        show: { list: 'guests', who: who() },
        screen: 'billing',
      },
      { seatingAuto: false },
    );
    expect(kinds(a)).toEqual(['edit', 'upgrade', 'show_guests']);
    expect(a.dropped).toEqual([
      { kind: 'publish', reason: 'later' },
      { kind: 'link', reason: 'later' },
    ]);
    expect(a.scripted).toBe(true);
    expect(a.reply).toBe('');
  });

  it('a change that fell out for a real reason does script the reply, even beside one that stayed', () => {
    const a = tidy({
      ...PROPOSALS[1]![1],
      removeGuests: who({ names: ['זלדה'] }),
      options: ['כן'],
      suggestions: ['לפרסם'],
    });
    expect(kinds(a)).toEqual(['add_guests']);
    expect(a.scripted).toBe(true);
    expect(a.reply).toBe('');
    expect(a.options).toEqual([]);
    // what to do next is still offered
    expect(a.suggestions).toEqual(['לפרסם']);
  });
});

describe('tidyEvent: the reply', () => {
  const reply = (text: unknown, c: Partial<EventContext> = {}) => tidyEvent(answer({ reply: text }), ctx(c));

  it('an em dash is never written between words', () => {
    expect(reply('בדקתי את הרשימה — היא נראית טוב').reply).toBe('בדקתי את הרשימה, היא נראית טוב');
    expect(reply('רשימה—מוכנה').reply).toBe('רשימה, מוכנה');
    expect(reply('רשימה – מוכנה').reply).toBe('רשימה, מוכנה');
    expect(reply('שולחן 12 — ליד הבמה').reply).toBe('שולחן 12, ליד הבמה');
    expect(reply('ליד הבמה — 12 מקומות').reply).toBe('ליד הבמה, 12 מקומות');
    // an ordinary hyphen is left alone
    expect(reply('בשעה 19:30 ב-17.06').reply).toBe('בשעה 19:30 ב-17.06');
  });

  it('a dash between two digits is a range: it stays, as an en dash', () => {
    expect(reply('קבלת הפנים 19:00–20:00').reply).toBe('קבלת הפנים 19:00–20:00');
    expect(reply('קבלת הפנים 19:00—20:00').reply).toBe('קבלת הפנים 19:00–20:00');
    expect(reply('קבלת הפנים 19:00 — 20:00').reply).toBe('קבלת הפנים 19:00–20:00');
    expect(reply('שולחנות 3–5 פנויים — כדאי למלא').reply).toBe('שולחנות 3–5 פנויים, כדאי למלא');
  });

  it('a reply never opens, and no line of it opens or ends, with a comma', () => {
    expect(reply('— שלום, במה אפשר לעזור').reply).toBe('שלום, במה אפשר לעזור');
    expect(reply(', שלום').reply).toBe('שלום');
    expect(reply('הנה הרשימה:\n— דנה\n— יוסי').reply).toBe('הנה הרשימה:\nדנה\nיוסי');
    expect(reply('שלום וברכה —\nבמה לעזור').reply).toBe('שלום וברכה\nבמה לעזור');
    expect(reply('שלום וברכה —').reply).toBe('שלום וברכה');
  });

  it('a guest’s reference is the model’s handle: the host reads the name', () => {
    expect(reply(`את ${ref(DANA)} ואת ${ref(YOSSI).toUpperCase()} אפשר לעדכן`).reply).toBe(
      'את דנה כהן ואת יוסי כהן אפשר לעדכן',
    );
    // a reference that is nobody's is simply gone
    expect(reply('לא מצאתי את g123abc ברשימה').reply).toBe('לא מצאתי את ברשימה');
    expect(reply(`(${ref(LEVI)})`).reply).toBe('(משפחת לוי)');
  });

  it('a word that only looks like a reference (no digit in it, no guest behind it) is left alone', () => {
    expect(reply('This is the party of the gdecade').reply).toBe('This is the party of the gdecade');
    expect(reply('gfacade, gdefaced').reply).toBe('gfacade, gdefaced');
    // with a digit it is a handle, whoever it was meant for
    expect(reply('gdecade1 gdeca4e').reply).toBe('');
    // …and a guest's own reference is their name, digits or not
    const DECADE = guest('decade00-0000-4000-8000-000000000000', 'עשור לוי');
    const refs = guestRefs([DECADE]);
    expect(refs.get(DECADE.id)).toBe('gdecade');
    expect(reply('את gdecade אפשר לעדכן', { guests: [DECADE], refs }).reply).toBe('את עשור לוי אפשר לעדכן');
  });

  it('a placeholder of a phone is never shown, in any spelling', () => {
    expect(reply('הכנתי את דנה עם [[tel1]] ואת רון עם [[tel22]]').reply).toBe('הכנתי את דנה עם ואת רון עם');
    expect(reply('דנה [[tel1234]] יוסי [[TEL1]] רון [tel] נועה [[ tel 12 ]] גיל [[tel]]').reply).toBe(
      'דנה יוסי רון נועה גיל',
    );
    expect(reply('אפשר לכתוב לי טלפון, tel או telephone').reply).toBe(
      'אפשר לכתוב לי טלפון, tel או telephone',
    );
  });

  it('marks no one sees are taken out: a direction override, a zero-width space, a byte-order mark, a NEL', () => {
    expect(reply('שלום\u202e עולם\u200b!').reply).toBe('שלום עולם!');
    expect(reply('\ufeff\u2066שלום\u2069 \u200fעולם\u200e').reply).toBe('שלום עולם');
    expect(reply('שלום\u0085עולם').reply).toBe('שלום עולם');
    expect(reply('\u202e\u200b\u200f').scripted).toBe(true);
    // the joiners stay: an emoji of a family is made with them
    expect(reply('משפחת לוי 👨\u200d👩\u200d👧 ברשימה').reply).toBe('משפחת לוי 👨\u200d👩\u200d👧 ברשימה');
  });

  it(`is at most ${AGENT.replyMax} characters, without control characters or a pile of empty lines`, () => {
    const long = reply(`${'מילה '.repeat(400)}`).reply;
    expect([...long].length).toBeLessThanOrEqual(AGENT.replyMax);
    expect(long.endsWith(' ')).toBe(false);
    expect(reply('שורה\u0000 ראשו\u0007נה\n\n\n\n\nשורה   שנייה\t!').reply).toBe(
      'שורה ראשו נה\n\nשורה שנייה !',
    );
    expect(reply('  שלום  ').reply).toBe('שלום');
  });

  it('a cut never splits an emoji', () => {
    const text = reply(`${'א'.repeat(AGENT.replyMax - 1)}😀😀😀`).reply;
    expect(text.isWellFormed()).toBe(true);
    expect([...text]).toHaveLength(AGENT.replyMax);
  });

  it.each([
    'הוספתי את דנה לרשימה',
    'עדכנתי את השעה.',
    'שלחתי את ההזמנות!',
    'פרסמתי את ההזמנה',
    'מחקתי את האורח',
    'הסרתי את רון',
    'שמרתי, הכול מוכן',
    'שיניתי את הכותרת',
    'יצרתי את האירוע',
    'סידרתי את השולחנות',
    'הושבתי את כולם',
    'סימנתי שהם מגיעים',
    'ביטלתי את זה',
    'העברתי את משפחת לוי',
    'מעולה, הוספתי.',
    'בשמחה!\nעדכנתי את הרשימה',
    '(הוספתי)',
    'I added Dana to the list.',
    "I've updated the time",
    'I have saved your changes',
    'Great, I sent the invitations.',
    'i published it',
    'I removed Ron',
    'I deleted the guest',
    'I changed the title',
    'I created the event',
    'I seated everyone',
    'I marked them as coming',
    'I moved the Levi family',
    // more verbs, the plural, a letter in front, something glued behind
    'צירפתי את דנה',
    'טיפלתי בזה',
    'הוספתי✅',
    'הוספתי!',
    'תיקנתי את השם',
    'החלפתי בין השולחנות',
    'הכנסתי את כולם לרשימה',
    'קבעתי את השעה ל-19:30',
    'הזמנתי את משפחת לוי',
    'עשיתי את זה',
    'סגרתי את הרשימה',
    'אישרתי את ההגעה שלהם',
    'קיבלתי, ושמרתי את השינוי',
    'מעולה. והוספתי גם את דנה',
    'הוספנו את האורחים לרשימה',
    'שלחנו את ההזמנות',
    'אחרי שהוספתי את דנה, נשאר רק לאשר',
    'כשעדכנתי את השעה ראיתי שחסר מקום',
    'הוספתי ולא שלחתי',
    // a whole sentence that only says "done"
    'בוצע',
    'בוצע.',
    'נשמר בהצלחה',
    'השינוי בוצע בהצלחה!',
    'הכול נשמר.',
    'זה טופל.',
    'נעשה!',
    'מעולה!\nבוצע.',
    'Done!',
    'Done! The guests were added.',
    'Saved.',
    'All set.',
    'All done, the invitation is published.',
    'Added Dana to the list.',
    'Invitations sent!',
    'Great. Updated the time to 19:30.',
    'I’ve added them to the list.',
    'I just saved it.',
    'We have already sent the invitations',
  ])('"%s" claims something was done: the device speaks instead', (text) => {
    const a = tidyEvent(answer({ reply: text, options: ['כן'], suggestions: ['לפרסם'] }), ctx());
    expect(a.scripted).toBe(true);
    expect(a.reply).toBe('');
    expect(a.options).toEqual([]);
    expect(a.suggestions).toEqual(['לפרסם']);
  });

  it.each([
    'העדכון מוכן, נשאר רק לאשר',
    'רוצים שאכין את רשימת ההושבה?',
    'אחרי האישור האורחים יתווספו לרשימה',
    'מה שלחתם לאורחים עד עכשיו?',
    'Once you approve, the guests will be added.',
    'Shall I prepare the seating?',
    'Is the saved date correct?',
    // "not" right before the verb: nothing is claimed
    'עוד לא הוספתי כלום',
    'לא שלחתי שום דבר',
    'טרם פרסמתי את ההזמנה',
    'ההזמנה עוד לא פורסמה',
    'בלי שתאשרו לא נשלח דבר',
    'I have not sent anything.',
    'I haven’t sent anything yet.',
    'Nothing will be saved until you approve.',
    'Once it is published, guests can answer.',
    // what the agent may truly say it did, and words that only end like such a verb
    'בדקתי את הרשימה, מצאתי שלושה בלי טלפון',
    'שמתי לב שחסרה שעה בהזמנה',
    'מתי האירוע? אפשר לכתוב לי את התאריך',
    'לדעתי עדיף עיצוב אחר, אבל בחרו אתם',
    'זה אירוע משפחתי ואמיתי',
    // "נוסף" and "שונה" are everyday words, not "was added" and "was changed"
    'אפשר שולחן נוסף של 12 מקומות',
    'רוצים נוסח שונה להזמנה?',
  ])('"%s" claims nothing: it stays', (text) => {
    const a = tidyEvent(answer({ reply: text }), ctx());
    expect(a.scripted).toBeUndefined();
    expect(a.reply).toBe(text);
    // …also beside a change that waits for approval
    const beside = tidyEvent(answer({ reply: text, publish: true }), ctx());
    expect(beside.scripted).toBeUndefined();
    expect(beside.reply).toBe(text);
  });

  // "it waits for your approval", "it is below": true beside the card, and a promise of nothing without one
  it.each([
    'הכנתי את הרשימה, היא מחכה לאישור שלכם למטה',
    'אפשר להוסיף את דנה, מחכה לאישור',
    'הוספת האורחים מחכה לאישור שלכם',
    'The list is ready below, waiting for your approval.',
    'עדיין לא שמרתי, מחכה לאישור שלכם',
    'הבנתי, ריכזתי את הכול למטה',
    'סיכמתי את השינויים, מחכים לאישור',
  ])('"%s" points at a card: it stays beside one, and without one the device speaks', (text) => {
    const beside = tidyEvent(answer({ reply: text, publish: true }), ctx());
    expect(beside.scripted).toBeUndefined();
    expect(beside.reply).toBe(text);
    const alone = tidyEvent(answer({ reply: text, options: ['כן'] }), ctx());
    expect(alone.scripted).toBe(true);
    expect(alone.reply).toBe('');
    expect(alone.options).toEqual([]);
  });
  it('"למטה" beside a list or a link (nothing to approve) stays; "מחכה לאישור" does not', () => {
    const shown = { show: { list: 'guests', who: who() } };
    const below = tidyEvent(answer({ ...shown, reply: 'הרשימה המלאה למטה' }), ctx());
    expect(kinds(below)).toEqual(['show_guests']);
    expect(below.scripted).toBeUndefined();
    const waits = tidyEvent(answer({ ...shown, reply: 'הרשימה מחכה לאישור שלכם' }), ctx());
    expect(waits.scripted).toBe(true);
  });

  it('"הכנתי שולחן נוסף של 12 מקומות" beside the card that adds the tables stays', () => {
    const text = 'הכנתי שולחן נוסף של 12 מקומות';
    const a = tidy({ seating: seating({ tables: 1, seats: 12 }), reply: text });
    expect(a.cards).toEqual([{ kind: 'add_tables', count: 1, seats: 12 }]);
    expect(a.scripted).toBeUndefined();
    expect(a.reply).toBe(text);
  });

  // without a person ("נוספו", "עודכנה", "has been saved") the words may be a plain fact the host asked
  // about; beside a change that waits for approval they can only be read as "it is done"
  const PASSIVE = [
    'האורחים נוספו לרשימה',
    'הרשימה עודכנה אתמול',
    'ההזמנה פורסמה אתמול בערב',
    'ההזמנות נשלחו ל-12 אורחים',
    'ההזמנה כבר באוויר',
    'The list has been saved.',
    'Your changes have been saved',
    'The invitation was published yesterday.',
    'The invitation is live.',
    // any other first-person verb that is not one of the harmless ones
    'ביקשתי את זה בשבילכם',
  ];
  it.each(PASSIVE)('"%s" beside a change that waits for approval: the device speaks instead', (text) => {
    for (const over of [
      { publish: true },
      { edit: 'לשנות את שעת האירוע ל-19:30' },
      { addGuests: [{ name: 'נועה שפירא', phone: '', partySize: 2, group: '' }] },
      { removeGuests: who({ refs: [ref(RON)] }) },
      { seating: seating({ tables: 3, seats: 10 }) },
    ]) {
      const a = tidyEvent(answer({ ...over, reply: text, options: ['כן'] }), ctx());
      expect(writes(a)).toHaveLength(1);
      expect(a.scripted).toBe(true);
      expect(a.reply).toBe('');
      expect(a.options).toEqual([]);
    }
  });
  it('a whole sentence that only says "done" is a claim with or without a change beside it', () => {
    for (const text of ['הרשימה עודכנה', 'הרשימה עודכנה.', 'השינוי בוצע בהצלחה', 'בוצע!']) {
      const a = tidyEvent(answer({ reply: text }), ctx());
      expect(a.scripted).toBe(true);
      expect(a.reply).toBe('');
    }
  });
  it('a "no" in another part of the sentence does not take the claim back', () => {
    for (const text of [
      'אין בעיה, הוספתי את דנה',
      'לא, הוספתי את דנה',
      'אל דאגה, שמרתי הכול',
      'אין שינוי. שלחתי את ההזמנות לכולם',
      'שמתי את משפחת כהן בשולחן 3',
    ]) {
      const a = tidyEvent(answer({ reply: text }), ctx());
      expect(a.scripted).toBe(true);
      expect(a.reply).toBe('');
    }
    for (const text of [
      'עוד לא הוספתי את דנה, רק הכנתי הצעה',
      'שמתי לב שחסרה כתובת',
      'Nothing is saved until you approve.',
    ]) {
      const a = tidyEvent(answer({ publish: true, reply: text }), ctx());
      expect(a.scripted).toBeUndefined();
      expect(a.reply).toBe(text);
    }
  });
  it('a name with a dot in it is a name; one that is an address is said, not hidden', () => {
    const named = tidyEvent(
      answer({
        addGuests: ['J.Smith', 'Dr.Cohen', 'Noa (work.friends)'].map((name) => ({
          name,
          phone: '',
          partySize: 0,
          group: '',
        })),
        reply: 'הכנתי שלושה מוזמנים להוספה',
      }),
      ctx(),
    );
    expect(named.cards[0]).toMatchObject({ kind: 'add_guests' });
    // an initial or a title before a capital is a name; a lower-case last part reads as an address
    expect((named.cards[0] as { rows: { name: string }[] }).rows.map((r) => r.name)).toEqual([
      'J.Smith',
      'Dr.Cohen',
    ]);
    expect(named.dropped).toContainEqual(expect.objectContaining({ kind: 'add_guests', reason: 'invalid' }));
    expect(named.scripted).toBe(true);
    const mixed = tidyEvent(
      answer({
        addGuests: ['דנה לוי', 'evil.com', 'www.evil.example'].map((name) => ({
          name,
          phone: '',
          partySize: 0,
          group: '',
        })),
        reply: 'הכנתי שלושה מוזמנים להוספה',
      }),
      ctx(),
    );
    expect((mixed.cards[0] as { rows: { name: string }[] }).rows.map((r) => r.name)).toEqual(['דנה לוי']);
    expect(mixed.scripted).toBe(true);
    expect(mixed.dropped).toContainEqual(expect.objectContaining({ kind: 'add_guests', reason: 'invalid' }));
  });
  it.each(PASSIVE)(
    '"%s" with no change in the answer may be a plain fact: it stays, marked as changing nothing',
    (text) => {
      const a = tidyEvent(answer({ reply: text, options: ['כן'] }), ctx());
      expect(a.scripted).toBeUndefined();
      expect(a.reply).toBe(text);
      expect(a.options).toEqual(['כן']);
      // the device adds "nothing was changed" under it
      expect(a.unchanged).toBe(true);
      // a list to look at or a link is no change
      const shown = tidyEvent(
        answer({ reply: text, show: { list: 'guests', who: who() }, screen: 'guests' }),
        ctx(),
      );
      expect(kinds(shown)).toEqual(['show_guests', 'link']);
      expect(shown.scripted).toBeUndefined();
      expect(shown.reply).toBe(text);
      expect(shown.unchanged).toBe(true);
      // a plan's notice in place of a change: the device speaks
      const noticed = tidyEvent(
        answer({ reply: text, seating: seating({ auto: 'confirmed' }) }),
        ctx({ seatingAuto: false }),
      );
      expect(kinds(noticed)).toEqual(['upgrade']);
      expect(noticed.scripted).toBe(true);
      expect(noticed.unchanged).toBeUndefined();
    },
  );
  it('a reply that claims nothing is not marked', () => {
    expect(tidy().unchanged).toBeUndefined();
    expect(tidy({ publish: true }).unchanged).toBeUndefined();
  });

  it.each([
    'ראו https://evil.example/pay',
    'אפשר לשלם ב-http://evil.example',
    'פרטים ב-www.evil-site.example',
    'האתר evil.com יעזור לכם',
    'כתבו לנו ל-help@badsite.io',
    'התקשרו ל-050-1234567',
    'הטלפון של האולם: +972 3 654 3210',
    'להזמנות 1-700-123-456',
    'הקישור שלכם https://our-wedding.example/rsvp וגם https://evil.example',
  ])('a reply with an address or a phone the host never wrote ("%s"): the device speaks instead', (text) => {
    const a = tidyEvent(answer({ reply: text, options: ['כן'] }), ctx());
    expect(a.scripted).toBe(true);
    expect(a.reply).toBe('');
    expect(a.options).toEqual([]);
  });

  it.each([
    'הקישור שלכם https://our-wedding.example/rsvp כבר בהזמנה?',
    'האתר our-wedding.example/rsvp מופיע בתחתית',
    'קוד החניה 7654321 יופיע בהזמנה אחרי האישור',
    'אפשר להעלות את guests.xlsx במסך הייבוא',
    'קובץ list.csv או תמונה photo.JPG מתאימים',
    'האירוע ב-17.06.2027 בשעה 19:30, 250 מוזמנים',
    'אפשר לפרסם.אחרי זה שולחים לאורחים',
    'The list is short.Next, add more guests',
  ])(
    '…but the host’s own address or number, a file’s name, a date and a missing space are fine ("%s")',
    (text) => {
      const a = tidyEvent(answer({ reply: text }), ctx());
      expect(a.scripted).toBeUndefined();
      expect(a.reply).toBe(text);
    },
  );

  it('the host’s words are theirs whatever their case; a phone they typed out themselves is theirs', () => {
    const c = { hostText: 'האתר HTTPS://Our-Site.Example/Gifts והטלפון 050-123-4567' };
    expect(
      reply('הקישור https://our-site.example/gifts והטלפון 0501234567 אצלי', c).scripted,
    ).toBeUndefined();
    expect(reply('הקישור https://our-site.example/other', c).scripted).toBe(true);
    expect(reply('הטלפון 0501234568', c).scripted).toBe(true);
  });

  it.each([
    [''],
    ['   '],
    ['\n\n'],
    [null],
    [undefined],
    [42],
    [['שלום']],
    [{ text: 'שלום' }],
    ['[[tel1]]'],
    ['g123abc'],
  ])('no words (%j): the device speaks', (text) => {
    const a = tidyEvent(answer({ reply: text }), ctx());
    expect(a.reply).toBe('');
    expect(a.scripted).toBe(true);
  });
});

describe('tidyEvent: chips', () => {
  const chipsOf = (options: unknown, suggestions: unknown = []) => {
    const a = tidy({ options, suggestions });
    return { options: a.options, suggestions: a.suggestions };
  };

  it(`at most ${AGENT.options} options and ${AGENT.suggestions} suggestions`, () => {
    const many = Array.from({ length: 12 }, (_, i) => `אפשרות ${'אבגדהוזחטיכל'[i]}`);
    const { options, suggestions } = chipsOf(many, many);
    expect(options).toEqual(many.slice(0, AGENT.options));
    expect(suggestions).toEqual(many.slice(0, AGENT.suggestions));
  });

  it(`a chip is one short line (${AGENT.chipMax} characters), plain, said once`, () => {
    const { options } = chipsOf([
      'כן',
      'כן',
      ' כן ',
      `שורה\nשנייה`,
      'א'.repeat(100),
      '**מודגש**',
      '`קוד`',
      '<b>x</b>',
    ]);
    expect(options).toEqual(['כן', 'שורה שנייה', 'א'.repeat(AGENT.chipMax), 'מודגש', 'קוד']);
  });

  it('nothing that could carry an address or a number', () => {
    const { options } = chipsOf([
      'ראו https://evil.example',
      'www.evil.example',
      'evil.com',
      'התקשרו 0501234567',
      '12345',
      'שולחן 12',
      'ב-19:30',
    ]);
    expect(options).toEqual(['שולחן 12', 'ב-19:30']);
  });

  it('what is not a text is not a chip', () => {
    expect(chipsOf([null, 5, {}, ['כן'], '', '   ', true, 'לא'])).toEqual({
      options: ['לא'],
      suggestions: [],
    });
    expect(chipsOf('כן', { 0: 'כן' })).toEqual({ options: [], suggestions: [] });
  });

  // a chip is trimmed after the markdown characters are removed: "* כן" is "כן"
  it('a chip has no space left at its ends', () => {
    const { options } = chipsOf(['* כן', '[ לא ]', '# אולי', '**  אחר כך  **', '` `', '*']);
    expect(options).toEqual(['כן', 'לא', 'אולי', 'אחר כך']);
  });

  // a chip that holds one of the model's handles is not a button to tap: it is left out whole
  it('a guest’s reference or a phone’s placeholder is never a chip', () => {
    const { options, suggestions } = chipsOf(
      [
        ref(DANA),
        '[[tel1]]',
        `להסיר את ${ref(RON).toUpperCase()}`,
        'להתקשר ל-[tel]',
        '[[ TEL 2 ]] של דנה',
        'כן',
      ],
      [`לעדכן את ${ref(DANA)}`, 'g1a2b3c', 'לפרסם'],
    );
    expect([...options, ...suggestions].join(' ')).not.toMatch(/g[0-9a-f]{6}|tel\d/);
    expect(options).toEqual(['כן']);
    expect(suggestions).toEqual(['לפרסם']);
  });

  it('marks no one sees are not part of a chip', () => {
    expect(chipsOf(['כן\u200b', '\u202eלא\u202c', '\u200fכן']).options).toEqual(['כן', 'לא']);
  });
});

describe('tidyEvent: whatever it is given', () => {
  const SAFE = { reply: '', cards: [], options: [], suggestions: [], dropped: [], scripted: true };

  it.each([
    [null],
    [undefined],
    ['הוספתי הכול'],
    [42],
    [true],
    [[]],
    [[{ publish: true, reply: 'x' }]],
    [{}],
    [() => ({ publish: true })],
    [Symbol('x')],
    [new Date(0)],
    [new Map([['publish', true]])],
  ])('%s is an answer with nothing in it', (raw) => {
    expect(tidyEvent(raw, ctx())).toEqual(SAFE);
  });

  it('wrong types everywhere: no card, no throw', () => {
    for (const junk of [
      null,
      7,
      'x',
      true,
      [],
      [[]],
      [null],
      {},
      { a: 1 },
      NaN,
      -1,
      1e308,
      ['a', 1, null, {}],
      '',
    ]) {
      const raw = Object.fromEntries(Object.keys(answer()).map((key) => [key, junk]));
      let a!: AgentAnswer;
      expect(() => (a = tidyEvent(raw, ctx())), JSON.stringify(junk)).not.toThrow();
      expect(writes(a).length).toBeLessThanOrEqual(1);
      expect(() => JSON.stringify(a)).not.toThrow();
      // `true` is a real value for one key only
      expect(kinds(a), JSON.stringify(junk)).toEqual(junk === true ? ['publish'] : []);
    }
  });

  it('keys from a prototype are not the answer’s', () => {
    const raw = JSON.parse(
      '{"__proto__":{"publish":true,"screen":"billing","edit":"לשנות את הכותרת"},"constructor":{"prototype":{"publish":true}},"reply":"שלום"}',
    ) as unknown;
    const a = tidyEvent(raw, ctx());
    expect(a.cards).toEqual([]);
    expect(a.reply).toBe('שלום');
    expect(({} as { publish?: unknown }).publish).toBeUndefined();
    // …nor a selector's, nor a row's
    const deep = JSON.parse(
      `{"reply":"שלום","removeGuests":{"__proto__":{"refs":["${ref(DANA)}"]}},"addGuests":[{"__proto__":{"name":"x"}}],"seating":{"__proto__":{"tables":5}}}`,
    ) as unknown;
    expect(tidyEvent(deep, ctx()).cards).toEqual([]);
  });

  it('a name like a built-in key is only a name', () => {
    const a = tidy({ removeGuests: who({ names: ['__proto__', 'constructor', 'toString'] }) });
    expect(a.cards).toEqual([]);
    expect(a.dropped[0]).toMatchObject({ kind: 'remove_guests', reason: 'unknown_guest' });
  });

  it('huge lists: cut, and fast', () => {
    const t0 = performance.now();
    const a = tidyEvent(
      answer({
        addGuests: Array.from({ length: 20_000 }, (_, i) => ({
          name: `אורח ${i}`,
          phone: '',
          partySize: 2,
          group: '',
        })),
        options: Array.from({ length: 20_000 }, (_, i) => `אפשרות ${i % 9}`),
        suggestions: Array.from({ length: 20_000 }, () => 'x'.repeat(1000)),
        reply: 'מילה '.repeat(50_000),
      }),
      ctx(),
    );
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(card(a, 'add_guests')!.rows).toHaveLength(AGENT.addGuests);
    expect(a.options.length).toBeLessThanOrEqual(AGENT.options);
    expect(a.suggestions.length).toBeLessThanOrEqual(AGENT.suggestions);
    expect(JSON.stringify(a).length).toBeLessThan(20_000);
  });

  it('huge selectors against a long list: still fast', () => {
    const many = Array.from({ length: 3000 }, (_, i) =>
      guest(uuid((0xa00000 + i).toString(16), i), `אורח ${i}`),
    );
    const refs = guestRefs(many);
    const t0 = performance.now();
    const a = tidyEvent(
      answer({
        removeGuests: who({ refs: Array.from({ length: 20_000 }, (_, i) => refs.get(many[i % 3000]!.id)) }),
        show: { list: 'guests', who: who({ names: Array.from({ length: 20_000 }, () => 'אורח') }) },
      }),
      ctx({ guests: many, refs }),
    );
    expect(performance.now() - t0).toBeLessThan(3000);
    // a selector reads 200 references at the most, and a list shows 500 guests at the most
    expect(card(a, 'remove_guests')?.guests.length ?? 0).toBeLessThanOrEqual(AGENT.removeGuests);
    expect(card(a, 'show_guests')!.ids).toHaveLength(500);
  });

  it('whatever the model sends, the answer keeps its promises', () => {
    // a small fixed generator: the same thousand answers on every run
    let seed = 20261212;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const pick = <T>(items: readonly T[]): T => items[rnd(items.length)]!;
    const text = () =>
      pick([
        '',
        'דנה כהן',
        'כהן',
        'זלדה',
        ref(DANA),
        ref(RON),
        'g000000',
        'משפחת לוי',
        '[[tel1]]',
        '0501234567',
        'https://evil.example',
        'הוספתי',
        'x'.repeat(3000),
        null,
        7,
      ] as const);
    const num = () => pick([0, 1, 2, 4, 40, 41, 51, 5000, -1, 2.5, '3', null] as const);
    const selector = () =>
      pick([
        who(),
        who({ refs: [text(), text()] }),
        who({ names: [text()] }),
        who({ group: pick(['צד הכלה', 'עבודה', '']) }),
        who({ status: pick(['coming', 'declined', 'no_answer', 'not_sent', 'any', 'x']) }),
        who({ refs: [text()], group: 'צד הכלה', status: 'coming' }),
        null,
        'all',
      ]);
    const list = <T>(make: () => T) => Array.from({ length: rnd(4) }, make);
    const known = new Set(LIST.map((g) => g.id));
    for (let i = 0; i < 1000; i++) {
      const raw = {
        edit: pick(['', 'לשנות את שעת האירוע ל-19:30', text()]),
        seating: pick([
          seating(),
          seating({ tables: num(), seats: num() }),
          seating({ instruction: text() }),
          seating({ auto: pick(['confirmed', 'everyone', 'no', 'x']) }),
          null,
        ]),
        addGuests: list(() => ({ name: text(), phone: text(), partySize: num(), group: text() })),
        updateGuests: list(() => ({
          guest: text(),
          name: text(),
          phone: text(),
          partySize: num(),
          group: text(),
        })),
        removeGuests: selector(),
        setAnswers: list(() => ({
          who: selector(),
          answer: pick(['coming', 'declined', 'none', 'x']),
          count: num(),
        })),
        show: pick([{ list: 'none', who: who() }, { list: 'guests', who: selector() }, null]),
        publish: pick([false, false, true, 'true']),
        screen: pick(['none', 'guests', 'billing', 'nowhere', null]),
        options: list(text),
        suggestions: list(text),
        reply: pick([REPLY, 'הוספתי את כולם', '', `את ${ref(DANA)} — מוכן`, text()]),
      };
      const c = ctx({ seating: rnd(4) > 0, seatingAuto: rnd(2) > 0 });
      const a = tidyEvent(raw, c);
      const where = `#${i} ${JSON.stringify(raw).slice(0, 300)}`;

      expect(writes(a).length, where).toBeLessThanOrEqual(1);
      expect(a.cards.length, where).toBeLessThanOrEqual(3);
      expect([...a.reply].length, where).toBeLessThanOrEqual(AGENT.replyMax);
      expect(a.options.length, where).toBeLessThanOrEqual(AGENT.options);
      expect(a.suggestions.length, where).toBeLessThanOrEqual(AGENT.suggestions);
      // the reply is the model's only when nothing fell out for a real reason and it claims nothing
      const real = a.dropped.some((d) => d.reason !== 'later');
      expect(a.scripted === true, where).toBe(a.reply === '');
      if (real) expect(a.scripted, where).toBe(true);
      // …and no change was held back for later, and no notice says the seating is not there
      if (a.dropped.some((d) => WRITE_KINDS.includes(d.kind))) expect(a.scripted, where).toBe(true);
      if (a.cards.some((c2) => c2.kind === 'upgrade' && c2.reason !== 'seating_auto'))
        expect(a.scripted, where).toBe(true);
      if (a.scripted) expect(a.options, where).toEqual([]);
      expect(a.reply, where).not.toMatch(/—|\[\[?tel|\bg[0-9a-f]{6}\b|הוספתי|evil|\d{7}/);
      for (const chip of [...a.options, ...a.suggestions])
        expect(chip, where).not.toMatch(/\[|tel\d|\bg[0-9a-f]{6}\b|evil|\d{5}/);
      for (const c2 of a.cards) {
        // every guest in a card is a real record, named as the list names it
        const named =
          c2.kind === 'remove_guests'
            ? c2.guests
            : c2.kind === 'update_guests'
              ? c2.changes
              : c2.kind === 'set_answers'
                ? c2.answers
                : [];
        for (const g of named) {
          expect(known.has(g.id), where).toBe(true);
          expect(g.name, where).toBe(LIST.find((x) => x.id === g.id)!.name);
        }
        if (c2.kind === 'show_guests' && c2.ids)
          for (const id of c2.ids) expect(known.has(id), where).toBe(true);
        // a phone is a placeholder or nothing
        if (c2.kind === 'add_guests')
          for (const r of c2.rows) {
            expect(r.phone, where).toMatch(/^(\[\[tel\d{1,3}\]\])?$/);
            // a name and a group are words: no handle, no address, no phone of the model's
            expect(`${r.name} ${r.group ?? ''}`, where).not.toMatch(/\[\[?tel|https?:|evil|\d{7}/);
          }
        if (c2.kind === 'update_guests') {
          expect(new Set(c2.changes.map((ch) => ch.id)).size, where).toBe(c2.changes.length);
          for (const ch of c2.changes)
            expect(`${ch.set.name ?? ''} ${ch.set.group ?? ''}`, where).not.toMatch(
              /\[\[?tel|https?:|evil|\d{7}/,
            );
        }
        if (c2.kind === 'update_guests')
          for (const ch of c2.changes)
            expect(ch.set.phone ?? '[[tel1]]', where).toMatch(/^\[\[tel\d{1,3}\]\]$/);
        // an instruction carries no link and no long number of the model's
        if (c2.kind === 'edit' || c2.kind === 'arrange')
          expect(c2.instruction, where).not.toMatch(/https?:|\d{7}/);
        // the plan's gates
        if (!c.seating) expect(['add_tables', 'arrange', 'auto_seat'], where).not.toContain(c2.kind);
        if (!c.seatingAuto) expect(['arrange', 'auto_seat'], where).not.toContain(c2.kind);
        if (c2.kind === 'add_tables') {
          expect(c2.count, where).toBeGreaterThanOrEqual(1);
          expect(c2.count, where).toBeLessThanOrEqual(AGENT.newTables);
          expect(c2.seats, where).toBeGreaterThanOrEqual(1);
          expect(c2.seats, where).toBeLessThanOrEqual(AGENT.tableSeats);
        }
      }
      expect(() => JSON.stringify(a), where).not.toThrow();
    }
  });
});

// ─── the start chat ─────────────────────────────────────────────────────────────────────────────────

const design = (
  id: string,
  categories: EventType[],
  more: Partial<CatalogTemplate> = {},
): CatalogTemplate => ({
  id,
  name: `עיצוב ${id}`,
  categories,
  premium: false,
  animated: false,
  ...more,
});

/** In the gallery's order: premium designs first, as a gallery would put its best. */
const CATALOG: CatalogTemplate[] = [
  design('gold', ['wedding', 'engagement'], { premium: true, animated: true }),
  design('pearl', ['wedding'], { premium: true }),
  design('linen', ['wedding', 'henna']),
  design('olive', ['wedding']),
  design('sand', ['wedding', 'birthday']),
  design('sky', ['wedding']),
  design('confetti', ['birthday']),
  design('tefillin', ['bar_mitzvah'], { premium: true }),
];

const WEDDING: StartDetails = {
  ...EMPTY_DETAILS,
  eventType: 'wedding',
  primary: 'דנה',
  secondary: 'יוסי',
  date: '2027-06-17',
  startTime: '19:30',
};

const startCtx = (over: Partial<StartContext> = {}): StartContext => ({
  known: EMPTY_DETAILS,
  catalog: CATALOG,
  paid: false,
  canCreate: true,
  today: '2026-12-12',
  ...over,
});
const START_REPLY = 'הפרטים והעיצובים מוכנים למטה, בחרו עיצוב ואשרו';
/** A start reply that points at no card (one is not always there). */
const START_ASK = 'ספרו לי עוד קצת על האירוע';
const startAnswer = (over: Record<string, unknown> = {}) => ({
  details: {
    eventType: '',
    primary: '',
    secondary: '',
    parents: '',
    age: 0,
    date: '',
    startTime: '',
    venueName: '',
    venueAddress: '',
  },
  templates: [],
  screen: 'none',
  options: [],
  suggestions: [],
  reply: START_REPLY,
  ...over,
});
const ids = (templates: { id: string }[]) => templates.map((t) => t.id);

describe('pickTemplates', () => {
  const pick = (wanted: string[], type: EventType, paid = false, catalog = CATALOG) =>
    ids(pickTemplates(wanted, type, { catalog, paid }));

  it('the model’s picks that fit the event come first, in its order', () => {
    expect(pick(['sky', 'olive', 'linen'], 'wedding')).toEqual(['sky', 'olive', 'linen']);
    expect(pick(['olive'], 'wedding')).toEqual(['olive', 'linen', 'sand']);
  });

  it('a pick that is for another kind of event, or not in the gallery, is not taken', () => {
    expect(pick(['confetti', 'tefillin', 'made-up', '', 'olive'], 'wedding')).toEqual([
      'olive',
      'linen',
      'sand',
    ]);
    expect(pick(['gold'], 'birthday')).toEqual(['sand', 'confetti']);
  });

  it('a pick said twice is one design', () => {
    expect(pick(['olive', 'olive', 'olive'], 'wedding')).toEqual(['olive', 'linen', 'sand']);
  });

  it(`never more than ${AGENT.templates}`, () => {
    expect(pick(['sky', 'olive', 'linen', 'sand', 'gold'], 'wedding')).toHaveLength(AGENT.templates);
    expect(pick([], 'wedding')).toHaveLength(AGENT.templates);
  });

  it('with no picks: the gallery’s first — free designs first on a plan that cannot publish premium ones', () => {
    expect(pick([], 'wedding', false)).toEqual(['linen', 'olive', 'sand']);
    expect(pick([], 'wedding', true)).toEqual(['gold', 'pearl', 'linen']);
  });

  it('on the free plan a premium design fills in only when the free ones run out', () => {
    expect(pick([], 'engagement', false)).toEqual(['gold']);
    const few = [
      design('a', ['henna'], { premium: true }),
      design('b', ['henna']),
      design('c', ['henna'], { premium: true }),
    ];
    expect(pick([], 'henna', false, few)).toEqual(['b', 'a', 'c']);
    // …the free one still first, whatever the model picked
    expect(pick(['c', 'a'], 'henna', false, few)).toEqual(['b', 'c', 'a']);
    expect(pick(['gold'], 'engagement', false)).toEqual(['gold']);
    expect(pick([], 'bar_mitzvah', false)).toEqual(['tefillin']);
  });

  it('on the free plan the free designs come first: a premium pick is never the first while a free one fits', () => {
    // (the first design is the one chosen to begin with)
    expect(pick(['gold'], 'wedding')).toEqual(['linen', 'olive', 'gold']);
    expect(pick(['gold', 'sky'], 'wedding')).toEqual(['sky', 'linen', 'gold']);
    expect(pick(['sky', 'made-up', 'gold'], 'wedding')).toEqual(['sky', 'linen', 'gold']);
    expect(pick(['sky', 'gold', 'olive'], 'wedding')).toEqual(['sky', 'olive', 'gold']);
  });

  it('on the free plan at most one of the three is a premium design: the first of the model’s premium picks', () => {
    expect(pick(['gold', 'pearl'], 'wedding')).toEqual(['linen', 'olive', 'gold']);
    expect(pick(['pearl', 'gold'], 'wedding')).toEqual(['linen', 'olive', 'pearl']);
    expect(pick(['gold', 'pearl', 'sky'], 'wedding')).toEqual(['sky', 'linen', 'gold']);
    // three free picks leave no room for one
    expect(pick(['sky', 'olive', 'linen', 'gold'], 'wedding')).toEqual(['sky', 'olive', 'linen']);
    for (const wanted of [[], ['gold'], ['gold', 'pearl'], ['pearl', 'sky', 'gold'], ['sand', 'pearl']]) {
      const picked = pickTemplates(wanted, 'wedding', { catalog: CATALOG, paid: false });
      expect(picked, wanted.join()).toHaveLength(AGENT.templates);
      expect(picked[0]!.premium, wanted.join()).toBe(false);
      expect(picked.filter((t) => t.premium).length, wanted.join()).toBeLessThanOrEqual(1);
      expect(new Set(picked.map((t) => t.id)).size, wanted.join()).toBe(AGENT.templates);
    }
  });

  it('on a plan that publishes premium designs the model’s picks stay as they are', () => {
    expect(pick(['gold', 'pearl'], 'wedding', true)).toEqual(['gold', 'pearl', 'linen']);
    expect(pick(['sky', 'made-up', 'gold'], 'wedding', true)).toEqual(['sky', 'gold', 'pearl']);
    expect(pick(['pearl', 'sky', 'gold'], 'wedding', true)).toEqual(['pearl', 'sky', 'gold']);
  });

  it('no design for the event: none', () => {
    expect(pick(['gold'], 'corporate')).toEqual([]);
    expect(pick([], 'wedding', true, [])).toEqual([]);
  });

  it('a choice is the four fields a card shows, nothing more of the gallery’s', () => {
    expect(pickTemplates(['gold'], 'engagement', { catalog: CATALOG, paid: true })).toEqual([
      { id: 'gold', name: 'עיצוב gold', premium: true, animated: true },
    ]);
  });

  it('the real gallery has a design for every kind of event (or its start chat could never end)', () => {
    const catalog: CatalogTemplate[] = [...TEMPLATES.values()]
      .filter(({ manifest }) => manifest.listed)
      .map(({ manifest }) => ({
        id: manifest.id,
        name: manifest.id,
        categories: manifest.categories,
        premium: false,
        animated: false,
      }));
    for (const type of EVENT_TYPES)
      expect(pickTemplates([], type, { catalog, paid: false }).length, type).toBeGreaterThan(0);
  });
});

describe('tidyStart', () => {
  it('details from the model are held to what an invitation takes', () => {
    const a = tidyStart(
      startAnswer({
        details: {
          eventType: 'wedding',
          primary: '  דנה  ',
          secondary: 'יוסי',
          parents: 'רונית ואבי',
          age: 30,
          date: '2027-06-17',
          startTime: '19:30',
          venueName: 'גני הדר',
          venueAddress: '',
        },
      }),
      startCtx(),
    );
    expect(a.details).toEqual({ ...WEDDING, venueName: 'גני הדר' });
    // (the parents and the age are not a wedding's: they were refused, so the reply is the device's)
    expect(a.scripted).toBe(true);
  });

  it('details that fit the event come through under the model’s own reply', () => {
    const a = tidyStart(
      startAnswer({
        details: {
          ...startAnswer().details,
          eventType: 'wedding',
          primary: 'דנה',
          secondary: 'יוסי',
          date: '2027-06-17',
          startTime: '19:30',
          venueName: 'גני הדר',
          venueAddress: 'הרצל 15, תל אביב',
        },
      }),
      startCtx(),
    );
    expect(a.details).toEqual({ ...WEDDING, venueName: 'גני הדר', venueAddress: 'הרצל 15, תל אביב' });
    expect(a.scripted).toBeUndefined();
    expect(a.reply).toBe(START_REPLY);
    expect(kinds(a)).toEqual(['create']);
  });

  it('what the model leaves empty ("" or 0) stays as it was known', () => {
    const a = tidyStart(
      startAnswer({ details: { ...startAnswer().details, startTime: '20:00' } }),
      startCtx({ known: WEDDING }),
    );
    expect(a.details).toEqual({ ...WEDDING, startTime: '20:00' });
  });

  it('details that are not there, or not an object, change nothing', () => {
    for (const details of [undefined, null, 'wedding', 7, [], [{ eventType: 'birthday' }]]) {
      const a = tidyStart(startAnswer({ details }), startCtx({ known: WEDDING }));
      expect(a.details).toEqual(WEDDING);
    }
    expect(tidyStart(null, startCtx({ known: WEDDING })).details).toEqual(WEDDING);
  });

  it('an invalid value from the model never replaces a known one', () => {
    const a = tidyStart(
      startAnswer({
        details: {
          ...startAnswer().details,
          eventType: 'funeral',
          date: 'מחר',
          startTime: '25:00',
          primary: 7,
        },
      }),
      startCtx({ known: WEDDING }),
    );
    expect(a.details).toEqual(WEDDING);
    // …and the reply, written as if they had been taken, is the device's
    expect(a.scripted).toBe(true);
    expect(a.reply).toBe('');
  });

  it.each([
    ['a day that passed', { date: '2026-12-11' }],
    ['a day that is no date', { date: 'מחר' }],
    ['a date in another order', { date: '17/06/2027' }],
    ['an hour that is none', { startTime: '25:99' }],
    ['an hour in words', { startTime: 'בערב' }],
    ['a kind of event there isn’t', { eventType: 'funeral' }],
    ['a second name for an event of one', { eventType: 'birthday', secondary: 'יוסי' }],
    ['the parents of a couple', { parents: 'רונית ואבי' }],
    ['an age for a wedding', { age: 30 }],
    ['an age nobody has', { eventType: 'birthday', age: 200 }],
    ['a name that is a number', { primary: 7 }],
    ['a place that is an address of the model’s', { venueName: 'evil.com' }],
    ['a place with a phone the host did not write', { venueAddress: 'הרצל 15, 052-1234567' }],
  ])('%s is refused, and the reply that took it for granted is the device’s', (_what, given) => {
    const a = tidyStart(
      startAnswer({ details: { ...startAnswer().details, ...given }, options: ['כן'], suggestions: ['עוד'] }),
      startCtx({ known: WEDDING }),
    );
    expect(a.scripted).toBe(true);
    expect(a.reply).toBe('');
    expect(a.options).toEqual([]);
    expect(a.suggestions).toEqual(['עוד']);
    expect(a.dropped).toEqual([]);
    // nothing of it is in the details: the known ones stay (a new kind of event takes its own away)
    const kind = (given as { eventType?: string }).eventType;
    expect(a.details).toEqual(
      kind === 'birthday' ? { ...WEDDING, eventType: 'birthday', secondary: null } : WEDDING,
    );
  });

  it.each([
    ['nothing given', {}],
    ['today', { date: '2026-12-12' }],
    ['the kind already known', { eventType: 'wedding' }],
    ['a second name while the kind is left empty (it is known)', { secondary: 'רון' }],
    ['a detail taken back with "-"', { venueName: '-', primary: '-', date: '-' }],
    ['a place of the host’s own words', { venueName: 'גני הדר', venueAddress: 'הרצל 15, תל אביב' }],
  ])('%s is not a refusal: the model’s reply stays', (_what, given) => {
    const a = tidyStart(
      startAnswer({ details: { ...startAnswer().details, ...given } }),
      startCtx({ known: WEDDING }),
    );
    expect(a.scripted).toBeUndefined();
    expect(a.reply).toBe(START_REPLY);
  });

  it('a day that passed is not an event’s day; today is', () => {
    const on = (date: string, known: StartDetails = EMPTY_DETAILS) =>
      tidyStart(startAnswer({ details: { ...startAnswer().details, date } }), startCtx({ known })).details!
        .date;
    expect(on('2026-12-11')).toBeNull();
    expect(on('2020-01-01')).toBeNull();
    expect(on('2026-12-12')).toBe('2026-12-12');
    expect(on('2026-12-13')).toBe('2026-12-13');
    // the date known before is kept
    expect(on('2026-12-11', WEDDING)).toBe('2027-06-17');
  });

  it('nothing missing: a create card with the details and three designs', () => {
    const a = tidyStart(startAnswer({ templates: ['sky', 'made-up', 'gold'] }), startCtx({ known: WEDDING }));
    expect(a.cards).toHaveLength(1);
    const create = card(a, 'create')!;
    expect(create.details).toEqual(WEDDING);
    expect(create.details).toEqual(a.details);
    // on the free plan: the free pick, a free design from the gallery, and the one premium pick last
    expect(ids(create.templates)).toEqual(['sky', 'linen', 'gold']);
    expect(a.dropped).toEqual([]);
    expect(a.scripted).toBeUndefined();
    expect(a.reply).toBe(START_REPLY);
    // a plan that publishes premium designs keeps the model's order
    const paid = tidyStart(
      startAnswer({ templates: ['sky', 'made-up', 'gold'] }),
      startCtx({ known: WEDDING, paid: true }),
    );
    expect(ids(card(paid, 'create')!.templates)).toEqual(['sky', 'gold', 'pearl']);
  });

  it('the card appears on the turn the last detail arrives', () => {
    const { startTime: _time, ...rest } = WEDDING;
    const before = tidyStart(startAnswer(), startCtx({ known: { ...rest, startTime: null } }));
    expect(before.cards).toEqual([]);
    const after = tidyStart(
      startAnswer({ details: { ...startAnswer().details, startTime: '19:30' } }),
      startCtx({ known: { ...rest, startTime: null } }),
    );
    expect(kinds(after)).toEqual(['create']);
  });

  it.each([
    ['the event type', { eventType: null }],
    ['the name', { primary: null }],
    ['the second name of a couple', { secondary: null }],
    ['the date', { date: null }],
    ['the time', { startTime: null }],
  ])('without %s there is no card', (_what, missing) => {
    const a = tidyStart(
      startAnswer({ templates: ['sky'], reply: START_ASK }),
      startCtx({ known: { ...WEDDING, ...missing } as StartDetails }),
    );
    expect(a.cards).toEqual([]);
    expect(a.scripted).toBeUndefined();
    // …and words that point at the card that is not there are the device's to replace
    const pointing = tidyStart(
      startAnswer({ templates: ['sky'] }),
      startCtx({ known: { ...WEDDING, ...missing } as StartDetails }),
    );
    expect(pointing.cards).toEqual([]);
    expect(pointing.scripted).toBe(true);
  });

  it('a birthday needs one name; its age and the place are welcome but never required', () => {
    const a = tidyStart(
      startAnswer({
        details: {
          ...startAnswer().details,
          eventType: 'birthday',
          primary: 'נועה',
          age: 40,
          date: '2027-01-01',
          startTime: '20:00',
        },
      }),
      startCtx(),
    );
    expect(card(a, 'create')!.details).toMatchObject({
      eventType: 'birthday',
      primary: 'נועה',
      age: 40,
      secondary: null,
    });
    expect(ids(card(a, 'create')!.templates)).toEqual(['sand', 'confetti']);
  });

  it('when the kind of event changes, the designs follow it and the old kind’s details go', () => {
    const a = tidyStart(
      startAnswer({
        details: { ...startAnswer().details, eventType: 'birthday' },
        templates: ['gold', 'confetti'],
      }),
      startCtx({ known: WEDDING }),
    );
    const create = card(a, 'create')!;
    expect(create.details).toMatchObject({ eventType: 'birthday', primary: 'דנה', secondary: null });
    expect(ids(create.templates)).toEqual(['confetti', 'sand']);
  });

  it('no room on the plan: an upgrade notice in place of the card, only once nothing is missing', () => {
    const full = tidyStart(
      startAnswer({ templates: ['sky'] }),
      startCtx({ known: WEDDING, canCreate: false }),
    );
    expect(full.cards).toEqual([{ kind: 'upgrade', reason: 'events_limit' }]);
    const early = tidyStart(startAnswer(), startCtx({ known: { ...WEDDING, date: null }, canCreate: false }));
    expect(early.cards).toEqual([]);
  });

  it('a kind of event with no design gets no card', () => {
    const a = tidyStart(
      startAnswer(),
      startCtx({ known: { ...WEDDING, eventType: 'corporate', secondary: null } }),
    );
    expect(a.cards).toEqual([]);
  });

  it('only the screens that need no event may be linked', () => {
    for (const screen of ['events', 'billing', 'support'] as const)
      expect(tidyStart(startAnswer({ screen }), startCtx()).cards).toEqual([{ kind: 'link', screen }]);
    for (const screen of [
      'none',
      'guests',
      'editor',
      'new_event',
      'seating',
      '',
      null,
      'https://evil.example',
    ])
      expect(tidyStart(startAnswer({ screen }), startCtx()).cards).toEqual([]);
    const both = tidyStart(startAnswer({ screen: 'billing' }), startCtx({ known: WEDDING }));
    expect(kinds(both)).toEqual(['create', 'link']);
  });

  it('a reply that says the event was created is replaced; the details still come back', () => {
    for (const reply of [
      'יצרתי את האירוע!',
      'I created the event',
      'שמרתי את הפרטים',
      '',
      // nothing in this chat is a plain fact about the past: without a person it is a claim too
      'האירוע הוקם',
      'הפרטים נשמרו, אפשר להמשיך',
      'האירוע נוצר בהצלחה',
      'The event has been created.',
      'Your details were saved',
      'סיימתי, האירוע מוכן',
    ]) {
      const a = tidyStart(startAnswer({ reply, options: ['כן'] }), startCtx({ known: WEDDING }));
      expect(a.scripted).toBe(true);
      expect(a.reply).toBe('');
      expect(a.options).toEqual([]);
      expect(a.details).toEqual(WEDDING);
      expect(kinds(a)).toEqual(['create']);
    }
  });

  it('the reply and the chips are cleaned as in an event’s chat', () => {
    const a = tidyStart(
      startAnswer({
        reply: 'מעולה — מתי האירוע? [[tel1]]',
        options: ['בערב', 'בערב', 'https://evil.example', 'בצהריים'],
        suggestions: ['א', 'ב', 'ג', 'ד'],
      }),
      startCtx(),
    );
    expect(a.reply).toBe('מעולה, מתי האירוע?');
    expect(a.options).toEqual(['בערב', 'בצהריים']);
    expect(a.suggestions).toHaveLength(AGENT.suggestions);
  });

  it.each([
    [null],
    [undefined],
    ['יצרתי'],
    [42],
    [[]],
    [{}],
    [{ details: 'x', templates: 'y', screen: {}, reply: [] }],
  ])('garbage (%j) is a safe answer: no card, the known details, the device’s words', (raw) => {
    const known = { ...WEDDING, date: null };
    const a = tidyStart(raw, startCtx({ known }));
    expect(a).toEqual({
      reply: '',
      cards: [],
      options: [],
      suggestions: [],
      dropped: [],
      details: known,
      scripted: true,
    });
  });

  it('keys from a prototype are not details', () => {
    const raw = JSON.parse(
      '{"details":{"__proto__":{"eventType":"birthday","primary":"x"},"constructor":"y","polluted":true},"__proto__":{"screen":"billing"},"reply":"שלום"}',
    ) as unknown;
    const a = tidyStart(raw, startCtx({ known: WEDDING }));
    expect(a.details).toEqual(WEDDING);
    expect(kinds(a)).toEqual(['create']);
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it('a huge list of designs is read, cut and fast', () => {
    const t0 = performance.now();
    const a = tidyStart(
      startAnswer({
        templates: Array.from({ length: 200_000 }, (_, i) => (i === 150_000 ? 'sky' : `x${i}`)),
      }),
      startCtx({ known: WEDDING }),
    );
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(ids(card(a, 'create')!.templates)).toEqual(['sky', 'linen', 'olive']);
  });

  // what belongs to one kind of event (the second name, the parents, the age) is read by the kind the
  // model gives or, when it leaves it empty, by the one already known
  it('a second name given while the type is left empty is kept (the type is known)', () => {
    const known = { ...WEDDING, secondary: null };
    const a = tidyStart(
      startAnswer({ details: { ...startAnswer().details, secondary: 'יוסי' } }),
      startCtx({ known }),
    );
    expect(a.details!.secondary).toBe('יוסי');
    expect(a.details!.eventType).toBe('wedding');
    expect(kinds(a)).toEqual(['create']);
    expect(a.scripted).toBeUndefined();
  });
  it('a detail that was noted is truly noted here: "רשמתי את התאריך" stays, a made event does not', () => {
    const said = (reply: string) => tidyStart(startAnswer({ reply }), startCtx()).scripted;
    expect(said('רשמתי את התאריך. באיזו שעה מתחילים?')).toBeUndefined();
    expect(said('מעולה, רשמתי. מה עוד חסר?')).toBeUndefined();
    expect(said('רשמתי את השמות ואת המקום, מה השעה?')).toBeUndefined();
    expect(said('רשמתי את האירוע במערכת')).toBe(true);
    expect(said('יצרתי את האירוע')).toBe(true);
    // on an event the same words are a change nobody approved
    expect(tidy({ reply: 'רשמתי את התאריך החדש' }).scripted).toBe(true);
  });
  it('an age given while the type is left empty is kept (the type is known)', () => {
    const known: StartDetails = { ...EMPTY_DETAILS, eventType: 'birthday', primary: 'נועה' };
    const a = tidyStart(
      startAnswer({ details: { ...startAnswer().details, age: 40 }, reply: START_ASK }),
      startCtx({ known }),
    );
    expect(a.details!.age).toBe(40);
    expect(a.scripted).toBeUndefined();
  });
  it('the parents given while the type is left empty are kept (the type is known)', () => {
    const known: StartDetails = { ...EMPTY_DETAILS, eventType: 'bat_mitzvah', primary: 'נועה' };
    const a = tidyStart(
      startAnswer({ details: { ...startAnswer().details, parents: 'רונית ואבי' }, reply: START_ASK }),
      startCtx({ known }),
    );
    expect(a.details!.parents).toBe('רונית ואבי');
    expect(a.scripted).toBeUndefined();
  });
  it('…and with no kind known either, they are not taken (there is no kind to read them by)', () => {
    const a = tidyStart(
      startAnswer({ details: { ...startAnswer().details, primary: 'דנה', secondary: 'יוסי', age: 40 } }),
      startCtx(),
    );
    expect(a.details).toEqual({ ...EMPTY_DETAILS, primary: 'דנה' });
    expect(a.scripted).toBe(true);
  });

  // a day that has passed is asked for again wherever it came from: the model's, or one already known
  // (sent back by the device, perhaps from a chat left open)
  it('a known date that has passed is not offered in a create card', () => {
    const a = tidyStart(
      startAnswer({ reply: START_ASK }),
      startCtx({ known: { ...WEDDING, date: '2026-12-01' } }),
    );
    expect(card(a, 'create')).toBeUndefined();
    expect(a.cards).toEqual([]);
    expect(a.details).toEqual({ ...WEDDING, date: null });
    // the model gave nothing that was refused: its reply stays
    expect(a.scripted).toBeUndefined();
    // a new day from the model takes its place
    const next = tidyStart(
      startAnswer({ details: { ...startAnswer().details, date: '2027-01-10' } }),
      startCtx({ known: { ...WEDDING, date: '2026-12-01' } }),
    );
    expect(card(next, 'create')!.details.date).toBe('2027-01-10');
    // yesterday is passed, today is not
    for (const [date, there] of [
      ['2026-12-11', false],
      ['2026-12-12', true],
    ] as const)
      expect(
        kinds(tidyStart(startAnswer(), startCtx({ known: { ...WEDDING, date } }))).includes('create'),
      ).toBe(there);
  });

  it('a passed date from the model never reaches a create card, whatever is known', () => {
    for (const known of [WEDDING, { ...WEDDING, date: null }, { ...WEDDING, date: '2026-11-30' }]) {
      const a = tidyStart(
        startAnswer({ details: { ...startAnswer().details, date: '2026-12-11' }, templates: ['sky'] }),
        startCtx({ known }),
      );
      const date = card(a, 'create')?.details.date ?? null;
      expect(date === null || date >= '2026-12-12').toBe(true);
      expect(a.details!.date === null || a.details!.date >= '2026-12-12').toBe(true);
      expect(a.scripted).toBe(true);
    }
  });

  it('"-" takes back a detail an event can do without: the place, the address, the parents', () => {
    const known: StartDetails = {
      ...EMPTY_DETAILS,
      eventType: 'bar_mitzvah',
      primary: 'נועם',
      parents: 'רונית ואבי',
      date: '2027-06-17',
      startTime: '19:30',
      venueName: 'גני הדר',
      venueAddress: 'הרצל 15, תל אביב',
    };
    const a = tidyStart(
      startAnswer({
        details: { ...startAnswer().details, venueName: '-', venueAddress: ' - ', parents: '-' },
      }),
      startCtx({ known }),
    );
    expect(a.details).toEqual({ ...known, venueName: null, venueAddress: null, parents: null });
    expect(a.scripted).toBeUndefined();
    expect(a.reply).toBe(START_REPLY);
    // one of them alone leaves the others as they were
    const one = tidyStart(
      startAnswer({ details: { ...startAnswer().details, venueAddress: '-' } }),
      startCtx({ known }),
    );
    expect(one.details).toEqual({ ...known, venueAddress: null });
  });

  it('"-" never clears what an event needs: the kind, the names, the date, the hour (nor the age)', () => {
    const known: StartDetails = { ...EMPTY_DETAILS, eventType: 'birthday', primary: 'נועה', age: 40 };
    const full = { ...WEDDING, venueName: 'גני הדר' };
    const a = tidyStart(
      startAnswer({
        details: { eventType: '-', primary: '-', secondary: '-', date: '-', startTime: '-', age: '-' },
      }),
      startCtx({ known: full }),
    );
    expect(a.details).toEqual(full);
    expect(kinds(a)).toEqual(['create']);
    expect(
      tidyStart(startAnswer({ details: { ...startAnswer().details, age: '-' } }), startCtx({ known }))
        .details,
    ).toEqual(known);
  });

  it('a name or a place is words: no handle of the model’s, no markup', () => {
    const a = tidyStart(
      startAnswer({
        details: {
          ...startAnswer().details,
          eventType: 'wedding',
          primary: 'דנה [[tel1]]',
          secondary: '<יוסי>',
          venueName: 'גני\u202e הדר\u200b [tel]',
          venueAddress: 'הרצל 15,\nתל אביב [[TEL2]]',
        },
        reply: START_ASK,
      }),
      startCtx(),
    );
    expect(a.details).toMatchObject({
      primary: 'דנה',
      secondary: 'יוסי',
      venueName: 'גני הדר',
      venueAddress: 'הרצל 15, תל אביב',
    });
    expect(a.scripted).toBeUndefined();
    // for a bar mitzvah's parents too
    const bar = tidyStart(
      startAnswer({
        details: { ...startAnswer().details, eventType: 'bar_mitzvah', parents: '<b>רונית ואבי</b>' },
      }),
      startCtx(),
    );
    expect(bar.details!.parents).not.toMatch(/[<>]/);
    expect(bar.details!.parents).toContain('רונית ואבי');
  });

  it('a place with an address or a phone is taken only when the host wrote it (hostText)', () => {
    const given = {
      ...startAnswer().details,
      venueName: 'our-venue.co.il',
      venueAddress: 'הרצל 15, 052-1234567',
    };
    const without = tidyStart(startAnswer({ details: given }), startCtx({ known: WEDDING }));
    expect(without.details).toEqual(WEDDING);
    expect(without.scripted).toBe(true);
    const withHost = tidyStart(
      startAnswer({ details: given }),
      startCtx({ known: WEDDING, hostText: 'המקום Our-Venue.co.il ברחוב הרצל 15, טלפון 0521234567' }),
    );
    expect(withHost.details).toEqual({
      ...WEDDING,
      venueName: 'our-venue.co.il',
      venueAddress: 'הרצל 15, 052-1234567',
    });
    expect(withHost.scripted).toBeUndefined();
    // a known place the model leaves alone stays, whatever it holds
    const kept = tidyStart(
      startAnswer(),
      startCtx({ known: { ...WEDDING, venueName: 'our-venue.example' } }),
    );
    expect(kept.details!.venueName).toBe('our-venue.example');
  });

  it('a reply with an address or a phone the host never wrote is the device’s to word', () => {
    for (const reply of ['ראו https://evil.example', 'התקשרו לאולם 03-6543210', 'פרטים ב-evil.com']) {
      const a = tidyStart(startAnswer({ reply }), startCtx({ known: WEDDING }));
      expect(a.scripted).toBe(true);
      expect(a.reply).toBe('');
      expect(kinds(a)).toEqual(['create']);
    }
    const own = tidyStart(
      startAnswer({ reply: 'האתר our-venue.example נרשם כמקום האירוע?' }),
      startCtx({ known: WEDDING, hostText: 'המקום הוא our-venue.example' }),
    );
    expect(own.scripted).toBeUndefined();
    // without hostText nothing is the host's
    expect(
      tidyStart(startAnswer({ reply: 'האתר our-venue.example מתאים?' }), startCtx({ known: WEDDING }))
        .scripted,
    ).toBe(true);
  });
});

describe('the device’s words for what was capped (client/AgentProvider.tsx scriptedReply)', () => {
  const words = (a: AgentAnswer, dict = agentHe) => scriptedReply(a, dict, fmt);

  it(`more than ${AGENT.newTables} tables: the card’s number is said, and that the rest comes after`, () => {
    const a = tidy({ seating: seating({ tables: 50, seats: 10 }) });
    expect(words(a)).toBe(
      `אפשר להוסיף עד ${AGENT.newTables} שולחנות בבקשה אחת, ולכן בכרטיס יש ${AGENT.newTables}. אחרי האישור אפשר לבקש את השאר. ${agentHe.scripted.withCards}`,
    );
    expect(words(a, agentEn)).toContain(`Up to ${AGENT.newTables} tables can be added in one request`);
    // (not the plain "too much for one go", which leaves the host to guess what the card holds)
    expect(words(a)).not.toContain(agentHe.scripted.too_many);
  });

  it(`a table of more than ${AGENT.tableSeats} seats: the size on the card is said`, () => {
    const a = tidy({ seating: seating({ tables: 2, seats: 60 }) });
    expect(words(a)).toBe(
      `שולחן יכול להיות עד ${AGENT.tableSeats} מקומות, ולכן בכרטיס כל שולחן הוא של ${AGENT.tableSeats} מקומות. ${agentHe.scripted.withCards}`,
    );
    expect(words(a, agentEn)).toBe(
      `A table can have up to ${AGENT.tableSeats} seats, so each table on the card has ${AGENT.tableSeats}. ${agentEn.scripted.withCards}`,
    );
  });

  it('too many of anything else is still the plain words', () => {
    const many = Array.from({ length: AGENT.addGuests + 1 }, (_, i) => ({
      name: `אורח ${i + 1}`,
      phone: '',
      partySize: 0,
      group: '',
    }));
    expect(words(tidy({ addGuests: many }))).toContain(agentHe.scripted.too_many);
  });
});
