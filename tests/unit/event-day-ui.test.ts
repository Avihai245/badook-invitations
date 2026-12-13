import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { withFailures, type NoticeRow, type SeatingChange } from '@/features/event-day/model';
import { describeChange } from '@/features/event-day/ui/HistoryList';
import { withName } from '@/features/event-day/ui/named';
import { noticeFailure, noticeState } from '@/features/event-day/ui/NoticesDialog';
import { movedIds, sendCounts, toastLines } from '@/features/event-day/ui/useNotifyOutcome';
import { fmt, plural } from '@/lib/i18n/app';
import { dictFor } from '@/lib/i18n/dict';
import { eventDayGuestEn } from '@/lib/i18n/event-day-guest.en';
import { eventDayGuestHe } from '@/lib/i18n/event-day-guest.he';
import { eventDayEn } from '@/lib/i18n/event-day.en';
import { eventDayHe } from '@/lib/i18n/event-day.he';

// The host's event-day screens, pure parts: where a family stands in "send guests their table", the
// history's changes in words, the families a change moved (the ones told again), and the two
// dictionaries saying the same things (the same {placeholders} in every string).

const row = (over: Partial<NoticeRow>): NoticeRow => ({
  unitId: 'u1',
  guestId: 'g1',
  name: 'משפחת כהן',
  seats: 3,
  status: 'confirmed',
  phone: '+972501234567',
  token: 'tok_aaaaaaaaaaaaaaaa',
  reach: 'ok',
  table: { id: 't12', number: 12, label: null },
  told: null,
  queued: false,
  ...over,
});
const told = (number: number, tableId = `t${number}`) => ({
  tableId,
  number,
  label: null,
  channel: 'whatsapp' as const,
  status: 'delivered' as const,
  at: '2027-06-17T10:00:00Z',
});

describe('telling guests their table: where a family stands', () => {
  it('not told yet, told its number, on its way, told another number, or left without a table', () => {
    expect(noticeState(row({}))).toBe('unsent');
    expect(noticeState(row({ told: told(12) }))).toBe('told');
    expect(noticeState(row({ queued: true, told: told(12) }))).toBe('queued');
    expect(noticeState(row({ told: told(7, 't7') }))).toBe('update');
    // the table was renumbered: same table, another number — an update too
    expect(noticeState(row({ told: told(9, 't12') }))).toBe('update');
    expect(noticeState(row({ table: null, told: told(12) }))).toBe('unseated');
    // said they aren't coming (still at a table): nothing to tell them
    expect(noticeState(row({ status: 'declined' }))).toBe('none');
    expect(noticeState(row({ table: null }))).toBe('none');
  });
});

