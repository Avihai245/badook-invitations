import { describe, expect, it } from 'vitest';
import {
  csvCell,
  decodeCsv,
  guestNameKey,
  isLegacyExcel,
  issuesByRow,
  MAX_IMPORT_ROWS,
  normalizeGuestPhone,
  parseCsv,
  phoneFills,
  readGuestRows,
  whatsappCapable,
} from '@/features/invitations/lib/guest-import';

describe('guest list import', () => {
  it('reads Hebrew titles in any order, first + last names, Excel numbers and groups', () => {
    const r = readGuestRows([
      ['טלפון נייד', 'שם פרטי', 'שם משפחה', 'דוא"ל', 'כמות', 'צד'],
      [501234567, 'דנה', 'לוי', 'Dana@Example.com', 2, 'כלה'],
      ['052-765-4321', 'משה', '', '', '', 'חתן'],
    ]);
    expect(r.header).toBe(true);
    expect(r.guests).toEqual([
      {
        name: 'דנה לוי',
        phone: '+972501234567',
        email: 'dana@example.com',
        partySize: 2,
        group: 'כלה',
        language: null,
      },
      { name: 'משה', phone: '+972527654321', email: null, partySize: null, group: 'חתן', language: null },
    ]);
    expect(r.issues).toEqual([]);
  });

  it('reads English titles, including numbered export columns', () => {
    const r = readGuestRows([
      ['Name', 'Phone 1 - Value', 'E-mail 1 - Value'],
      ['Noa Cohen', '+972 54-111-2222', 'noa@example.com'],
    ]);
    expect(r.guests[0]).toMatchObject({
      name: 'Noa Cohen',
      phone: '+972541112222',
      email: 'noa@example.com',
    });
  });

  it('without a title row, finds the columns by what they hold', () => {
    const r = readGuestRows([
      ['0501111111', 'רינה כהן', 'rina@example.com'],
      ['0502222222', 'אבי', ''],
    ]);
    expect(r.header).toBe(false);
    expect(r.mapping).toMatchObject({ phone: 0, name: 1, email: 2 });
    expect(r.guests.map((g) => [g.name, g.phone])).toEqual([
      ['רינה כהן', '+972501111111'],
      ['אבי', '+972502222222'],
    ]);
  });

  it('reports rows it cannot use, by their row number, and skips repeated phones', () => {
    const r = readGuestRows([
      ['שם', 'טלפון', 'מייל', 'כמות'],
      ['', '0501234567', '', ''],
      ['רק שם', '', '', ''],
      ['טלפון שגוי', '12', '', ''],
      ['כפול', '050-123-4567', '', ''],
      ['שוב כפול', '0501234567', 'not-an-email', '300'],
    ]);
    expect(r.guests.map((g) => g.name)).toEqual(['רק שם', 'כפול']);
    expect(r.issues).toEqual([
      { row: 2, code: 'no_name', value: '0501234567' },
      { row: 4, code: 'bad_phone', value: '12' },
      { row: 6, code: 'duplicate_phone', value: '0501234567' },
    ]);
    const lax = readGuestRows([
      ['שם', 'מייל', 'כמות'],
      ['דנה', 'not-an-email', '300'],
    ]);
    expect(lax.guests).toEqual([
      { name: 'דנה', phone: null, email: null, partySize: null, group: null, language: null },
    ]);
    expect(lax.issues.map((i) => i.code)).toEqual(['bad_email', 'bad_party_size']);
  });

  it('reads a language column: codes and names in any of the seven languages', () => {
    const r = readGuestRows([
      ['שם', 'טלפון', 'שפה'],
      ['אולגה', '0501110001', 'Русский'],
      ['סמיר', '0501110002', 'العربية'],
      ['Emma', '0501110003', 'English'],
      ['ז׳אן', '0501110004', 'FR'],
      ['לוסיה', '0501110005', 'es-ES'],
      ['אבבה', '0501110006', 'אמהרית'],
      ['דנה', '0501110007', ''],
      ['הנס', '0501110008', 'Deutsch'],
      ['Rina', '0501110009', ' עברית '],
    ]);
    expect(r.mapping.language).toBe(2);
    expect(r.guests.map((g) => [g.name, g.language])).toEqual([
      ['אולגה', 'ru'],
      ['סמיר', 'ar'],
      ['Emma', 'en'],
      ['ז׳אן', 'fr'],
      ['לוסיה', 'es'],
      ['אבבה', 'am'],
      ['דנה', null],
      // a language that isn't one of ours: the guest is imported without it
      ['הנס', null],
      ['Rina', 'he'],
    ]);
    expect(r.issues).toEqual([{ row: 9, code: 'bad_language', value: 'Deutsch' }]);
    // the title in other languages, too
    for (const title of ['Language', 'Язык', 'اللغة', 'Langue', 'Idioma', 'ቋንቋ'])
      expect(
        readGuestRows([
          ['Name', title],
          ['Dana', 'ru'],
        ]).guests[0]?.language,
      ).toBe('ru');
  });

  it('normalizes the ways spreadsheets keep Israeli phones', () => {
    for (const v of [
      '0501234567',
      '050-1234567',
      '050 123 4567',
      501234567,
      '972501234567',
      '+972501234567',
      '00972501234567',
    ])
      expect(normalizeGuestPhone(v)).toBe('+972501234567');
    expect(normalizeGuestPhone('+44 20 7946 0958')).toBe('+442079460958');
    expect(normalizeGuestPhone('12345')).toBeNull();
    expect(normalizeGuestPhone('')).toBeNull();
  });

  it('parses CSV with quotes, CRLF, a BOM and ; or tab separators', () => {
    expect(parseCsv('﻿שם,טלפון\r\n"לוי, דנה",050-1234567\r\n"a ""b""",1\n')).toEqual([
      ['שם', 'טלפון'],
      ['לוי, דנה', '050-1234567'],
      ['a "b"', '1'],
    ]);
    expect(parseCsv('name;phone\nDana;0501234567')).toEqual([
      ['name', 'phone'],
      ['Dana', '0501234567'],
    ]);
    expect(parseCsv('name\tphone\nDana\t0501234567')[1]).toEqual(['Dana', '0501234567']);
  });

  it('reads numbered and compound titles in Hebrew too, never a "Type" column, a mobile column first', () => {
    const he = readGuestRows([
      ['שם', 'טלפון 1', 'טלפון 2', 'מייל 1'],
      ['דנה', '050-1234567', '03-1234567', 'dana@example.com'],
    ]);
    expect(he.mapping).toEqual({ name: 0, phone: 1, email: 3 });
    expect(he.guests[0]).toMatchObject({ phone: '+972501234567', email: 'dana@example.com' });
    // a contacts export: "… - Type" says what kind of number it is
    const google = readGuestRows([
      ['Name', 'E-mail 1 - Type', 'E-mail 1 - Value', 'Phone 1 - Type', 'Phone 1 - Value'],
      ['Noa Cohen', '* Home', 'noa@example.com', 'Mobile', '054-111-2222'],
    ]);
    expect(google.mapping).toEqual({ name: 0, email: 2, phone: 4 });
    expect(google.issues).toEqual([]);
    const both = readGuestRows([
      ['שם', 'טלפון', 'נייד'],
      ['דנה', '03-1234567', '050-1234567'],
    ]);
    expect(both.guests[0]!.phone).toBe('+972501234567');
  });

  it('only a clear title is a party size: a bare "מספר" is the row number', () => {
    const numbered = readGuestRows([
      ['מספר', 'שם', 'טלפון'],
      ['1', 'דנה', '0501234567'],
      ['2', 'יוסי', '0527654321'],
    ]);
    expect(numbered.mapping.partySize).toBeUndefined();
    expect(numbered.guests.map((g) => [g.name, g.partySize])).toEqual([
      ['דנה', null],
      ['יוסי', null],
    ]);
    // without a name title, the text column holds the names (not the numbers)
    expect(
      readGuestRows([
        ['מספר', 'טלפון', ''],
        ['1', '0501234567', 'דנה'],
      ]).mapping,
    ).toMatchObject({
      phone: 1,
      name: 2,
    });
    // "מוזמנים" / "guests": a head count when it holds small numbers, the names when it holds text
    const counts = readGuestRows([
      ['שם', 'מוזמנים'],
      ['דנה', '2'],
    ]);
    expect(counts.mapping).toEqual({ name: 0, partySize: 1 });
    expect(counts.guests[0]!.partySize).toBe(2);
    const names = readGuestRows([
      ['guests', 'phone'],
      ['Dana Levi', '0501234567'],
    ]);
    expect(names.mapping).toEqual({ name: 0, phone: 1 });
    expect(
      readGuestRows([
        ['שם', 'מספר מוזמנים'],
        ['דנה', 3],
      ]).guests[0]!.partySize,
    ).toBe(3);
  });

  it('says how many rows past the limit it did not read', () => {
    const sheet = [['שם'], ...Array.from({ length: MAX_IMPORT_ROWS + 3 }, (_, i) => [`אורח ${i}`])];
    const r = readGuestRows(sheet);
    expect(r.rows).toBe(MAX_IMPORT_ROWS);
    expect(r.guests).toHaveLength(MAX_IMPORT_ROWS);
    expect(r.truncated).toBe(3);
    expect(readGuestRows([['שם'], ['דנה']]).truncated).toBe(0);
  });

  it("decodes CSV as UTF-8, or as Windows-1255 (Excel's plain CSV on Hebrew Windows)", () => {
    const utf8 = new TextEncoder().encode('\uFEFFשם,טלפון\nדנה,0501234567');
    expect(parseCsv(decodeCsv(utf8))).toEqual([
      ['שם', 'טלפון'],
      ['דנה', '0501234567'],
    ]);
    // "שם,טלפון" in Windows-1255
    const cp1255 = new Uint8Array([0xf9, 0xed, 0x2c, 0xe8, 0xec, 0xf4, 0xe5, 0xef]);
    expect(decodeCsv(cp1255)).toBe('שם,טלפון');
    const utf16 = new Uint8Array([0xff, 0xfe, 0xe9, 0x05, 0xdd, 0x05]);
    expect(decodeCsv(utf16)).toBe('שם');
  });

  it('knows an old .xls file by its first bytes', () => {
    expect(isLegacyExcel(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]))).toBe(true);
    expect(isLegacyExcel(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe(false);
    expect(isLegacyExcel(new Uint8Array([]))).toBe(false);
  });

  it('WhatsApp reaches Israeli mobiles only; other countries as they are', () => {
    expect(whatsappCapable('+972501234567')).toBe(true);
    expect(whatsappCapable('+97231234567')).toBe(false);
    expect(whatsappCapable('+972771234567')).toBe(false);
    expect(whatsappCapable('+442079460958')).toBe(true);
    expect(whatsappCapable(null)).toBe(false);
  });

  it('writes CSV cells that Excel opens safely', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('a, b')).toBe('"a, b"');
    expect(csvCell(null)).toBe('');
    expect(csvCell('050-123-4567')).toBe('050-123-4567');
  });
});

