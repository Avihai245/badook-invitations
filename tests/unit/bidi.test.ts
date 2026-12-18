import { describe, expect, it } from 'vitest';
import { visualLine } from '@/features/invitations/lib/bidi';

describe('visualLine (UAX #9, one line)', () => {
  it('reverses Hebrew', () => {
    expect(visualLine('נועה & איתי', 'rtl')).toBe('יתיא & העונ');
  });
  it('keeps numbers left to right inside Hebrew', () => {
    expect(visualLine('יום חמישי, 17 ביוני 2027', 'rtl')).toBe('2027 ינויב 17 ,ישימח םוי');
    expect(visualLine('אנחנו מתחתנים · 17.06.2027', 'rtl')).toBe('17.06.2027 · םינתחתמ ונחנא');
  });
  it('keeps Latin words whole inside Hebrew', () => {
    expect(visualLine('נועה & Tom Lee', 'rtl')).toBe('Tom Lee & העונ');
  });
  it('mirrors brackets in right-to-left runs', () => {
    expect(visualLine('שלום (עולם)', 'rtl')).toBe('(םלוע) םולש');
  });
  it('keeps gershayim and emoji intact', () => {
    expect(visualLine('י״ב בסיון תשפ״ז', 'rtl')).toBe('ז״פשת ןויסב ב״י');
    expect(visualLine('נועה 💍', 'rtl')).toBe('💍 העונ');
  });
  it('leaves left-to-right text as it is (Hebrew inside it reversed)', () => {
    expect(visualLine('Thursday 17 June 2027', 'ltr')).toBe('Thursday 17 June 2027');
    expect(visualLine('Noa & נועה', 'ltr')).toBe('Noa & העונ');
  });
});

describe('visualLine: the direction marks have no glyph (m13-d2)', () => {
  it('drops the RLM that Intl puts in an Arabic date: no bar after each slash in the link image', () => {
    const intl = new Intl.DateTimeFormat('ar-IL-u-nu-latn', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(2027, 5, 17)));
    expect(intl).toMatch(/\u200f/); // what the image was given
    const line = visualLine(intl, 'rtl');
    expect(line).not.toMatch(/[\u200e\u200f\u061c]/);
    expect(line).toBe('2027/06/17'); // read right to left: 17/06/2027
  });
  it('drops LRM, ALM and isolates, in either direction', () => {
    const rtl = visualLine('\u2067נועה\u2069 \u200e&\u200e Noa', 'rtl');
    expect(rtl).not.toMatch(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/);
    expect(rtl).toContain('העונ');
    expect(visualLine('Noa\u200e \u061c& \u2068Tom\u2069', 'ltr')).toBe('Noa & Tom');
  });
});