describe('telling guests their table: a message WhatsApp refused', () => {
  const failure = (unitId: string, at: string, error = '131026 · not a WhatsApp user') => ({
    unitId,
    error,
    at,
  });

  it('marks the family until something newer was told or is on its way', () => {
    const at = '2027-06-17T10:05:00.123456+00:00';
    const [plain] = withFailures([row({})], [failure('u1', at)]);
    expect(plain!.failed).toEqual({ error: '131026 · not a WhatsApp user', at });
    // the newest failure wins (the list comes in any order)
    const [newest] = withFailures(
      [row({})],
      [failure('u1', '2027-06-17T09:00:00Z', 'timeout'), failure('u1', at, '130429 · Rate limit hit')],
    );
    expect(newest!.failed?.error).toBe('130429 · Rate limit hit');
    // told by hand afterwards, or sent again: no longer a failure
    expect(withFailures([row({ told: told(12) })], [failure('u1', '2027-06-17T09:00:00Z')])[0]!.failed).toBe(
      undefined,
    );
    expect(withFailures([row({ queued: true })], [failure('u1', at)])[0]!.failed).toBe(undefined);
    // told table 7 earlier, the update to 12 failed: still an update, and the failure shows
    expect(withFailures([row({ told: told(7, 't7') })], [failure('u1', at)])[0]!.failed?.at).toBe(at);
    // another family's failure isn't this one's
    expect(withFailures([row({})], [failure('u2', at)])[0]!.failed).toBe(undefined);
  });

  it('says why while the family still needs its number', () => {
    const failed = (error: string) => ({ error, at: '2027-06-17T10:00:00Z' });
    expect(noticeFailure(row({}))).toBeNull();
    expect(noticeFailure(row({ failed: failed('131026 · not a WhatsApp user') }))).toBe('notOnWhatsapp');
    expect(noticeFailure(row({ told: told(7, 't7'), failed: failed('130429 · Rate limit hit') }))).toBe(
      'limited',
    );
    expect(noticeFailure(row({ failed: failed('no_guest') }))).toBe('other');
    // told its number since (moved back), or no longer seated: nothing to say
    expect(noticeFailure(row({ told: told(12), failed: failed('timeout') }))).toBeNull();
    expect(noticeFailure(row({ table: null, failed: failed('timeout') }))).toBeNull();
  });

  it('counts what a send did: sent, failed, still to go — never more than it queued', () => {
    expect(sendCounts({ queued: 2, sent: 1, failed: 1 })).toEqual({ sent: 1, failed: 1, waiting: 0 });
    // WhatsApp asked to wait: nothing sent yet
    expect(sendCounts({ queued: 1, sent: 0, failed: 0 })).toEqual({ sent: 0, failed: 0, waiting: 1 });
    // the first batch also carried older messages
    expect(sendCounts({ queued: 2, sent: 3, failed: 1 })).toEqual({ sent: 1, failed: 1, waiting: 0 });
  });

  it('puts a toast’s lines one under the other', () => {
    expect(toastLines([null, false, undefined])).toBeUndefined();
    expect(renderToStaticMarkup(toastLines(['לא נשלח למשפחה אחת', null, 'הקרדיט הוחזר']))).toBe(
      '<span class="block">לא נשלח למשפחה אחת</span><span class="block">הקרדיט הוחזר</span>',
    );
  });
});

describe('the credits a send costs', () => {
  it('one credit is said in the singular', () => {
    const N = { he: eventDayHe.notices, en: eventDayEn.notices };
    expect(plural('he', N.he.cost, 1, { credits: 6 })).toBe('קרדיט אחד · יתרה 6');
    expect(plural('en', N.en.cost, 1, { credits: 6 })).toBe('1 credit · balance 6');
    expect(plural('he', N.he.cost, 3, { credits: 6 })).toBe('3 קרדיטים · יתרה 6');
    expect(plural('en', N.en.cost, 3, { credits: 6 })).toBe('3 credits · balance 6');
  });
});

const ui = {
  t: dictFor('he'),
  fmt,
  plural: (entry: Parameters<typeof plural>[1], n: number, vars?: Record<string, string | number>) =>
    plural('he', entry, n, vars),
  number: (n: number) => String(n),
  date: () => '',
  locale: 'he' as const,
  dir: 'rtl' as const,
};
type Ui = Parameters<typeof describeChange>[1];

const change = (over: Partial<SeatingChange>): SeatingChange => ({
  id: 'c1',
  kind: 'move',
  source: 'live',
  reason: null,
  at: '2027-06-17T18:00:00Z',
  actorId: null,
  undoOf: null,
  undoneAt: null,
  units: [],
  tables: [],
  ...over,
});
const unit = (name: string, from: number | null, to: number | null, id = name) => ({
  id,
  name,
  seats: 2,
  from: from === null ? null : { id: `t${from}`, number: from },
  to: to === null ? null : { id: `t${to}`, number: to },
});