// a row with several problems is one row: "5 rows won't be imported", not 7
describe('issuesByRow', () => {
  it('gathers each row’s problems, in the file’s order', () => {
    const r = readGuestRows([
      ['שם', 'מייל', 'כמות', 'שפה'],
      ['דנה', 'not-an-email', '300', 'קלינגונית'],
      ['', '', '', ''],
      ['רון', 'ron@example.com', '2', 'he'],
      ['', 'x@example.com', '', ''],
      ['גיל', 'bad', '', ''],
    ]);
    expect(r.issues).toHaveLength(5);
    expect(issuesByRow(r.issues).map(({ row, issues }) => [row, issues.map((i) => i.code)])).toEqual([
      [2, ['bad_email', 'bad_party_size', 'bad_language']],
      [5, ['no_name']],
      [6, ['bad_email']],
    ]);
    expect(issuesByRow([])).toEqual([]);
  });
});

// names added first, the same names with phones later: an update, not each guest twice
describe('phoneFills', () => {
  const guest = (id: string, name: string, phone: string | null = null, email: string | null = null) => ({
    id,
    name,
    phone,
    email,
  });
  const row = (name: string, phone: string | null, email: string | null = null) => ({ name, phone, email });
  const ids = (fills: Map<number, { id: string }>) =>
    Object.fromEntries([...fills].map(([i, g]) => [i, g.id]));

  it('a row with a phone fills in the guest of that name who has none', () => {
    const list = [
      guest('a', 'אסף כהן'),
      guest('b', 'בתיה לוי'),
      guest('c', 'גדעון שמעוני'),
      guest('d', 'דפנה רוזן'),
    ];
    const rows = [
      row('אסף כהן', '+972501212001'),
      row('בתיה לוי', '+972501212002'),
      row('גדעון שמעוני', '+972501212003'),
      row('דפנה רוזן', '+972501212004'),
    ];
    expect(ids(phoneFills(rows, list))).toEqual({ 0: 'a', 1: 'b', 2: 'c', 3: 'd' });
    expect(ids(phoneFills([row('Yossi Peretz', '+972509990004')], [guest('y', 'Yossi Peretz')]))).toEqual({
      0: 'y',
    });
  });

  it('names are compared as the import compares them: case and spaces aside', () => {
    expect(guestNameKey('  Yossi   PERETZ ')).toBe('yossi peretz');
    expect(ids(phoneFills([row('yossi  peretz', '+972509990004')], [guest('y', 'Yossi Peretz ')]))).toEqual({
      0: 'y',
    });
    expect(phoneFills([row('Yossi Perez', '+972509990004')], [guest('y', 'Yossi Peretz')]).size).toBe(0);
  });

  it('a phone already on the list stays with its guest; a guest who has a phone is not filled', () => {
    const list = [guest('a', 'דנה', '+972501111111'), guest('b', 'דנה')];
    // the phone is the first Dana's: the import updates her by it
    expect(phoneFills([row('דנה', '+972501111111')], list).size).toBe(0);
    // another phone: the Dana without one gets it
    expect(ids(phoneFills([row('דנה', '+972502222222')], list))).toEqual({ 0: 'b' });
    // a Dana who has a phone, and no Dana without one: a new guest
    expect(phoneFills([row('דנה', '+972502222222')], [guest('a', 'דנה', '+972501111111')]).size).toBe(0);
  });

  it('each guest is filled once, in the list’s order; rows without a phone, or with one already used, fill no one', () => {
    const list = [guest('a', 'דנה'), guest('b', 'דנה')];
    const rows = [
      row('דנה', '+972501111111'),
      row('דנה', null),
      row('דנה', '+972501111111'),
      row('דנה', '+972502222222'),
      row('דנה', '+972503333333'),
    ];
    expect(ids(phoneFills(rows, list))).toEqual({ 0: 'a', 3: 'b' });
  });

  it('an e-mail on both that differs is another person; the same e-mail goes first', () => {
    const list = [guest('a', 'דנה', null, 'a@example.com'), guest('b', 'דנה', null, 'b@example.com')];
    expect(ids(phoneFills([row('דנה', '+972501111111', 'b@example.com')], list))).toEqual({ 0: 'b' });
    expect(phoneFills([row('דנה', '+972501111111', 'c@example.com')], list).size).toBe(0);
    expect(ids(phoneFills([row('דנה', '+972501111111')], list))).toEqual({ 0: 'a' });
  });
});
