import { describe, expect, it } from 'vitest';
import { AGENT } from '@/features/agent/model/protocol';
import {
  findNearPhones,
  findPhones,
  hidePhones,
  newPhoneBook,
  readPastedGuests,
  scrubPhones,
  showPhones,
  showPhonesDeep,
} from '@/features/agent/model/paste';

/**
 * What the device does before a message leaves it (features/agent/model/paste.ts): a phone number
 * becomes a placeholder the model can only copy, and a pasted list of guests is read on the device.
 */

const hide = (text: string) => {
  const book = newPhoneBook();
  const hidden = hidePhones(text, book);
  return { hidden, book, phones: [...book.byToken.values()], back: showPhones(hidden, book) };
};
/** Seven digits in a row or more: what a phone leaves behind when it is not hidden. */
const LONG_DIGITS = /\d{7,}/;

describe('hidePhones / showPhones', () => {
  it.each([
    ['050-1234567'],
    ['0501234567'],
    ['+972501234567'],
    ['972-50-123-4567'],
    ['+972 50 123 4567'],
    ['050 123 4567'],
    ['050-123-4567'],
    ['052.123.4567'],
    ['03-1234567'],
    ['+1 (415) 555-2671'],
    ['+44 20 7946 0958'],
  ])('%s is hidden, and comes back exactly as typed', (phone) => {
    const text = `תוסיפו את דנה כהן ${phone} בבקשה`;
    const { hidden, phones, back } = hide(text);
    expect(hidden).toBe('תוסיפו את דנה כהן [[tel1]] בבקשה');
    expect(phones).toEqual([phone]);
    expect(back).toBe(text);
  });

  it('a phone at the start, at the end, in brackets, after a colon or a comma', () => {
    for (const text of [
      '0501234567 זה של דנה',
      'דנה: 0501234567',
      'טל:0501234567',
      'דנה (0501234567)',
      'דנה,0501234567.',
    ]) {
      const { hidden, back } = hide(text);
      expect(hidden).not.toMatch(LONG_DIGITS);
      expect(hidden).toContain('[[tel1]]');
      expect(back).toBe(text);
    }
  });

  it('several phones in one message get a placeholder each, in order', () => {
    const text = 'דנה 050-1234567, יוסי 052-7654321 ורון 0539998877';
    const { hidden, phones, back } = hide(text);
    expect(hidden).toBe('דנה [[tel1]], יוסי [[tel2]] ורון [[tel3]]');
    expect(phones).toEqual(['050-1234567', '052-7654321', '0539998877']);
    expect(back).toBe(text);
  });

  it('the same phone twice keeps one placeholder, however it is written', () => {
    const { hidden, phones } = hide('דנה 050-1234567 ושוב 0501234567 ועוד 050 123 4567');
    expect(hidden).toBe('דנה [[tel1]] ושוב [[tel1]] ועוד [[tel1]]');
    expect(phones).toEqual(['050-1234567']);
  });

  it('a book carries on through a conversation: the same phone later is the same placeholder', () => {
    const book = newPhoneBook();
    expect(hidePhones('דנה 0501234567', book)).toBe('דנה [[tel1]]');
    expect(hidePhones('יוסי 0527654321', book)).toBe('יוסי [[tel2]]');
    expect(hidePhones('שוב דנה 050-1234567', book)).toBe('שוב דנה [[tel1]]');
    expect(showPhones('[[tel2]] ואז [[tel1]]', book)).toBe('0527654321 ואז 0501234567');
  });

  it('a small number after a phone (how many are invited) stays outside the placeholder', () => {
    const { hidden, phones } = hide('משפחת לוי 052-1234567 4');
    expect(hidden).toBe('משפחת לוי [[tel1]] 4');
    expect(phones).toEqual(['052-1234567']);
  });

  it.each([
    'האירוע ב-2027-06-17',
    'האירוע ב-17.06.2027',
    'ב-17/06/2027 בשעה 19:30',
    'בשעה 19:30',
    'מ-19:00 עד 23:30',
    '250 אורחים ו-25 שולחנות של 10',
    'התקציב 12,500 ש"ח',
    'מחיר 12500',
    'שנת 2027',
    '1234567',
    'קוד 12345678',
    'כתובת: הרצל 15, דירה 4, תל אביב 6100000',
    'שולחן 12 ושולחן 13',
    'גיל 40',
  ])('%s has no phone in it and is left alone', (text) => {
    const { hidden, phones } = hide(text);
    expect(hidden).toBe(text);
    expect(phones).toEqual([]);
  });

  it('letters glued to the digits are no shield: the phone in them is hidden all the same', () => {
    expect(hide('tel0521234567').hidden).toBe('tel[[tel1]]');
    expect(hide('טל0521234567').hidden).toBe('טל[[tel1]]');
    expect(hide('order A0501234567').hidden).toBe('order A[[tel1]]');
    expect(hide('IMG0501234567.jpg').hidden).toBe('IMG[[tel1]].jpg');
    expect(hide('0521234567abc').hidden).toBe('[[tel1]]abc');
    const glued = hide('דנה0521234567כהן');
    expect(glued.hidden).toBe('דנה[[tel1]]כהן');
    expect(glued.phones).toEqual(['0521234567']);
    expect(glued.back).toBe('דנה0521234567כהן');
  });

  it.each([['052/1234567'], ['03/1234567'], ['052־1234567'], ['052־123־4567'], ['052 / 123 / 4567']])(
    '%s: a slash and the Hebrew hyphen (maqaf) are marks a phone is written with',
    (phone) => {
      const text = `דנה ${phone} בבקשה`;
      const { hidden, phones, back } = hide(text);
      expect(hidden).toBe('דנה [[tel1]] בבקשה');
      expect(phones).toEqual([phone]);
      expect(back).toBe(text);
    },
  );

  it('two phones with a slash between them are two phones', () => {
    const { hidden, phones } = hide('0521234567/0531234567');
    expect(hidden).toBe('[[tel1]]/[[tel2]]');
    expect(phones).toEqual(['0521234567', '0531234567']);
  });

  it.each([['1-700-123-456'], ['1-800-123-456'], ['1700123456'], ['1 700 123 456']])(
    'the business line %s is a phone',
    (phone) => {
      const { hidden, phones } = hide(`להזמנות ${phone}`);
      expect(hidden).toBe('להזמנות [[tel1]]');
      expect(phones).toEqual([phone]);
    },
  );

  it('a date written with slashes is still a date', () => {
    for (const text of ['ב-17/06/2027', '3/6/27', '2027/06/17', '12/24 שולחנות'])
      expect(hide(text).hidden).toBe(text);
    expect(hide('ב-17/06 0521234567').hidden).toBe('ב-17/06 [[tel1]]');
  });

  it('marks no one sees are taken out before the phones are looked for', () => {
    // a zero-width space, direction marks, a byte-order mark: inside the number or around it
    for (const mark of ['\u200b', '\u200e', '\u200f', '\u202a', '\u202c', '\u2066', '\u2069', '\ufeff']) {
      const inside = hide(`דנה 052${mark}123${mark}4567 בבקשה`);
      expect(inside.hidden, JSON.stringify(mark)).toBe('דנה [[tel1]] בבקשה');
      expect(inside.phones).toEqual(['0521234567']);
      expect(hide(`${mark}0521234567${mark}`).hidden).toBe('[[tel1]]');
      expect(hide(`דנ${mark}ה כהן`).hidden).toBe('דנה כהן');
    }
    // (the text sent is the text without them, so what comes back is the text without them)
    expect(hide('\u200fדנה 052\u200b1234567\u200f').back).toBe('דנה 0521234567');
  });

  it('the joiners (U+200C, U+200D) stay: an emoji of a family is made with them', () => {
    const family = '👨\u200d👩\u200d👧';
    expect(hide(`${family} משפחת לוי 0541234567`).hidden).toBe(`${family} משפחת לוי [[tel1]]`);
    expect(hide('מי\u200cדע').hidden).toBe('מי\u200cדע');
  });

  it('more than fifteen digits is not a phone', () => {
    expect(hide('4580123412341234').hidden).toBe('4580123412341234');
  });

  it('a placeholder the book does not know becomes nothing; the text is trimmed', () => {
    expect(showPhones(' דנה [[tel9]] ', newPhoneBook())).toBe('דנה');
    expect(showPhones('[[tel1]]', newPhoneBook())).toBe('');
    expect(showPhones('[[tel]] [[tel1234]] [tel1]', newPhoneBook())).toBe('[[tel]] [[tel1234]] [tel1]');
  });

  it('comes back as typed: many messages, each phone written one way', () => {
    const phones = ['050-1234567', '+972 52 765 4321', '0539998877', '03-6543210', '972-54-111-2222'];
    const words = ['תוסיפו את', 'דנה', 'ואת יוסי,', 'מחר ב-19:30', 'שולחן 4', '(חברים)', 'ב-17.06.2027,'];
    for (let seed = 0; seed < 200; seed++) {
      const parts: string[] = [];
      for (let i = 0; i < 6; i++) {
        parts.push(words[(seed * 7 + i * 3) % words.length]!);
        if ((seed + i) % 2 === 0) parts.push(phones[(seed + i * 5) % phones.length]!);
      }
      // (a phone followed by a line break or a number has its own cases below)
      const text = parts.join(' , ');
      const { hidden, back } = hide(text);
      expect(hidden, text).not.toMatch(LONG_DIGITS);
      expect(back, text).toBe(text);
    }
  });

  it('never throws, and stays fast, on long and strange input', () => {
    const cases = [
      '',
      ' ',
      '0'.repeat(200_000),
      '0 '.repeat(100_000),
      '+'.repeat(50_000),
      '(-.) '.repeat(40_000),
      `${'9'.repeat(30)} `.repeat(5000),
      '\u200f0501234567\u200f',
      '😀0501234567😀',
    ];
    const t0 = performance.now();
    for (const text of cases) expect(() => hide(text)).not.toThrow();
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(hide('😀0501234567😀').hidden).toBe('😀[[tel1]]😀');
  });

  // a line break or a tab never joins two numbers, and two phones side by side are two phones
  it('two phones on two lines are both hidden', () => {
    const { hidden, phones } = hide('הטלפונים שלהם:\n0501234567\n0521234567');
    expect(hidden).not.toMatch(LONG_DIGITS);
    expect(phones).toEqual(['0501234567', '0521234567']);
  });
  it('two phones with a space between them are both hidden', () => {
    const { hidden, phones } = hide('דנה 0501234567 0521234567');
    expect(hidden).not.toMatch(LONG_DIGITS);
    expect(hidden).toBe('דנה [[tel1]] [[tel2]]');
    expect(phones).toEqual(['0501234567', '0521234567']);
  });
  it('a phone at the end of a line does not swallow the start of the next line', () => {
    const { hidden, phones } = hide('050-1234567\n052-7654321');
    expect(phones).toEqual(['050-1234567', '052-7654321']);
    expect(hidden).toBe('[[tel1]]\n[[tel2]]');
  });

  // a date followed by an hour (what the start chat asks for) is read group by group: it is no phone
  it.each([
    '17.06.2027 19:30',
    '2027-06-17 20:00',
    '17.6.2027 19:30',
    '17-06-2027 19:30',
    '17/06/2027 19:30',
  ])('the date and time "%s" is not a phone', (when) => {
    const text = `האירוע ב-${when}`;
    expect(hide(text).hidden).toBe(text);
  });
  it('a range of dates is not a phone', () => {
    expect(hide('17.06 - 19.06.2027').hidden).toBe('17.06 - 19.06.2027');
  });

  // a count next to a phone, before it or after it, is told apart from the phone
  it('a small number before a phone is not part of the phone', () => {
    const { hidden, phones } = hide('משפחת לוי 4 0521234567');
    expect(phones).toEqual(['0521234567']);
    expect(hidden).toBe('משפחת לוי 4 [[tel1]]');
  });

  it('a number of three digits after a phone is not part of the phone', () => {
    const { hidden, phones } = hide('תתקשרו ליוסי 0541234567 250 מוזמנים');
    expect(phones).toEqual(['0541234567']);
    expect(hidden).toBe('תתקשרו ליוסי [[tel1]] 250 מוזמנים');
  });

  // a placeholder's number has three digits: the book holds 999 phones, and one past that is left out
  // of the text ("[tel]") rather than sent — it cannot be put back
  it('the book holds 999 phones: every placeholder handed out can be put back, and a phone past it is never sent', () => {
    const book = newPhoneBook();
    const phones = Array.from({ length: 1001 }, (_, i) => `05${10_000_000 + i}`);
    const hidden = hidePhones(phones.join(', '), book);
    // no digits of any phone are left, of the first 999 or of the rest
    expect(hidden).not.toMatch(LONG_DIGITS);
    for (const phone of phones) expect(hidden).not.toContain(phone);
    expect(book.byToken.size).toBe(999);
    const parts = hidden.split(', ');
    expect(parts).toHaveLength(1001);
    expect(parts.slice(0, 999)).toEqual(Array.from({ length: 999 }, (_, i) => `[[tel${i + 1}]]`));
    expect(parts.slice(999)).toEqual(['[tel]', '[tel]']);
    // every placeholder is one showPhones reads
    expect(hidden).not.toMatch(/tel\d{4}/);
    expect(showPhones(hidden, book)).toBe([...phones.slice(0, 999), '[tel]', '[tel]'].join(', '));
    // a phone the full book already knows keeps its placeholder; a new one is still left out
    expect(hidePhones(`שוב ${phones[4]!} ועוד 0539998877`, book)).toBe('שוב [[tel5]] ועוד [tel]');
    expect(book.byToken.size).toBe(999);
  });
});

