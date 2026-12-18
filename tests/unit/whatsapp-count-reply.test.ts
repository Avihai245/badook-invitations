import { describe, expect, it } from 'vitest';
import { parseCountReply } from '@/features/whatsapp/count-reply';

describe('how many are coming, as a guest writes it back', () => {
  it('reads a plain number, words, and adults with children', () => {
    expect(parseCountReply('3')).toEqual({ adults: 3, children: 0 });
    expect(parseCountReply('נגיע 1')).toEqual({ adults: 1, children: 0 });
    expect(parseCountReply('אנחנו שניים')).toEqual({ adults: 2, children: 0 });
    expect(parseCountReply('2 מבוגרים ו-2 ילדים')).toEqual({ adults: 2, children: 2 });
    expect(parseCountReply('2 מבוגרים וילד אחד')).toEqual({ adults: 2, children: 1 });
    expect(parseCountReply('ילד 1, 2 מבוגרים')).toEqual({ adults: 2, children: 1 });
    expect(parseCountReply('3 adults 1 kid')).toEqual({ adults: 3, children: 1 });
  });

  it('reads "not coming" as none', () => {
    expect(parseCountReply('לא נגיע, תודה')).toEqual({ adults: 0, children: 0 });
    expect(parseCountReply('0')).toEqual({ adults: 0, children: 0 });
  });

  it('leaves alone what doesn’t plainly say a number', () => {
    for (const t of [
      '',
      'תודה רבה!',
      'אפשר להגיע עם 2 ילדים?',
      'נגיע ב-19:30',
      '24.12',
      '0501234567',
      '2 או 3',
      '45',
      'היי, אני כבר עניתי בטופס אתמול בערב והכל מסודר שם, נתראה בשמחות',
    ])
      expect(parseCountReply(t), t).toBeNull();
  });
});
