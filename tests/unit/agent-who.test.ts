import { describe, expect, it } from 'vitest';
import {
  groupMatcher,
  guestRefs,
  isRef,
  matchName,
  mentioned,
  nameKey,
  nameTokens,
  resolveOne,
  resolveWho,
  type WhoGuest,
  type WhoSelector,
} from '@/features/agent/model/who';

/**
 * Which guests an answer of the agent's model means (features/agent/model/who.ts): references,
 * names in words, a group, an answer. Nothing is guessed: a reference that is nobody's, or a name that
 * several guests share, never becomes a guest.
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
const LEVI = guest(uuid('cccccc03'), 'משפחת לוי', { group: 'צד הכלה', status: 'no_answer', sent: true });
const RON = guest(uuid('dddddd04'), 'רון אברהם', { group: 'חברים מהצבא', status: 'no_answer', sent: false });
const NOA = guest(uuid('eeeeee05'), 'Noa Shapiro', { group: null, status: 'coming', sent: false });
const LIST = [DANA, YOSSI, LEVI, RON, NOA];
const REFS = guestRefs(LIST);
const ref = (g: WhoGuest) => REFS.get(g.id)!;

const who = (over: Partial<WhoSelector> = {}): WhoSelector => ({
  refs: [],
  names: [],
  group: '',
  status: 'any',
  ...over,
});
const strict = { strict: true } as const;
const loose = { strict: false } as const;
const ids = (r: ReturnType<typeof resolveWho<WhoGuest>>) => (r.ok ? r.guests.map((g) => g.id) : r);

describe('guestRefs', () => {
  it('is "g" and the first six hex digits of the record’s id', () => {
    expect(ref(DANA)).toBe('gaaaaaa');
    expect(ref(NOA)).toBe('geeeeee');
    for (const r of REFS.values()) expect(isRef(r)).toBe(true);
  });

  it('gives every guest of a long list its own reference', () => {
    // 3000 ids over only 256 different six-digit heads: every head is shared many times
    const guests = Array.from({ length: 3000 }, (_, i) => ({
      id: `${(i % 256).toString(16).padStart(2, '0')}0000${i.toString(16).padStart(6, '0')}-0000-4000-8000-000000000000`,
    }));
    const refs = guestRefs(guests);
    expect(refs.size).toBe(3000);
    expect(new Set(refs.values()).size).toBe(3000);
    for (const r of refs.values()) expect(isRef(r)).toBe(true);
  });

  it('two ids that share their first six digits get two references, each its own guest', () => {
    const a = guest('abcdef11-0000-4000-8000-000000000001', 'אורח ראשון');
    const b = guest('abcdef22-0000-4000-8000-000000000002', 'אורח שני');
    const c = guest('abcdef22-9999-4000-8000-000000000003', 'אורח שלישי');
    const refs = guestRefs([a, b, c]);
    // each of the three gets as many digits as tell it from the others: none keeps the short one
    expect(Object.fromEntries(refs)).toEqual({
      [a.id]: 'gabcdef11',
      [b.id]: 'gabcdef2200',
      [c.id]: 'gabcdef2299',
    });
    expect(new Set(refs.values()).size).toBe(3);
    for (const r of refs.values()) expect(isRef(r)).toBe(true);
    for (const g of [a, b, c]) {
      const found = resolveWho(who({ refs: [refs.get(g.id)!] }), [a, b, c], refs, strict);
      expect(ids(found)).toEqual([g.id]);
    }
    // no reference opens another guest's: a reference cut short, or with more digits, is nobody's
    const all = [...refs.values()];
    for (const r of all) expect(all.filter((other) => other.startsWith(r))).toEqual([r]);
    expect(resolveWho(who({ refs: ['gabcdef'] }), [a, b, c], refs, strict).ok).toBe(false);
    expect(resolveWho(who({ refs: ['gabcdef22'] }), [a, b, c], refs, strict).ok).toBe(false);
    // …and it is the same whatever the order of the list
    for (const order of [
      [a, c, b],
      [b, a, c],
      [b, c, a],
      [c, a, b],
      [c, b, a],
    ])
      expect(Object.fromEntries(guestRefs(order))).toEqual(Object.fromEntries(refs));
  });

  it('ids that are the same but for their case and dashes share one reference (they are one record)', () => {
    const refs = guestRefs([
      { id: 'ABCDEF12-3456-4000-8000-000000000000' },
      { id: 'abcdef1234564000-8000-000000000000' },
      { id: 'abcdef12-3456-4000-8000-000000000001' },
    ]);
    expect([...refs.values()]).toEqual([
      `g${'abcdef12345640008000000000000000'}`,
      `g${'abcdef12345640008000000000000000'}`,
      `g${'abcdef12345640008000000000000001'}`,
    ]);
    for (const r of refs.values()) expect(isRef(r)).toBe(true);
  });

  it('is the same for the same list, and ignores the case and the dashes of an id', () => {
    expect([...guestRefs(LIST)]).toEqual([...REFS]);
    expect(
      guestRefs([{ id: 'ABCDEF12-3456-4000-8000-000000000000' }])
        .values()
        .next().value,
    ).toBe('gabcdef');
  });

  it('the same id listed twice keeps one reference', () => {
    const refs = guestRefs([DANA, DANA]);
    expect(refs.size).toBe(1);
    expect(refs.get(DANA.id)).toBe('gaaaaaa');
  });

  // a reference is made from the ids alone: the order of the list never changes whose it is
  it('a guest keeps its reference when the list’s order changes', () => {
    const a = { id: 'abcdef11-0000-4000-8000-000000000001' };
    const b = { id: 'abcdef22-0000-4000-8000-000000000002' };
    expect(guestRefs([b, a]).get(a.id)).toBe(guestRefs([a, b]).get(a.id));
    expect(guestRefs([b, a]).get(b.id)).toBe(guestRefs([a, b]).get(b.id));
  });

  it('a reference never passes to another guest when its guest is removed', () => {
    const a = { id: 'abcdef11-0000-4000-8000-000000000001' };
    const b = { id: 'abcdef22-0000-4000-8000-000000000002' };
    const before = guestRefs([a, b]);
    const after = guestRefs([b]);
    // "gabcdef" was a's; with a gone it must not now be b's
    expect(after.get(b.id)).not.toBe(before.get(a.id));
  });
});

describe('isRef', () => {
  it.each(['g1a2b3c', 'gabcdef', 'G1A2B3C', ' g1a2b3c ', `g${'a'.repeat(32)}`])('%s is a reference', (v) => {
    expect(isRef(v)).toBe(true);
  });
  it.each(['', 'g12345', 'gabcdeg', 'x1a2b3c', 'g1a2b3c!', `g${'a'.repeat(33)}`, 'דנה', 'gil cohen'])(
    '%s is not',
    (v) => {
      expect(isRef(v)).toBe(false);
    },
  );
});

describe('nameKey and nameTokens', () => {
  it('drops niqqud, punctuation, case and extra spaces', () => {
    expect(nameKey('  דָּנָה   כֹּהֵן! ')).toBe('דנה כהן');
    expect(nameKey('Noa  SHAPIRO-Levi')).toBe('noa shapiro levi');
    // (a geresh, gershayim or an apostrophe is a part of its word)
    expect(nameKey('ד"ר כהן')).toBe('דר כהן');
    expect(nameKey("ז'אן O'Neil ג׳ו")).toBe('זאן oneil גו');
    expect(nameKey('...')).toBe('');
  });

  it('keeps the words worth matching: no single letters, no "family of"', () => {
    expect(nameTokens('משפחת כהן')).toEqual(['כהן']);
    expect(nameTokens('את דנה ואת יוסי של הכהנים')).toEqual(['דנה', 'ואת', 'יוסי', 'הכהנים']);
    expect(nameTokens('The Cohen Family')).toEqual(['cohen']);
    // (an initial and a number are words of the name: "ד. כהן" is not any Cohen, "אורח 3" is not "אורח 7")
    expect(nameTokens('א. כהן')).toEqual(['א', 'כהן']);
    expect(nameTokens('אורח 3')).toEqual(['אורח', '3']);
  });

  // the maqaf (U+05BE) sits inside the niqqud's range, and is still a hyphen: it becomes a space
  it('a Hebrew hyphen (maqaf) separates words like any hyphen', () => {
    expect(nameKey('בן־דוד')).toBe(nameKey('בן-דוד'));
    expect(nameKey('בן־דוד')).toBe('בן דוד');
    expect(nameTokens('רונית בן־דוד')).toEqual(['רונית', 'בן', 'דוד']);
  });
  it('"בן דוד" finds the guest written "רונית בן־דוד"', () => {
    expect(matchName('בן דוד', [{ name: 'רונית בן־דוד' }])).toHaveLength(1);
    expect(matchName('בן־דוד', [{ name: 'רונית בן דוד' }])).toHaveLength(1);
  });
});

describe('matchName', () => {
  const names = (found: { name: string }[]) => found.map((g) => g.name);

  it('the same name, whatever its case, niqqud or punctuation', () => {
    expect(matchName('דנה כהן', LIST)).toEqual([DANA]);
    expect(matchName(' דנה  כהן. ', LIST)).toEqual([DANA]);
    expect(matchName('noa shapiro', LIST)).toEqual([NOA]);
  });

  it('the same name wins over names that only hold it', () => {
    const list = [{ name: 'דנה כהן לוי' }, { name: 'דנה כהן' }, { name: 'דנה' }];
    expect(names(matchName('דנה כהן', list))).toEqual(['דנה כהן']);
    expect(names(matchName('דנה', list))).toEqual(['דנה']);
  });

  it('every word must be in the guest’s name, in any order', () => {
    expect(matchName('כהן דנה', LIST)).toEqual([DANA]);
    expect(matchName('כהן', LIST)).toEqual([DANA, YOSSI]);
    expect(matchName('דנה לוי', LIST)).toEqual([]);
    expect(matchName('shapiro', LIST)).toEqual([NOA]);
  });

  it('"family of" and the like are not words to match on', () => {
    expect(matchName('משפחת כהן', [{ name: 'כהן' }, { name: 'משפחת לוי' }])).toEqual([{ name: 'כהן' }]);
    expect(matchName('לוי', LIST)).toEqual([LEVI]);
    expect(matchName('the Shapiro family', LIST)).toEqual([NOA]);
    // a name that is only such words names nobody
    expect(matchName('משפחת', LIST)).toEqual([]);
  });

  // a word is taken as it is written: its first letter is never dropped as a particle
  it.each(['ו', 'ב', 'ל', 'מ', 'ש', 'כ', 'ה'])(
    'a word that opens with %s is not read without it',
    (particle) => {
      expect(matchName(`${particle}כהן`, [LEVI, { name: 'משפחת כהן' }])).toEqual([]);
    },
  );

  it('"לכהן" does not find "משפחת כהן"; "ודנה" does not find Dana', () => {
    expect(matchName('לכהן', [{ name: 'משפחת כהן' }, { name: 'דנה לוי' }])).toEqual([]);
    expect(matchName('ודנה', LIST)).toEqual([]);
    expect(matchName('לדנה כהן', LIST)).toEqual([]);
    // the guest whose name is written with the letter is found by it
    expect(names(matchName('לכהן', [{ name: 'משפחת כהן' }, { name: 'רות לכהן' }]))).toEqual(['רות לכהן']);
  });

  it.each([
    ['שגיא', 'גיא'],
    ['שרון', 'רון'],
    ['לוי', 'ויקי'],
    ['משה', 'שהם'],
    ['לאה', 'אהרון'],
    ['הדס', 'דסי'],
    ['בר', 'רון'],
    ['לי', 'יעל'],
    ['ולכהן', 'כהן'],
    ['bob', 'ob'],
  ])('"%s" is not the guest called "%s"', (asked, listed) => {
    expect(matchName(asked, [{ name: `${listed} כהן` }])).toEqual([]);
    expect(matchName(`${asked} כהן`, [{ name: `${listed} כהן` }])).toEqual([]);
    // and beside the guest who is called that, only that guest
    expect(names(matchName(asked, [{ name: `${listed} כהן` }, { name: `${asked} לוי` }]))).toEqual([
      `${asked} לוי`,
    ]);
  });

  it('a name on nobody is said not to be on the list, for a write too', () => {
    const list = [guest(uuid('a1a1a1'), 'גיא לוי'), guest(uuid('b2b2b2'), 'רון אברהם')];
    const refs = guestRefs(list);
    expect(resolveOne('שגיא', list, refs)).toEqual({ ok: false, reason: 'unknown_guest', name: 'שגיא' });
    expect(resolveOne('שרון', list, refs)).toEqual({ ok: false, reason: 'unknown_guest', name: 'שרון' });
  });

  it('a word of three letters or more may open a word of the guest’s name ("דני" for "דניאל")', () => {
    const list = [{ name: 'דניאל כהן' }, { name: 'יוסי לוי' }, { name: 'אביגיל שפירא' }];
    expect(names(matchName('דני', list))).toEqual(['דניאל כהן']);
    expect(names(matchName('דני כהן', list))).toEqual(['דניאל כהן']);
    expect(names(matchName('כהן דני', list))).toEqual(['דניאל כהן']);
    expect(names(matchName('אבי', list))).toEqual(['אביגיל שפירא']);
    // (a final letter is another letter: "רון" does not open "רונית")
    expect(matchName('רון', [{ name: 'רונית שפירא' }])).toEqual([]);
    // every word must fit: the first name of one guest and the surname of another is nobody
    expect(matchName('דני לוי', list)).toEqual([]);
    // two letters open nothing, and a word is never found in the middle or at the end of another
    expect(matchName('דנ', list)).toEqual([]);
    expect(matchName('ניאל', list)).toEqual([]);
    expect(matchName('אל', list)).toEqual([]);
    expect(names(matchName('dan', [{ name: 'Daniel Cohen' }, { name: 'Jordan Levi' }]))).toEqual([
      'Daniel Cohen',
    ]);
  });

  it('a word found whole wins over a word that only opens one', () => {
    const list = [{ name: 'דניאל כהן' }, { name: 'דני לוי' }, { name: 'אביגיל שפירא' }, { name: 'אביטל רז' }];
    expect(names(matchName('דני', list))).toEqual(['דני לוי']);
    expect(names(matchName('דניאל', list))).toEqual(['דניאל כהן']);
    // nobody has it whole: everyone it opens
    expect(names(matchName('אבי', list))).toEqual(['אביגיל שפירא', 'אביטל רז']);
  });

  it('nothing to match on is nobody', () => {
    expect(matchName('', LIST)).toEqual([]);
    expect(matchName('   ', LIST)).toEqual([]);
    expect(matchName('?!', LIST)).toEqual([]);
    expect(matchName('זלדה', LIST)).toEqual([]);
    expect(matchName('דנה', [])).toEqual([]);
  });

  // a plain surname ("לוי", "משה") never drags in a guest whose name opens like it without its first letter
  it('"לוי" does not mean a guest called "ויקי"', () => {
    expect(names(matchName('לוי', [{ name: 'משפחת לוי' }, { name: 'ויקי כהן' }]))).toEqual(['משפחת לוי']);
  });
  it('"לוי" alone on a list without any Levi finds nobody', () => {
    expect(matchName('לוי', [{ name: 'ויקי כהן' }])).toEqual([]);
  });
  it('"משה" does not mean a guest called "שהם"', () => {
    expect(names(matchName('משה', [{ name: 'משה ורחל כהן' }, { name: 'שהם לוי' }]))).toEqual([
      'משה ורחל כהן',
    ]);
  });
});

describe('resolveWho', () => {
  it('references name their guests, whatever their case or the spaces around', () => {
    expect(ids(resolveWho(who({ refs: [ref(DANA), ref(RON)] }), LIST, REFS, strict))).toEqual([
      DANA.id,
      RON.id,
    ]);
    expect(ids(resolveWho(who({ refs: [` ${ref(DANA).toUpperCase()} `] }), LIST, REFS, strict))).toEqual([
      DANA.id,
    ]);
  });

  it('names name their guests; a reference written among the names (or the other way) still works', () => {
    expect(ids(resolveWho(who({ names: ['דנה כהן', 'רון'] }), LIST, REFS, strict))).toEqual([
      DANA.id,
      RON.id,
    ]);
    expect(ids(resolveWho(who({ names: [ref(LEVI)] }), LIST, REFS, strict))).toEqual([LEVI.id]);
    expect(ids(resolveWho(who({ refs: ['משפחת לוי'] }), LIST, REFS, strict))).toEqual([LEVI.id]);
  });

  it('the same guest named twice is one guest', () => {
    const found = resolveWho(
      who({ refs: [ref(DANA), ref(DANA)], names: ['דנה כהן', 'דנה'] }),
      LIST,
      REFS,
      strict,
    );
    expect(ids(found)).toEqual([DANA.id]);
  });

  it('a reference that is nobody’s is never searched as a name, and never guessed', () => {
    expect(resolveWho(who({ refs: ['g999999'] }), LIST, REFS, strict)).toEqual({
      ok: false,
      reason: 'unknown_guest',
    });
    expect(resolveWho(who({ names: ['g999999'] }), LIST, REFS, loose)).toEqual({
      ok: false,
      reason: 'unknown_guest',
    });
    // a longer or shorter form of a real reference is not that guest
    expect(resolveWho(who({ refs: [`${ref(DANA)}aa`] }), LIST, REFS, strict).ok).toBe(false);
    expect(resolveWho(who({ refs: [ref(DANA).slice(0, 6)] }), LIST, REFS, strict).ok).toBe(false);
  });

  it('a name nobody has is "unknown", with the name (cut to 60 characters)', () => {
    expect(resolveWho(who({ names: ['זלדה'] }), LIST, REFS, strict)).toEqual({
      ok: false,
      reason: 'unknown_guest',
      name: 'זלדה',
    });
    const long = 'ק'.repeat(200);
    const res = resolveWho(who({ names: [long] }), LIST, REFS, strict);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.name).toHaveLength(60);
  });

  it('one bad item fails the whole selector: a valid guest beside it is not taken alone', () => {
    expect(resolveWho(who({ refs: [ref(DANA), 'g999999'] }), LIST, REFS, strict).ok).toBe(false);
    expect(resolveWho(who({ refs: [ref(DANA)], names: ['זלדה'] }), LIST, REFS, loose)).toMatchObject({
      ok: false,
      reason: 'unknown_guest',
      name: 'זלדה',
    });
  });

  it('strict: a name several guests share is "ambiguous", with the candidates', () => {
    expect(resolveWho(who({ names: ['כהן'] }), LIST, REFS, strict)).toEqual({
      ok: false,
      reason: 'ambiguous_guest',
      name: 'כהן',
      candidates: ['דנה כהן', 'יוסי כהן'],
    });
  });

  it('strict: the group or the answer given with a shared name tells which guest is meant', () => {
    expect(ids(resolveWho(who({ names: ['כהן'], group: 'צד הכלה' }), LIST, REFS, strict))).toEqual([DANA.id]);
    expect(ids(resolveWho(who({ names: ['כהן'], group: 'חתן' }), LIST, REFS, strict))).toEqual([YOSSI.id]);
    expect(ids(resolveWho(who({ names: ['כהן'], status: 'declined' }), LIST, REFS, strict))).toEqual([
      YOSSI.id,
    ]);
    expect(
      ids(resolveWho(who({ names: ['כהן'], group: 'צד הכלה', status: 'coming' }), LIST, REFS, strict)),
    ).toEqual([DANA.id]);
    // beside a guest named by reference too
    expect(
      ids(resolveWho(who({ refs: [ref(LEVI)], names: ['כהן'], group: 'צד הכלה' }), LIST, REFS, strict)),
    ).toEqual([LEVI.id, DANA.id]);
  });

  it('strict: when they still leave several, or none, it stays "ambiguous"', () => {
    const AVI = guest(uuid('abab0006'), 'אבי כהן', { group: 'עבודה', status: 'coming', sent: true });
    const list = [...LIST, AVI];
    const refs = guestRefs(list);
    // several are left: the candidates are the ones left
    expect(resolveWho(who({ names: ['כהן'], group: 'צד' }), list, refs, strict)).toEqual({
      ok: false,
      reason: 'ambiguous_guest',
      name: 'כהן',
      candidates: ['דנה כהן', 'יוסי כהן'],
    });
    expect(resolveWho(who({ names: ['כהן'], status: 'coming' }), list, refs, strict)).toEqual({
      ok: false,
      reason: 'ambiguous_guest',
      name: 'כהן',
      candidates: ['דנה כהן', 'אבי כהן'],
    });
    // none is left: everyone the name fits
    expect(resolveWho(who({ names: ['כהן'], group: 'חברים מהצבא' }), list, refs, strict)).toEqual({
      ok: false,
      reason: 'ambiguous_guest',
      name: 'כהן',
      candidates: ['דנה כהן', 'יוסי כהן', 'אבי כהן'],
    });
    expect(resolveWho(who({ names: ['כהן'], status: 'not_sent' }), list, refs, strict)).toMatchObject({
      reason: 'ambiguous_guest',
      candidates: ['דנה כהן', 'יוסי כהן', 'אבי כהן'],
    });
  });

  it('strict: at most five candidates are named', () => {
    const many = Array.from({ length: 9 }, (_, i) =>
      guest(uuid('f0f0f0', i), `כהן ${'אבגדהוזחט'[i]}${'אבגדהוזחט'[i]}`),
    );
    const res = resolveWho(who({ names: ['כהן'] }), many, guestRefs(many), strict);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.candidates).toHaveLength(5);
  });

  it('not strict (a list to look at): a name brings every guest it fits', () => {
    expect(ids(resolveWho(who({ names: ['כהן'] }), LIST, REFS, loose))).toEqual([DANA.id, YOSSI.id]);
  });

  it('a group chooses by itself when nobody is named', () => {
    expect(ids(resolveWho(who({ group: 'צד הכלה' }), LIST, REFS, strict))).toEqual([DANA.id, LEVI.id]);
    // part of the group's name, and with a particle
    expect(ids(resolveWho(who({ group: 'צבא' }), LIST, REFS, strict))).toEqual([RON.id]);
    expect(ids(resolveWho(who({ group: 'מהצבא' }), LIST, REFS, strict))).toEqual([RON.id]);
    expect(resolveWho(who({ group: 'עבודה' }), LIST, REFS, strict)).toEqual({ ok: false, reason: 'nobody' });
  });

  it.each([
    ['coming', [DANA.id, NOA.id]],
    ['declined', [YOSSI.id]],
    ['no_answer', [LEVI.id, RON.id]],
    ['not_sent', [RON.id, NOA.id]],
  ] as const)('the answer "%s" chooses by itself', (status, expected) => {
    expect(ids(resolveWho(who({ status }), LIST, REFS, strict))).toEqual(expected);
  });

  it('a group and an answer together narrow each other', () => {
    expect(ids(resolveWho(who({ group: 'צד הכלה', status: 'no_answer' }), LIST, REFS, strict))).toEqual([
      LEVI.id,
    ]);
    expect(resolveWho(who({ group: 'צד החתן', status: 'coming' }), LIST, REFS, strict)).toEqual({
      ok: false,
      reason: 'nobody',
    });
  });

  it('a change is never made to a guest whose name only begins like the one asked for', () => {
    const list = [
      guest('a1111111-0000-4000-8000-000000000001', 'אביטל מזרחי'),
      guest('a2222222-0000-4000-8000-000000000002', 'דנה לוין'),
      guest('a3333333-0000-4000-8000-000000000003', 'דנה כהן'),
      guest('a4444444-0000-4000-8000-000000000004', 'אורח 7'),
      guest('a5555555-0000-4000-8000-000000000005', "ז'אן לוי"),
      guest('a6666666-0000-4000-8000-000000000006', 'משפחת פרץ'),
    ];
    const refs = guestRefs(list);
    const ask = (name: string) => resolveWho(who({ names: [name] }), list, refs, { strict: true });
    expect(ask('אבי מזרחי')).toEqual({
      ok: false,
      reason: 'ambiguous_guest',
      name: 'אבי מזרחי',
      candidates: ['אביטל מזרחי'],
    });
    expect(ask('לוי')).toMatchObject({ ok: true, guests: [list[4]] });
    expect(ask('משפחת כהן')).toMatchObject({ ok: false, reason: 'ambiguous_guest', candidates: ['דנה כהן'] });
    expect(ask('משפחת פרץ')).toMatchObject({ ok: true, guests: [list[5]] });
    expect(ask('פרץ')).toMatchObject({ ok: true, guests: [list[5]] });
    expect(ask('אורח 3')).toEqual({ ok: false, reason: 'unknown_guest', name: 'אורח 3' });
    expect(ask('אן לוי')).toEqual({ ok: false, reason: 'unknown_guest', name: 'אן לוי' });
    expect(ask("ז'אן")).toMatchObject({ ok: true, guests: [list[4]] });
    expect(ask('ד. כהן')).toEqual({ ok: false, reason: 'unknown_guest', name: 'ד. כהן' });
    // a list to look at is not a change: the near ones are shown
    expect(resolveWho(who({ names: ['אבי מזרחי'] }), list, refs, { strict: false })).toMatchObject({
      ok: true,
      guests: [list[0]],
    });
  });

  it('a group asked for with its particle is the group called exactly that', () => {
    const list = [
      guest('b1111111-0000-4000-8000-000000000001', 'דנה', { group: 'חברים' }),
      guest('b2222222-0000-4000-8000-000000000002', 'יוסי', { group: 'חברים מהצבא' }),
    ];
    for (const asked of ['חברים', 'החברים', 'מהחברים'])
      expect(list.filter(groupMatcher(list, asked)).map((g) => g.name)).toEqual(['דנה']);
  });

  it('named guests are narrowed by the group and the answer, never widened', () => {
    const named = who({ refs: [ref(DANA), ref(YOSSI)], status: 'coming' });
    expect(ids(resolveWho(named, LIST, REFS, strict))).toEqual([DANA.id]);
    expect(resolveWho(who({ refs: [ref(YOSSI)], group: 'צד הכלה' }), LIST, REFS, strict)).toEqual({
      ok: false,
      reason: 'nobody',
    });
  });

  it('a selector with nothing in it means nobody, never everyone', () => {
    expect(resolveWho(who(), LIST, REFS, strict)).toEqual({ ok: false, reason: 'empty' });
    expect(resolveWho(who({ refs: ['', '  '], names: [' '], group: '   ' }), LIST, REFS, strict)).toEqual({
      ok: false,
      reason: 'empty',
    });
    expect(resolveWho(who(), LIST, REFS, loose)).toEqual({ ok: false, reason: 'empty' });
  });

  it('…unless the whole list was asked for (allowAll)', () => {
    const all = resolveWho(who(), LIST, REFS, { strict: false, allowAll: true });
    expect(ids(all)).toEqual(LIST.map((g) => g.id));
    // a copy: the caller may cut it
    if (all.ok) expect(all.guests).not.toBe(LIST);
    // allowAll does not turn "nobody fits" into everyone
    expect(resolveWho(who({ group: 'עבודה' }), LIST, REFS, { strict: false, allowAll: true })).toEqual({
      ok: false,
      reason: 'nobody',
    });
  });

  it('an empty list: a name is unknown, a filter is nobody, everything is an empty list', () => {
    const none = new Map<string, string>();
    expect(resolveWho(who({ names: ['דנה'] }), [], none, strict)).toMatchObject({ reason: 'unknown_guest' });
    expect(resolveWho(who({ status: 'coming' }), [], none, strict)).toEqual({ ok: false, reason: 'nobody' });
    expect(resolveWho(who(), [], none, { strict: false, allowAll: true })).toEqual({ ok: true, guests: [] });
  });

  it('a guest without a reference can still be named in words', () => {
    expect(ids(resolveWho(who({ names: ['דנה כהן'] }), LIST, new Map(), strict))).toEqual([DANA.id]);
    expect(resolveWho(who({ refs: [ref(DANA)] }), LIST, new Map(), strict)).toEqual({
      ok: false,
      reason: 'unknown_guest',
    });
  });

  // a group is matched word by word, never by a part of a word
  it('the group "הורים" does not choose the guests of the group "מורים"', () => {
    const list = [
      guest(uuid('a1a1a1'), 'דנה', { group: 'הורים' }),
      guest(uuid('b2b2b2'), 'רון', { group: 'מורים' }),
    ];
    const found = resolveWho(who({ group: 'הורים' }), list, guestRefs(list), strict);
    expect(found.ok && found.guests.map((g) => g.name)).toEqual(['דנה']);
  });
  it('the group "כלה" does not choose the guests of the group "קהילה"', () => {
    const list = [
      guest(uuid('a1a1a1'), 'דנה', { group: 'צד הכלה' }),
      guest(uuid('b2b2b2'), 'רון', { group: 'קהילה' }),
    ];
    const found = resolveWho(who({ group: 'כלה' }), list, guestRefs(list), strict);
    expect(found.ok && found.guests.map((g) => g.name)).toEqual(['דנה']);
  });
});

describe('groupMatcher', () => {
  const inGroups = (groups: (string | null)[], wanted: string) => {
    const list = groups.map((group) => ({ group }));
    return list.filter(groupMatcher(list, wanted)).map((g) => g.group);
  };

  it('a group called exactly that is the only one meant', () => {
    const groups = ['חברים', 'חברים מהצבא', 'חברים מהעבודה', 'משפחה', null];
    expect(inGroups(groups, 'חברים')).toEqual(['חברים']);
    // whatever its case, niqqud or punctuation
    expect(inGroups(groups, ' חֲבֵרִים! ')).toEqual(['חברים']);
    expect(inGroups(groups, 'חברים מהצבא')).toEqual(['חברים מהצבא']);
    expect(inGroups(['Friends', 'Friends from work'], 'friends')).toEqual(['Friends']);
  });

  it('with no group called exactly that: the groups whose names hold its words', () => {
    const groups = ['חברים מהצבא', 'חברים מהעבודה', 'משפחה', null];
    expect(inGroups(groups, 'חברים')).toEqual(['חברים מהצבא', 'חברים מהעבודה']);
    expect(inGroups(groups, 'חברים צבא')).toEqual(['חברים מהצבא']);
    expect(inGroups(groups, 'צבא חברים')).toEqual(['חברים מהצבא']);
    // every word asked for must be there
    expect(inGroups(groups, 'חברים מהלימודים')).toEqual([]);
  });

  it('a word may carry one or two attached particles, on either side', () => {
    const groups = ['חברים מהצבא', 'צד הכלה', 'עבודה'];
    expect(inGroups(groups, 'צבא')).toEqual(['חברים מהצבא']);
    expect(inGroups(groups, 'הצבא')).toEqual(['חברים מהצבא']);
    expect(inGroups(groups, 'מהצבא')).toEqual(['חברים מהצבא']);
    expect(inGroups(groups, 'כלה')).toEqual(['צד הכלה']);
    expect(inGroups(groups, 'הכלה')).toEqual(['צד הכלה']);
    expect(inGroups(groups, 'מהעבודה')).toEqual(['עבודה']);
    expect(inGroups(groups, 'שמהעבודה')).toEqual([]);
  });

  it.each([
    ['הורים', 'מורים'],
    ['מורים', 'הורים'],
    ['כלה', 'קהילה'],
    ['חבר', 'חברים'],
    ['צב', 'חברים מהצבא'],
    ['work', 'coworkers'],
  ])('never a part of a word: "%s" is not the group "%s"', (wanted, group) => {
    expect(inGroups([group], wanted)).toEqual([]);
  });

  it('nothing asked for, or no group, is nobody', () => {
    expect(inGroups(['חברים', null, ''], '')).toEqual([]);
    expect(inGroups(['חברים', null, ''], '  ')).toEqual([]);
    expect(inGroups(['חברים', null, ''], '?!')).toEqual([]);
    expect(inGroups([null, ''], 'חברים')).toEqual([]);
    expect(inGroups([], 'חברים')).toEqual([]);
  });

  it('resolveWho reads a group the same way', () => {
    const list = [
      guest(uuid('a1a1a1'), 'דנה', { group: 'חברים' }),
      guest(uuid('b2b2b2'), 'רון', { group: 'חברים מהצבא' }),
      guest(uuid('c3c3c3'), 'נועה', { group: 'חברים מהעבודה' }),
    ];
    const refs = guestRefs(list);
    const inGroup = (group: string, among = list) => {
      const found = resolveWho(who({ group }), among, refs, strict);
      return found.ok ? found.guests.map((g) => g.name) : found.reason;
    };
    expect(inGroup('חברים')).toEqual(['דנה']);
    expect(inGroup('חברים', list.slice(1))).toEqual(['רון', 'נועה']);
    expect(inGroup('עבודה')).toEqual(['נועה']);
    expect(inGroup('משפחה')).toBe('nobody');
  });
});

describe('resolveOne', () => {
  it('one guest by a reference or by a name', () => {
    expect(ids(resolveOne(ref(RON), LIST, REFS))).toEqual([RON.id]);
    expect(ids(resolveOne('רון אברהם', LIST, REFS))).toEqual([RON.id]);
  });
  it('never two, never a guess', () => {
    expect(resolveOne('כהן', LIST, REFS)).toMatchObject({ ok: false, reason: 'ambiguous_guest' });
    expect(resolveOne('', LIST, REFS)).toEqual({ ok: false, reason: 'empty' });
    expect(resolveOne('g000000', LIST, REFS)).toEqual({ ok: false, reason: 'unknown_guest' });
  });
});

describe('mentioned', () => {
  it('the guests whose names share a word with what the host wrote', () => {
    expect(mentioned(['תעדכנו את דנה כהן'], LIST, 60)).toEqual([DANA, YOSSI]);
    expect(mentioned(['what about Shapiro?'], LIST, 60)).toEqual([NOA]);
  });

  it('reads a word with its particle too ("לרון", "ומשפחת לוי")', () => {
    expect(mentioned(['תשלחו לרון ולמשפחת לוי'], LIST, 60)).toEqual([LEVI, RON]);
    // (only which rows the model is shown: a name in an answer is still taken as written)
    expect(mentioned(['תעדכנו לדנה'], LIST, 60)).toEqual([DANA]);
    expect(matchName('לדנה', LIST)).toEqual([]);
  });

  it('looks at every text given, keeps the list’s order, and stops at the cap', () => {
    expect(mentioned(['רון', 'שפירו', 'לוי'], LIST, 60)).toEqual([LEVI, RON]);
    expect(mentioned(['כהן לוי רון shapiro'], LIST, 3)).toEqual([DANA, YOSSI, LEVI]);
    expect(mentioned(['כהן'], LIST, 0)).toEqual([]);
  });

  it('nothing said, or nothing shared, is nobody', () => {
    expect(mentioned([], LIST, 60)).toEqual([]);
    expect(mentioned(['', '  ', '?!'], LIST, 60)).toEqual([]);
    expect(mentioned(['מתי האירוע'], LIST, 60)).toEqual([]);
    // "משפחת" alone is not a mention of every family
    expect(mentioned(['כל משפחת'], LIST, 60)).toEqual([]);
  });

  it('stays fast on a long list and a long message', () => {
    const many = Array.from({ length: 20_000 }, (_, i) => guest(uuid('c0c0c0', i), `אורח ${i} כהן`));
    const t0 = performance.now();
    const found = mentioned([`${'מילה '.repeat(2000)} כהן`], many, 60);
    expect(found).toHaveLength(60);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