describe('findPhones', () => {
  it('says where each phone is, and what was written', () => {
    const text = 'דנה 050-1234567, יוסי (052) 765 4321';
    const found = findPhones(text);
    expect(found.map((p) => p.text)).toEqual(['050-1234567', '(052) 765 4321']);
    for (const p of found) expect(text.slice(p.start, p.end)).toBe(p.text);
    expect(findPhones('אין כאן טלפון, רק 19:30 ו-17.06.2027')).toEqual([]);
  });
});

describe('scrubPhones (the server’s own net)', () => {
  it('every phone becomes "[tel]", whatever its spelling; nothing is kept to put back', () => {
    expect(scrubPhones('דנה 050-1234567, יוסי +972 52 765 4321 ורון 0539998877')).toBe(
      'דנה [tel], יוסי [tel] ורון [tel]',
    );
    expect(scrubPhones('tel0521234567')).toBe('tel[tel]');
    expect(scrubPhones('052/1234567 או 1-700-123-456')).toBe('[tel] או [tel]');
    expect(scrubPhones('0521234567\n0531234567')).toBe('[tel]\n[tel]');
    // the same phone twice is two marks: there is no book
    expect(scrubPhones('0521234567 0521234567')).toBe('[tel] [tel]');
  });

  it('a phone broken by a mark no one sees is found; the marks are gone from the text', () => {
    expect(scrubPhones('דנה 052\u200b123\u200f4567')).toBe('דנה [tel]');
    expect(scrubPhones('\ufeff\u202a0521234567\u202c')).toBe('[tel]');
    expect(scrubPhones('\u200fשלום\u200e')).toBe('שלום');
    // the joiners stay
    expect(scrubPhones('👨\u200d👩\u200d👧 0521234567')).toBe('👨\u200d👩\u200d👧 [tel]');
  });

  it('what is no phone is left as it is: a placeholder, a date, an hour, a count', () => {
    for (const text of [
      '',
      'תוסיפו את דנה [[tel1]]',
      'האירוע ב-17.06.2027 בשעה 19:30',
      '250 אורחים ו-25 שולחנות של 10',
      'קוד 12345678',
      ' רווחים  נשארים ',
    ])
      expect(scrubPhones(text)).toBe(text);
  });

  it('leaves no phone behind, and stays fast, on long input', () => {
    const phones = ['050-1234567', '+972 52 765 4321', '0539998877', '03-6543210', '972-54-111-2222'];
    const text = Array.from({ length: 5000 }, (_, i) => `אורח ${i % 50} ${phones[i % phones.length]!}`).join(
      '\n',
    );
    const t0 = performance.now();
    const out = scrubPhones(text);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(out).not.toMatch(LONG_DIGITS);
    expect(findPhones(out)).toEqual([]);
    expect(out.match(/\[tel\]/g)).toHaveLength(5000);
  });
});

