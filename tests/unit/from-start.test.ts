import { describe, expect, it } from 'vitest';
import { fromStart } from '@/features/invitations/app/gallery/from-start';
import type { StartAnswers } from '@/features/invitations/app/onboarding/answers';
import { dictFor } from '@/lib/i18n/dict';

const now = Date.parse('2027-01-01T12:00:00Z');
const answers: StartAnswers = {
  eventType: 'wedding',
  date: '2027-06-17',
  time: '20:15',
  guests: null,
  budget: null,
  tools: ['invite'],
  names: { primary: ' נועה ', secondary: 'איתי', parents: '' },
};
const seed = { templateId: 't', paletteId: 'p', fontPairId: null, eventType: null };
const design = { categories: ['wedding', 'henna'], supportsLocales: ['he', 'en'] } as never;
const ctx = { ui: 'he' as const, moreLanguages: false, fields: dictFor('he').wizard.fields, now };

describe('"use this design" with the start wizard’s details in', () => {
  it('makes the invitation from them, with the colors chosen in the preview', () => {
    expect(fromStart(answers, seed, design, ctx)).toEqual({
      templateId: 't',
      eventType: 'wedding',
      locales: ['he'],
      defaultLocale: 'he',
      hosts: { primary: { he: 'נועה' }, secondary: { he: 'איתי' }, parents: null },
      age: null,
      paletteId: 'p',
      fontPairId: null,
      date: '2027-06-17',
      startTime: '20:15',
      timezone: 'Asia/Jerusalem',
    });
    // answers kept from before the hour was asked
    expect(fromStart({ ...answers, time: undefined }, seed, design, ctx)?.startTime).toBe('19:00');
  });

  it('leaves it to the wizard when something is missing or about another event', () => {
    expect(fromStart(null, seed, design, ctx)).toBeNull();
    expect(fromStart({ ...answers, date: null }, seed, design, ctx)).toBeNull();
    expect(fromStart({ ...answers, date: '2026-12-31' }, seed, design, ctx)).toBeNull();
    const names = { ...answers.names, secondary: ' ' };
    expect(fromStart({ ...answers, names }, seed, design, ctx)).toBeNull();
    expect(fromStart({ ...answers, eventType: 'brit' }, seed, design, ctx)).toBeNull();
    expect(fromStart(answers, { ...seed, eventType: 'henna' }, design, ctx)).toBeNull();
  });
});
