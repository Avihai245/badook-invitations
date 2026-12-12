'use client';

import { useUi } from '@/lib/i18n/client';
import { MAX_NEW_TABLES, type ArrangeLine } from '../arrange';
import { LIMITS } from '../model';

const MAX_NAMES = 6;
/** from this many new tables in a row, their numbers are said as a range */
const RANGE_FROM = 4;

/** A change that takes something away (people off a table, a table off the map): not a green tick. */
export const takesAway = (line: ArrangeLine) =>
  line.ok && (line.kind === 'cleared' || line.kind === 'unseated' || line.kind === 'removed');

/**
 * One change to the plan (arrange.ts) in the screen's own words — the seating's dialog and the agent's
 * card say it the same way. `names`: each unit's name by its id.
 */
export function useArrangeSay(names: ReadonlyMap<string, string>): (line: ArrangeLine) => string {
  const { t, fmt, plural, locale } = useUi();
  const s = t.seating;
  const L = s.arrange.lines;

  const join = (list: string[]) =>
    new Intl.ListFormat(locale === 'he' ? 'he' : 'en', { type: 'conjunction' }).format(list);
  const people = (ids: string[]) => {
    const shown = ids.slice(0, MAX_NAMES).map((u) => names.get(u) ?? '?');
    return ids.length > MAX_NAMES
      ? fmt(L.andMore, { names: shown.join(', '), n: ids.length - MAX_NAMES })
      : join(shown);
  };
  /** "12, 13" — or "12 to 51" for a long run of numbers in a row */
  const numbersOf = (list: number[]) =>
    list.length >= RANGE_FROM && list.every((n, i) => i === 0 || n === list[i - 1]! + 1)
      ? fmt(L.numbersRange, { from: list[0]!, to: list.at(-1)! })
      : list.join(', ');

  return (line) => {
    switch (line.kind) {
      case 'added':
        if (!line.ok)
          return line.reason === 'batch'
            ? fmt(L.addedBatch, { max: MAX_NEW_TABLES })
            : fmt(L.addedLimit, { max: LIMITS.tables });
        return (
          plural(L.added, line.numbers.length, {
            numbers: numbersOf(line.numbers),
            shape: s.toolbar.shapes[line.shape],
            seats: line.seats,
          }) + (line.name ? fmt(L.named, { name: line.name }) : '')
        );
      case 'edited': {
        if (!line.ok)
          return line.reason === 'no_table'
            ? fmt(L.noTable, { table: line.table })
            : line.reason === 'number_taken'
              ? fmt(L.numberTaken, { table: line.table, number: line.value ?? '' })
              : fmt(L.belowSeated, { table: line.table, seated: line.value ?? '' });
        const parts: string[] = [];
        if (line.name !== undefined) parts.push(line.name ? fmt(L.name, { name: line.name }) : L.nameRemoved);
        if (line.seats !== undefined) parts.push(fmt(L.seats, { seats: line.seats }));
        if (line.shape !== undefined) parts.push(fmt(L.shape, { shape: s.toolbar.shapes[line.shape] }));
        if (line.newNumber !== undefined) parts.push(fmt(L.number, { number: line.newNumber }));
        if (line.accessible !== undefined) parts.push(line.accessible ? L.accessible : L.notAccessible);
        return fmt(L.edited, { table: line.table, changes: parts.join(' · ') });
      }
      case 'cleared':
        if (!line.ok) return fmt(line.reason === 'empty' ? L.emptyTable : L.noTable, { table: line.table });
        return plural(L.cleared, line.units, { table: line.table });
      case 'unseated':
        return fmt(L.unseated, { names: people(line.units) });
      case 'seated':
        if (line.ok) return fmt(L.seated, { table: line.table, names: people(line.units) });
        return line.reason === 'no_table'
          ? fmt(L.seatNoTable, { name: names.get(line.unit) ?? '?', table: line.table })
          : line.reason === 'full'
            ? fmt(L.seatFull, {
                name: names.get(line.unit) ?? '?',
                table: line.table,
                needed: line.needed ?? '',
                free: line.free ?? 0,
              })
            : fmt(L.seatDeclined, { name: names.get(line.unit) ?? '?' });
      case 'removed':
        if (!line.ok) return fmt(L.noTable, { table: line.table });
        return line.units
          ? plural(L.removedSeated, line.units, { table: line.table })
          : fmt(L.removed, { table: line.table });
      case 'rules':
        return plural(L.rules, line.count);
      case 'wishes':
        return plural(L.wishes, line.count);
    }
  };
}