describe('showPhonesDeep', () => {
  const book = newPhoneBook();
  hidePhones('דנה 050-1234567, יוסי 0527654321', book);

  it('puts the placeholders back in every string of a nested value', () => {
    const value = {
      title: 'לבירורים: [[tel1]]',
      blocks: [{ text: '[[tel2]] או [[tel1]]', n: 3, on: true, none: null }, ['[[tel2]]']],
      plain: 'בלי טלפון',
    };
    expect(showPhonesDeep(value, book)).toEqual({
      title: 'לבירורים: 050-1234567',
      blocks: [{ text: '0527654321 או 050-1234567', n: 3, on: true, none: null }, ['0527654321']],
      plain: 'בלי טלפון',
    });
    expect(showPhonesDeep('[[tel1]]', book)).toBe('050-1234567');
  });

  it('a placeholder the book does not know becomes nothing; other spellings are not placeholders', () => {
    expect(showPhonesDeep({ a: 'דנה [[tel9]] כהן', b: ['[[tel999]]'] }, book)).toEqual({
      a: 'דנה  כהן',
      b: [''],
    });
    expect(showPhonesDeep(['[tel]', '[[tel]]', '[[tel1234]]', '[tel1]'], book)).toEqual([
      '[tel]',
      '[[tel]]',
      '[[tel1234]]',
      '[tel1]',
    ]);
  });

  it('what is not a string is left as it is, and the value given is not changed', () => {
    const value = { list: ['[[tel1]]'], n: 0, f: false, u: undefined, z: null };
    const copy = structuredClone(value);
    expect(showPhonesDeep(value, book)).toEqual({
      list: ['050-1234567'],
      n: 0,
      f: false,
      u: undefined,
      z: null,
    });
    expect(value).toEqual(copy);
    for (const v of [7, true, null, undefined]) expect(showPhonesDeep(v, book)).toBe(v);
    expect(showPhonesDeep([], book)).toEqual([]);
    expect(showPhonesDeep({}, book)).toEqual({});
  });
});