describe('a family’s name in a sentence', () => {
  it('stays whole in any script (a <bdi>), and the sentence’s text is the plain one', () => {
    const moved = (name: string) => fmt('{name} עברו לשולחן {number}', { name, number: 7 });
    expect(renderToStaticMarkup(withName(moved, 'Семья Ивановых'))).toBe(
      '<bdi>Семья Ивановых</bdi> עברו לשולחן 7',
    );
    expect(renderToStaticMarkup(withName((name) => fmt('Move {name}?', { name }), 'عائلة حداد'))).toBe(
      'Move <bdi>عائلة حداد</bdi>?',
    );
    // no name in the sentence: the sentence itself
    expect(withName(() => 'Moved', 'x')).toBe('Moved');
  });
});

describe('the history of changes, in words', () => {
  const say = (c: SeatingChange) => describeChange(c, ui as unknown as Ui);

  it('a family moved, seated, or left without a table', () => {
    expect(say(change({ units: [unit('משפחת לוי', 12, 7)] }))).toEqual({
      head: 'משפחת לוי: משולחן 12 לשולחן 7',
      lines: [],
    });
    expect(say(change({ units: [unit('משפחת לוי', null, 7)] })).head).toBe('משפחת לוי: לשולחן 7');
    expect(say(change({ units: [unit('משפחת לוי', 12, null)] })).head).toBe('משפחת לוי: משולחן 12 בלי שולחן');
  });

  it('several families: how many, and each one', () => {
    const d = say(change({ units: [unit('משפחת לוי', 12, 7), unit('משפחת כהן', 12, 3)] }));
    expect(d.head).toBe('2 משפחות הועברו');
    expect(d.lines).toEqual(['משפחת לוי: משולחן 12 לשולחן 7', 'משפחת כהן: משולחן 12 לשולחן 3']);
  });

  it('a merge names the two tables; undoing it is the families going back', () => {
    const merge = change({ kind: 'merge', units: [unit('משפחת לוי', 5, 3), unit('משפחת כהן', 5, 3)] });
    expect(say(merge).head).toBe('שולחן 5 אוחד לשולחן 3');
    expect(say(merge).lines).toHaveLength(2);
    const back = change({
      kind: 'merge',
      undoOf: 'c0',
      units: [unit('משפחת לוי', 3, 5), unit('משפחת כהן', 3, 5)],
    });
    expect(say(back).head).toBe('2 משפחות הועברו');
  });

  it('a renumbered table (the seating screen, a family already told)', () => {
    const d = say(
      change({
        kind: 'renumber',
        source: 'seating',
        units: [{ ...unit('משפחת לוי', 4, 9), from: { id: 't4', number: 4 }, to: { id: 't4', number: 9 } }],
        tables: [{ id: 't4', from: 4, to: 9 }],
      }),
    );
    expect(d).toEqual({ head: 'שולחן 4 קיבל את המספר 9', lines: [] });
  });
});

describe('the families a change moved (told again)', () => {
  it('only those whose table number changed', () => {
    const c = change({
      units: [
        unit('a', 12, 7, 'a'),
        unit('b', null, 7, 'b'),
        unit('c', 12, null, 'c'),
        { ...unit('d', 4, 4, 'd'), to: { id: 't4', number: 4 } },
      ],
    });
    expect(movedIds(c)).toEqual(['a', 'b']);
  });
});

/** Every string's {placeholders}, by its path in the dictionary. */
function placeholders(value: unknown, path = '', out = new Map<string, string>()): Map<string, string> {
  if (typeof value === 'string') out.set(path, [...new Set(value.match(/\{\w+\}/g) ?? [])].sort().join(','));
  else if (value && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) placeholders(v, path ? `${path}.${k}` : k, out);
  return out;
}

describe('the event day’s dictionaries', () => {
  it.each([
    ['the host’s', eventDayHe, eventDayEn],
    ['the guests’', eventDayGuestHe, eventDayGuestEn],
  ])('%s: Hebrew and English have the same strings with the same placeholders', (_, he, en) => {
    const a = placeholders(he);
    const b = placeholders(en);
    expect([...b.keys()].sort()).toEqual([...a.keys()].sort());
    for (const [path, names] of a) expect({ path, names: b.get(path) }).toEqual({ path, names });
  });
});