describe('readPastedGuests', () => {
  const read = (text: string) => readPastedGuests(text);
  const row = (name: string, phone = '', partySize: number | null = null, group: string | null = null) => ({
    name,
    phone,
    partySize,
    group,
  });

  it('a list with phones and how many are invited', () => {
    expect(read('דנה כהן 050-1234567 2\nמשפחת לוי, 0521234567, 4\nיוסי +1')).toEqual({
      rows: [row('דנה כהן', '050-1234567', 2), row('משפחת לוי', '0521234567', 4), row('יוסי', '', 2)],
      skipped: 0,
    });
  });

  it('three lines with phones are enough', () => {
    expect(read('דנה 0501234567\nיוסי 0521234567\nרון 0531234567')?.rows).toHaveLength(3);
    expect(read('דנה 0501234567\nיוסי 0521234567')).toBeNull();
  });

  it('names only: four lines or more', () => {
    expect(read('דנה כהן\nיוסי לוי\nרון אברהם\nנועה שפירא')).toEqual({
      rows: [row('דנה כהן'), row('יוסי לוי'), row('רון אברהם'), row('נועה שפירא')],
      skipped: 0,
    });
    expect(read('דנה כהן\nיוסי לוי\nרון אברהם')).toBeNull();
  });

  it('numbers and bullets at the start of a line are not part of the name', () => {
    const list =
      '1. דנה כהן 050-1234567\n2) יוסי לוי 0521234567 3\n(3) רון 0531234567\n- אבי 0541234567\n• נועה 0551234567\n* גיל 0561234567';
    expect(read(list)?.rows).toEqual([
      row('דנה כהן', '050-1234567'),
      row('יוסי לוי', '0521234567', 3),
      row('רון', '0531234567'),
      row('אבי', '0541234567'),
      row('נועה', '0551234567'),
      row('גיל', '0561234567'),
    ]);
  });

  it('a first line that ends with a colon is a heading', () => {
    const names = 'דנה כהן\nיוסי לוי\nרון אברהם\nנועה שפירא';
    expect(read(`להוסיף בבקשה את האורחים האלה:\n${names}`)).toEqual(read(names));
    expect(read(`Guests：\n${names}`)).toEqual(read(names));
    // the heading is not one of the lines that make a list
    expect(read('להוסיף:\nדנה כהן\nיוסי לוי\nרון אברהם')).toBeNull();
    // a first line with a phone is a guest, colon or not
    expect(read('דנה 0501234567:\nיוסי 0521234567\nרון 0531234567')?.rows).toHaveLength(3);
  });

  it('rows pasted from a spreadsheet: name, phone, number, group', () => {
    const sheet = 'דנה כהן\t0501234567\t2\tחברים\nיוסי לוי\t052-1234567\t3\tמשפחה\nרון\t0531234567\t1\tעבודה';
    expect(read(sheet)?.rows).toEqual([
      row('דנה כהן', '0501234567', 2, 'חברים'),
      row('יוסי לוי', '052-1234567', 3, 'משפחה'),
      row('רון', '0531234567', 1, 'עבודה'),
    ]);
  });

  it('what follows the name, when it is words, is the group', () => {
    expect(
      read('דנה כהן, חברים, 2\nיוסי לוי; משפחה; 3\nרון אברהם | עבודה\nנועה שפירא - חברים')?.rows,
    ).toEqual([
      row('דנה כהן', '', 2, 'חברים'),
      row('יוסי לוי', '', 3, 'משפחה'),
      row('רון אברהם', '', null, 'עבודה'),
      row('נועה שפירא', '', null, 'חברים'),
    ]);
  });

  it('how many are invited: a small number standing alone, x3, (4), +1 (the guest and one more)', () => {
    expect(
      read('דנה כהן x3\nיוסי לוי ×2\nרון (4)\nנועה +2\nגיל 50')?.rows.map((r) => [r.name, r.partySize]),
    ).toEqual([
      ['דנה כהן', 3],
      ['יוסי לוי', 2],
      ['רון', 4],
      ['נועה', 3],
      ['גיל', 50],
    ]);
  });

  it('a number that cannot be a party is not one', () => {
    const rows = read('דנה 0501234567 0\nיוסי 0521234567 51\nרון 0531234567 99')!.rows;
    expect(rows.map((r) => r.partySize)).toEqual([null, null, null]);
    expect(rows.map((r) => r.phone)).toEqual(['0501234567', '0521234567', '0531234567']);
  });

  it('lines that are no guest are counted, when nearly all the others are', () => {
    const list =
      'דנה כהן 0501234567\nיוסי לוי 0521234567\n-----\nרון 0531234567\nנועה 0541234567\nאבי 0551234567';
    const res = read(list)!;
    expect(res.rows.map((r) => r.name)).toEqual(['דנה כהן', 'יוסי לוי', 'רון', 'נועה', 'אבי']);
    expect(res.skipped).toBe(1);
  });

  it('too much that is no guest: not a list', () => {
    expect(read('דנה כהן 0501234567\n-----\nיוסי לוי 0521234567\n12345\nרון 0531234567\n***')).toBeNull();
    expect(read('0501234567\n0521234567\n0531234567')).toBeNull();
    expect(read('1\n2\n3\n4\n5')).toBeNull();
  });

  it.each([
    ['a question', 'איך מוסיפים אורחים?'],
    ['one sentence', 'תוסיפו בבקשה את דנה כהן ואת יוסי לוי לרשימה'],
    ['a few sentences', 'היי, רציתי לשאול משהו.\nאיך מוסיפים אורחים?\nומה עם הושבה?\nתודה!'],
    ['a message of three lines', 'שלום\nרציתי לעדכן את השעה\nל-19:30'],
    ['three names', 'דנה כהן\nיוסי לוי\nרון אברהם'],
    [
      'a long sentence on each line',
      'אני רוצה להוסיף את כל המשפחה של דנה\nוגם את כל החברים של יוסי מהעבודה\nואת השכנים מהבניין ליד הבית שלנו\nותעדכנו גם את השעה בהזמנה בבקשה',
    ],
    ['one phone in a sentence', 'תוסיפו את דנה 0501234567'],
    ['nothing', ''],
    ['empty lines', '\n\n\n\n\n'],
  ])('%s is an ordinary message (null)', (_what, text) => {
    expect(read(text)).toBeNull();
  });

  it('a full stop after a title or an initial is a name’s; after a word it ends a sentence', () => {
    expect(read("Dana Cohen\nMr. Smith\nJohn O'Neil\nJane Doe")?.rows.map((r) => r.name)).toEqual([
      'Dana Cohen',
      'Mr. Smith',
      "John O'Neil",
      'Jane Doe',
    ]);
    expect(read('א. כהן\nדנה לוי\nיוסי פרץ\nרון טל')?.rows[0]?.name).toBe('א. כהן');
    expect(read('דנה כהן\nיוסי לוי\nרון אברהם\nנתראה בחתונה.')).toBeNull();
    expect(read("Dana Cohen 050-1234567 2\nMr. Smith 052-1234567\nJohn O'Neil, 0531234567, 4")?.rows).toEqual(
      [
        row('Dana Cohen', '050-1234567', 2),
        row('Mr. Smith', '052-1234567'),
        row("John O'Neil", '0531234567', 4),
      ],
    );
  });

  it('Windows line ends, empty lines and spaces around are nothing', () => {
    expect(read('  דנה כהן 0501234567 \r\n\r\n יוסי לוי 0521234567\r\n\tרון 0531234567\r\n')?.rows).toEqual([
      row('דנה כהן', '0501234567'),
      row('יוסי לוי', '0521234567'),
      row('רון', '0531234567'),
    ]);
  });

  it('an emoji stays in the name (a family’s, made with joiners, stays whole); a phone is still found beside it', () => {
    const rows = read('דנה כהן 🎉 0501234567\nיוסי 😀 0521234567\n👨‍👩‍👧 משפחת לוי 0541234567 4')!.rows;
    expect(rows).toEqual([
      row('דנה כהן 🎉', '0501234567'),
      row('יוסי 😀', '0521234567'),
      row('👨‍👩‍👧 משפחת לוי', '0541234567', 4),
    ]);
    // (the family is three people and two joiners, U+200D)
    expect([...rows[2]!.name].slice(0, 5).map((c) => c.codePointAt(0))).toEqual([
      0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467,
    ]);
  });

  it('a title row of a copied table is not a guest', () => {
    const guests = 'דנה כהן\t0501234567\t2\nיוסי לוי\t0521234567\t3\nרון\t0531234567\t1\nנועה\t0541234567\t2';
    const expected = {
      rows: [
        row('דנה כהן', '0501234567', 2),
        row('יוסי לוי', '0521234567', 3),
        row('רון', '0531234567', 1),
        row('נועה', '0541234567', 2),
      ],
      skipped: 0,
    };
    expect(read(`שם\tטלפון\tכמות\n${guests}`)).toEqual(expected);
    expect(read(`שם\tטלפון\n${guests}`)).toEqual(expected);
    expect(read(`שם מלא\tמספר טלפון\tמוזמנים\n${guests}`)).toEqual(expected);
    expect(read(`Name\tPhone\tGuests\n${guests}`)).toEqual(expected);
    const csv = 'Dana Cohen,0501234567,2\nYossi Levi,0521234567,3\nRon,0531234567,1\nNoa,0541234567,2';
    expect(read(`Name,Phone,Guests\n${csv}`)?.rows.map((r) => r.name)).toEqual([
      'Dana Cohen',
      'Yossi Levi',
      'Ron',
      'Noa',
    ]);
    expect(read(`NAME, PHONE, GROUP\n${csv}`)?.skipped).toBe(0);
    // the title row is not one of the lines that must read as a guest: three guests under it are a list
    expect(
      read('שם\tטלפון\nדנה כהן\t0501234567\nיוסי לוי\t0521234567\nרון\t0531234567')?.rows.map((r) => r.name),
    ).toEqual(['דנה כהן', 'יוסי לוי', 'רון']);
    // a number is found behind a joiner too
    expect(read('דנה 052\u200d1234567\nיוסי 0521234568\nרון 0531234567')?.rows[0]?.phone).toBe('0521234567');
    // …of a list of names too
    expect(read('שם\nדנה כהן\nיוסי לוי\nרון אברהם\nנועה שפירא')).toEqual({
      rows: [row('דנה כהן'), row('יוסי לוי'), row('רון אברהם'), row('נועה שפירא')],
      skipped: 0,
    });
    expect(
      read('שם מלא\tקבוצה\nדנה כהן\tחברים\nיוסי לוי\tמשפחה\nרון אברהם\tעבודה\nנועה שפירא\tחברים')?.rows,
    ).toEqual([
      row('דנה כהן', '', null, 'חברים'),
      row('יוסי לוי', '', null, 'משפחה'),
      row('רון אברהם', '', null, 'עבודה'),
      row('נועה שפירא', '', null, 'חברים'),
    ]);
  });

  it('a guest whose line only looks like a title is a guest: a title has no phone and no number', () => {
    const rows = read('דנה כהן 0501234567\nשם 0521234567\nצד, קבוצה, 3\nרון 0531234567')!.rows;
    expect(rows.map((r) => r.name)).toEqual(['דנה כהן', 'שם', 'צד', 'רון']);
    // and a word that is no column's title beside one is a name
    expect(read('שם טוב\nדנה כהן\nיוסי לוי\nרון אברהם')?.rows[0]).toEqual(row('שם טוב'));
  });

  it.each([
    ['"add" to one person', 'תוסיף את דנה\nיוסי לוי\nרון אברהם\nנועה שפירא'],
    ['"and delete" at the end', 'דנה כהן\nיוסי לוי\nרון אברהם\nותמחק את נועה'],
    ['"change" to several', 'שנו את השעה\nדנה כהן\nיוסי לוי\nרון אברהם\nנועה שפירא'],
    ['"update"', 'דנה כהן\nיוסי לוי\nרון אברהם\nתעדכנו את ההזמנה'],
    ['"seat"', 'להושיב ביחד\nדנה כהן\nיוסי לוי\nרון אברהם'],
    ['"send"', 'דנה כהן\nיוסי לוי\nרון אברהם\nנועה שפירא\nושלחו להם הזמנה'],
    ['a greeting', 'שלום\nדנה כהן\nיוסי לוי\nרון אברהם\nנועה שפירא'],
    ['English talk', 'Dana Cohen\nYossi Levi\nRon Avraham\nplease add them'],
  ])('names only, with a line that opens like talk (%s): an ordinary message', (_what, text) => {
    expect(read(text)).toBeNull();
  });

  it('a name that only begins like such a word is a name', () => {
    // "שלומית" is not "שלום", "מתיתיהו" is not "מתי", "Ian" is not "I"
    expect(read('שלומית כהן\nמתיתיהו לוי\nIan Cohen\nWendy Levi\nהילה רז')?.rows.map((r) => r.name)).toEqual([
      'שלומית כהן',
      'מתיתיהו לוי',
      'Ian Cohen',
      'Wendy Levi',
      'הילה רז',
    ]);
  });

  it('a heading that asks for something other than adding makes it a message for the agent', () => {
    expect(read('למחוק מהרשימה:\nדנה לוי\nיוסי כהן\nרון טל\nמיכל אברהם')).toBeNull();
    expect(read('אלה לא מגיעים:\nדנה לוי\nיוסי כהן\nרון טל\nמיכל אברהם')).toBeNull();
    expect(read('Remove these:\nDana Levi\nYossi Cohen\nRon Tal\nMichal Avraham')).toBeNull();
    expect(read('להוסיף:\nדנה לוי\nיוסי כהן\nרון טל\nמיכל אברהם')?.rows).toHaveLength(4);
  });

  it.each([
    ['an address', 'אולמי הדר\nרחוב הרצל 12\nתל אביב\nקומה 2'],
    ['the invitation’s wording', 'בשמחה רבה\nמתכבדים להזמינכם\nלחגוג עמנו\nאת יום נישואינו'],
    ['things to do', 'Add Dana\nRemove Yossi\nChange the time\nPublish it'],
    ['who sits where', 'דנה לוי שולחן 3\nיוסי כהן שולחן 4\nרון טל שולחן 5\nמיכל אברהם שולחן 5'],
    ['who is coming', 'דנה לוי מגיעה\nיוסי כהן לא מגיע\nרון טל מגיע\nמיכל אברהם מגיעה'],
    ['sentences with phones', 'תתקשרו אל דנה 0501234567\nזה המספר של יוסי 0521234567\nרון 0531234567'],
  ])('%s is not a list of guests', (_what, text) => {
    expect(read(text)).toBeNull();
  });

  it('a name that is also a word of talk is a name; a long list forgives one odd line', () => {
    expect(read('שלום כהן\nמתי לוי\nדנה פרץ\nרון טל')?.rows.map((r) => r.name)).toEqual([
      'שלום כהן',
      'מתי לוי',
      'דנה פרץ',
      'רון טל',
    ]);
    const many = Array.from({ length: 30 }, (_, i) => `אורח${'אבגדהוזחטיכלמנסעפצקרשת'[i % 22]} משפחה`);
    expect(read([...many, 'זה הכול בינתיים'].join('\n'))?.rows).toHaveLength(31);
    // a line of thanks is neither a guest nor a reason to doubt the list
    const thanked = read('דנה כהן\nיוסי לוי\nרון אברהם\nנועה שפירא\nתודה רבה!');
    expect(thanked?.rows).toHaveLength(4);
    expect(thanked?.skipped).toBe(1);
  });

  it('a copied table: its title row, a column for each name, row numbers, an e-mail, a label', () => {
    expect(
      read('שם האורח\tטלפון נייד\nדנה כהן\t0501234567\nיוסי לוי\t0521234567\nרון טל\t0531234567')?.rows.map(
        (r) => r.name,
      ),
    ).toEqual(['דנה כהן', 'יוסי לוי', 'רון טל']);
    expect(
      read('שם פרטי\tשם משפחה\tטלפון\nדנה\tכהן\t0501234567\nיוסי\tלוי\t0521234567\nרון\tטל\t0531234567')
        ?.rows,
    ).toEqual([row('דנה כהן', '0501234567'), row('יוסי לוי', '0521234567'), row('רון טל', '0531234567')]);
    expect(read('1\tדנה כהן\t0501234567\n2\tיוסי לוי\t0521234567\n3\tרון טל\t0531234567')?.rows).toEqual([
      row('דנה כהן', '0501234567'),
      row('יוסי לוי', '0521234567'),
      row('רון טל', '0531234567'),
    ]);
    const mailed = read('דנה כהן, dana@example.com, 0501234567\nיוסי לוי, 0521234567\nרון טל, 0531234567');
    expect(mailed?.rows[0]).toEqual(row('דנה כהן', '0501234567'));
    expect(
      read('דנה לוי - 052-1234567\nיוסי כהן נייד: 0521234568\nרון טל (053-1234567)\nמיכל 2 אנשים 0541234567')
        ?.rows,
    ).toEqual([
      row('דנה לוי', '052-1234567'),
      row('יוסי כהן', '0521234568'),
      row('רון טל', '053-1234567'),
      row('מיכל', '0541234567', 2),
    ]);
  });

  it('phones as they are also written', () => {
    const hidden = (text: string) =>
      !/\d{7}/.test(hidePhones(text, newPhoneBook()).replace(/\D+/g, (m) => (m.length ? ' ' : '')));
    for (const text of [
      '+9720521234567',
      '9720501234567',
      '(052)-123-4567',
      '00972-52-123-4567',
      '052  123  4567',
      '052\u2009123\u20094567',
      '٠٥٢١٢٣٤٥٦٧',
      '０５２１２３４５６７',
      '052\u00ad1234567',
      '1-599-123-456',
    ])
      expect([text, hidePhones(text, newPhoneBook()).includes('[[tel1]]')]).toEqual([text, true]);
    expect(hidden('תתקשרו 052-1234567')).toBe(true);
  });

  it('names only, with an hour among the lines: a schedule, not a list of guests', () => {
    expect(read('קבלת פנים 19:00\nחופה 20:00\nארוחה 21:00\nריקודים 22:30')).toBeNull();
    expect(read('דנה כהן\nיוסי לוי\nרון אברהם\nנועה שפירא 19:00')).toBeNull();
    expect(read('קבלת פנים\nחופה ב-20:00\nארוחה\nריקודים')).toBeNull();
  });

  it('with phones, one line that opens like talk is a name; two (or a fifth of the lines) make it a message', () => {
    const guests = (n: number) =>
      Array.from({ length: n }, (_, i) => `אורח${'אבגדהוזחטיכלמנסעפצקרשת'[i]} 05${10_000_000 + i}`);
    // one such line among five
    const one = read(['תוסיף את דנה 0501234567', ...guests(4)].join('\n'));
    expect(one?.rows).toHaveLength(5);
    expect(one?.rows[0]).toEqual(row('תוסיף את דנה', '0501234567'));
    // two among five
    expect(read(['תוסיף את דנה 0501234567', 'ותמחק את יוסי 0521234567', ...guests(3)].join('\n'))).toBeNull();
    expect(read('היי 0501234567\nמה 0521234567\nרון 0531234567')).toBeNull();
    // in a long list two are still few (less than a fifth), three of fifteen are a fifth
    expect(read(['תוסיף 0500000000', 'תמחק 0500000001', ...guests(10)].join('\n'))?.rows).toHaveLength(12);
    expect(read(['תוסיף 0500000000', 'תמחק 0500000001', ...guests(13)].join('\n'))?.rows).toHaveLength(15);
    expect(
      read(['תוסיף 0500000000', 'תמחק 0500000001', 'היי 0500000002', ...guests(12)].join('\n')),
    ).toBeNull();
    expect(
      read(['תוסיף 0500000000', 'תמחק 0500000001', 'היי 0500000002', ...guests(13)].join('\n'))?.rows,
    ).toHaveLength(16);
    // a line that runs long (more than seven words) counts like one that opens like talk
    const long = 'דנה כהן שהיא החברה הכי טובה שלי מהצבא';
    expect(read([`${long} 0500000000`, ...guests(4)].join('\n'))?.rows).toHaveLength(5);
    expect(read([`${long} 0500000000`, `${long} 0500000001`, ...guests(3)].join('\n'))).toBeNull();
    // an hour does not make a list with phones a schedule
    expect(read(['דנה 0500000000 19:30', ...guests(3)].join('\n'))?.rows).toHaveLength(4);
  });

  it('a name and a group have their length', () => {
    const long = `${'א'.repeat(300)}, ${'ב'.repeat(300)}, 0501234567`;
    const rows = read(`${long}\nדנה 0521234567\nרון 0531234567`)!.rows;
    expect(rows[0]!.name).toHaveLength(AGENT.nameMax);
    expect(rows[0]!.group).toHaveLength(AGENT.groupMax);
  });

  it('a row is only the four fields a card takes', () => {
    for (const r of read('דנה 0501234567\nיוסי 0521234567\nרון 0531234567')!.rows)
      expect(Object.keys(r).sort()).toEqual(['group', 'name', 'partySize', 'phone']);
  });

  it('ten thousand lines: read whole, and fast', () => {
    const letters = 'אבגדהוזחטיכלמנסעפצקרשת';
    const name = (i: number) =>
      `${letters[i % 22]}${letters[(i >> 3) % 22]}${letters[(i >> 6) % 22]} ${letters[(i >> 9) % 22]}כהן`;
    const big = Array.from(
      { length: 10_000 },
      (_, i) => `${name(i)}, 05${10_000_000 + i}, ${(i % 5) + 1}`,
    ).join('\n');
    const t0 = performance.now();
    const res = read(big)!;
    const took = performance.now() - t0;
    expect(res.rows).toHaveLength(10_000);
    expect(res.skipped).toBe(0);
    expect(res.rows[7]).toEqual(row(name(7), '0510000007', 3));
    expect(res.rows[9999]).toEqual(row(name(9999), '0510009999', 5));
    expect(took).toBeLessThan(1500);
  });

  it('never throws, and stays fast, on long and strange input', () => {
    const cases = [
      '1 '.repeat(200_000),
      `${'- '.repeat(50_000)}\n`.repeat(4),
      'a,'.repeat(100_000),
      Array.from({ length: 5 }, () => `${' '.repeat(100_000)}x`).join('\n'),
      Array.from({ length: 20_000 }, () => '(').join('\n'),
      `${'א'.repeat(100_000)}\n`.repeat(5),
      '\u0000\u0001\u0002\n\uFFFF\n\uD83D\n\uDE00\n\u200f\u200f',
      ':\n:\n:\n:',
      '+\n+\n+\n+\n+',
      'x9\n×9\n+9\n(9)\n9',
    ];
    const t0 = performance.now();
    for (const text of cases) expect(() => read(text)).not.toThrow();
    expect(performance.now() - t0).toBeLessThan(3000);
  });

  // a tab never joins a count to a phone: the columns may come in either order
  it('rows of name, number, phone are read like rows of name, phone, number', () => {
    const rows = read('דנה כהן\t2\t0501234567\nיוסי לוי\t3\t0521234567\nרון\t1\t0531234567')!.rows;
    expect(rows).toEqual([
      row('דנה כהן', '0501234567', 2),
      row('יוסי לוי', '0521234567', 3),
      row('רון', '0531234567', 1),
    ]);
  });

  // two phones on a line are two phones: the first is the guest's, and neither stays in the name
  it('a line with two phones keeps the first, and no digits in the name', () => {
    const rows = read('דנה כהן 0501234567 0521234567\nיוסי 0531234567\nרון 0541234567')!.rows;
    expect(rows[0]!.name).toBe('דנה כהן');
    expect(rows[0]!.phone).toBe('0501234567');
  });

  // a line that opens like talk ("היי", "מה", "רציתי", "איך") makes a list of names an ordinary message
  it('a short message typed over four lines is not a list of guests', () => {
    expect(read('היי\nמה קורה\nרציתי לשאול\nאיך מוסיפים אורחים')).toBeNull();
  });

  // the marks WhatsApp and phones put around a copied name or number (U+200E/F, U+202A–E, U+2066–9, a
  // zero-width space, a byte-order mark) are taken out of the line before it is read
  it('the invisible direction marks of a copied line are not part of the name', () => {
    const rows = read(
      '\u200fדנה כהן 0501234567\n\u202a+972 53-123-4567\u202c רון\n\u200eיוסי לוי\u200e 0521234567',
    )!.rows;
    expect(rows.map((r) => r.name)).toEqual(['דנה כהן', 'רון', 'יוסי לוי']);
    expect(rows.map((r) => r.phone)).toEqual(['0501234567', '+972 53-123-4567', '0521234567']);
    expect(
      read('\u200fדנה כהן\u200f\n\u2066יוסי לוי\u2069\n\ufeffרון אברהם\nנועה\u200b שפירא')?.rows,
    ).toEqual([row('דנה כהן'), row('יוסי לוי'), row('רון אברהם'), row('נועה שפירא')]);
  });
});

describe('readPastedGuests: numbered lists, phones with a typo, quoted cells', () => {
  const read = (text: string) => readPastedGuests(text);
  const sizes = (text: string) => read(text)?.rows.map((r) => r.partySize);

  // a numbered list ("1 - דנה", "1 דנה") was read as party sizes 1, 2, 3…
  it('a row number before the name, after a dash or a space, is no party size', () => {
    const dashed =
      '1 - דנה לוי 050-4440001\n2 - רון לוי 050-4440002\n3 - גיל לוי 050-4440003\n4 - טל לוי 050-4440004\n5 - עדי לוי 050-4440005';
    expect(read(dashed)?.rows).toEqual([
      { name: 'דנה לוי', phone: '050-4440001', partySize: null, group: null },
      { name: 'רון לוי', phone: '050-4440002', partySize: null, group: null },
      { name: 'גיל לוי', phone: '050-4440003', partySize: null, group: null },
      { name: 'טל לוי', phone: '050-4440004', partySize: null, group: null },
      { name: 'עדי לוי', phone: '050-4440005', partySize: null, group: null },
    ]);
    const spaced =
      '1 דנה לוי 050-4440001\n2 רון לוי 050-4440002\n3 גיל לוי 050-4440003\n4 טל לוי 050-4440004';
    expect(read(spaced)?.rows.map((r) => [r.name, r.partySize])).toEqual([
      ['דנה לוי', null],
      ['רון לוי', null],
      ['גיל לוי', null],
      ['טל לוי', null],
    ]);
    expect(sizes('1-דנה 0501234567\n2–רון 0521234567\n3—גיל 0531234567')).toEqual([null, null, null]);
    // names only, and a list that starts further down (rows 31…)
    expect(read('1 - דנה כהן\n2 - רון לוי\n3 - גיל טל\n4 - נועה שפירא')?.rows.map((r) => r.name)).toEqual([
      'דנה כהן',
      'רון לוי',
      'גיל טל',
      'נועה שפירא',
    ]);
    expect(sizes('31 דנה 0501234567\n32 רון 0521234567\n33 גיל 0531234567')).toEqual([null, null, null]);
  });

  it('a row taken out of the numbers on the way still leaves them row numbers', () => {
    expect(sizes('1 - דנה 0501234567\n2 - רון 0521234567\n4 - גיל 0531234567\n5 - טל 0541234567')).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  it('a party size after the row number stays; numbers that do not go up are party sizes', () => {
    expect(sizes('1 דנה 2 0501234567\n2 רון 3 0521234567\n3 גיל 0531234567')).toEqual([2, 3, null]);
    expect(sizes('2 דנה 0501234567\n2 רון 0521234567\n4 גיל 0531234567')).toEqual([2, 2, 4]);
    // a phone at the start of the line is no row number
    expect(read('050-1234567 דנה\n051-1234567 רון\n052-1234567 גיל')?.rows.map((r) => r.phone)).toEqual([
      '050-1234567',
      '051-1234567',
      '052-1234567',
    ]);
    expect(read('1 - 050-1234567 דנה\n2 - 052-1234567 רון\n3 - 053-1234567 גיל')?.rows).toEqual([
      { name: 'דנה', phone: '050-1234567', partySize: null, group: null },
      { name: 'רון', phone: '052-1234567', partySize: null, group: null },
      { name: 'גיל', phone: '053-1234567', partySize: null, group: null },
    ]);
  });

  // a number with a digit too few or too many stayed inside the name, with no mark
  it('a phone with a digit too few or too many is the row’s phone (the card marks it), not a part of the name', () => {
    const rows = read(
      'רינה שמש 050-123456\nאבי שמש 052-76543210\nשרון שמש 05276543210\nליאת שמש 050-1234567',
    )!.rows;
    expect(rows.map((r) => [r.name, r.phone])).toEqual([
      ['רינה שמש', '050-123456'],
      ['אבי שמש', '052-76543210'],
      ['שרון שמש', '05276543210'],
      ['ליאת שמש', '050-1234567'],
    ]);
    expect(rows.every((r) => !/\d/.test(r.name))).toBe(true);
  });

  it('a phone with a typo: a count beside it stays the count; a date or an hour is no phone', () => {
    expect(read('דנה 050-12345 2\nרון 0521234567\nגיל 0531234567')?.rows[0]).toEqual({
      name: 'דנה',
      phone: '050-12345',
      partySize: 2,
      group: null,
    });
    expect(read('רינה 2 050-123456\nרון 0521234567\nגיל 0531234567')?.rows[0]).toEqual({
      name: 'רינה',
      phone: '050-123456',
      partySize: 2,
      group: null,
    });
    expect(read('דנה +972 50 123 45\nרון 0521234567\nגיל 0531234567')?.rows[0]?.phone).toBe('+972 50 123 45');
    // a valid phone first: the one with the typo after it is dropped from the name too
    expect(read('דנה כהן 0501234567 052-123456\nרון 0521234567\nגיל 0531234567')?.rows[0]).toEqual({
      name: 'דנה כהן',
      phone: '0501234567',
      partySize: null,
      group: null,
    });
    expect(findNearPhones('05.06.2027, 08:30, 12345678, 1234567, 0.5')).toEqual([]);
    expect(findNearPhones('call 050-123456 or 03-12345').map((p) => p.text)).toEqual([
      '050-123456',
      '03-12345',
    ]);
  });

  // a CSV cell in quotes ("Cohen, Avi") was split into a name and a group
  it('a cell in quotes is one cell, its commas and all', () => {
    expect(
      read('"Cohen, Avi",0503330004,2\n"לוי, שרה",0503330005,1\n"Ben David",0503330006,3')?.rows,
    ).toEqual([
      { name: 'Cohen, Avi', phone: '0503330004', partySize: 2, group: null },
      { name: 'לוי, שרה', phone: '0503330005', partySize: 1, group: null },
      { name: 'Ben David', phone: '0503330006', partySize: 3, group: null },
    ]);
    expect(
      read('"Cohen, Avi"\t"050-3330004"\t2\n"Levi; Sara"\t0503330005\tחברים\nBen David\t0503330006\t3')?.rows,
    ).toEqual([
      { name: 'Cohen, Avi', phone: '050-3330004', partySize: 2, group: null },
      { name: 'Levi; Sara', phone: '0503330005', partySize: null, group: 'חברים' },
      { name: 'Ben David', phone: '0503330006', partySize: 3, group: null },
    ]);
    // a quote inside a word is no cell's quote: ד"ר stays one name with the rest
    expect(read('ד"ר כהן, 0501234567, חברים\nרון 0521234567\nגיל 0531234567')?.rows[0]?.group).toBe('חברים');
  });

  it('"party of 4" is four people, not a group', () => {
    expect(
      read('Dana Levi 050-7770004 (2)\nRon Levi 050-7770005 - 3 people\nGil Levi, 050-7770006, party of 4')
        ?.rows,
    ).toEqual([
      { name: 'Dana Levi', phone: '050-7770004', partySize: 2, group: null },
      { name: 'Ron Levi', phone: '050-7770005', partySize: 3, group: null },
      { name: 'Gil Levi', phone: '050-7770006', partySize: 4, group: null },
    ]);
    expect(
      sizes('Gil, 050-7770006, family of 5\nDana, 0501234567, a party of 3\nRon, 0521234567, group of 2'),
    ).toEqual([5, 3, 2]);
  });
});

// a list that numbers its rows in more than one way ("1." and then "2 name", "3)" and then "4 - name"):
// the bare numbers were read as party sizes 2, 3, 4 (r42-n0)
describe('readPastedGuests: row numbers written in mixed styles', () => {
  const read = (text: string) => readPastedGuests(text);

  it('"1." and then "2 name": every leading number is the row’s', () => {
    expect(
      read('1. עמית רז 050-2230001\n2 נגה רז 050-2230002\n3 יובל רז 050-2230003\n4 אביב רז 050-2230004')
        ?.rows,
    ).toEqual([
      { name: 'עמית רז', phone: '050-2230001', partySize: null, group: null },
      { name: 'נגה רז', phone: '050-2230002', partySize: null, group: null },
      { name: 'יובל רז', phone: '050-2230003', partySize: null, group: null },
      { name: 'אביב רז', phone: '050-2230004', partySize: null, group: null },
    ]);
  });

  it('"1.", "2.", "3)" and "4 - name"; "(1)" and then "2 name"; a party size after the name stays', () => {
    const sizes = (text: string) => read(text)?.rows.map((r) => [r.name, r.partySize]);
    expect(
      sizes(
        '1. אילנה דהן 050-2220001\n2. בני דהן 050-2220002\n3) גבי דהן 050-2220003\n4 - דורית דהן 050-2220004',
      ),
    ).toEqual([
      ['אילנה דהן', null],
      ['בני דהן', null],
      ['גבי דהן', null],
      ['דורית דהן', null],
    ]);
    expect(sizes('(1) דנה 0501234567\n2 רון 0521234567\n3 גיל 0531234567')).toEqual([
      ['דנה', null],
      ['רון', null],
      ['גיל', null],
    ]);
    expect(sizes('1. דנה 3 0501234567\n2 רון 0521234567\n3 גיל 2 0531234567')).toEqual([
      ['דנה', 3],
      ['רון', null],
      ['גיל', 2],
    ]);
    // numbers that don't go up stay party sizes, as before
    expect(sizes('1. דנה 0501234567\n3 רון 0521234567\n2 גיל 0531234567')).toEqual([
      ['דנה', null],
      ['רון', 3],
      ['גיל', 2],
    ]);
  });
});
