'use client';

import { useUi } from '@/lib/i18n/client';
import { MAX_NEW_TABLES, type ArrangeLine, type MoveTarget } from '../arrange';
import { LIMITS, type LandmarkKind } from '../model';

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

  const placeOf = (kind: LandmarkKind) => L.places[kind];
  /** "next to table 11", "to the right of the stage" */
  const where = (to: MoveTarget) => {
    const place = to.nearLandmark
      ? placeOf(to.nearLandmark)
      : fmt(L.tablePlace, { table: to.nearTable ?? to.swapWith ?? '' });
    return fmt(to.side ? L.sides[to.side] : L.beside, { place });
  };

  return (line) => {
    switch (line.kind) {
      case 'added':
        if (!line.ok)
          switch (line.reason) {
            case 'batch':
              return fmt(L.addedBatch, { max: MAX_NEW_TABLES });
            case 'limit':
              return fmt(L.addedLimit, { max: LIMITS.tables });
            case 'no_landmark':
              return fmt(L.addedNoPlace, { place: placeOf(line.near) });
            case 'not_near':
              return plural(L.addedNotNear, line.numbers.length, {
                numbers: numbersOf(line.numbers),
                place: placeOf(line.near),
              });
            case 'crowded':
              return plural(L.addedCrowded, line.numbers.length, { numbers: numbersOf(line.numbers) });
          }
        return (
          plural(L.added, line.numbers.length, {
            numbers: numbersOf(line.numbers),
            shape: s.toolbar.shapes[line.shape],
            seats: line.seats,
          }) +
          (line.name ? fmt(L.named, { name: line.name }) : '') +
          (line.near ? fmt(L.addedNear, { place: placeOf(line.near) }) : '')
        );
      case 'edited': {
        if (!line.ok)
          switch (line.reason) {
            case 'no_table':
              return fmt(L.noTable, { table: line.table });
            case 'number_taken':
              return fmt(L.numberTaken, { table: line.table, number: line.value ?? '' });
            case 'below_seated':
              return fmt(L.belowSeated, { table: line.table, seated: line.value ?? '' });
            case 'same':
              return fmt(L.editSame, { table: line.table });
            case 'crowded':
              return fmt(L.editCrowded, { table: line.table });
          }
        const parts: string[] = [];
        if (line.name !== undefined) parts.push(line.name ? fmt(L.name, { name: line.name }) : L.nameRemoved);
        if (line.seats !== undefined) parts.push(fmt(L.seats, { seats: line.seats }));
        if (line.shape !== undefined) parts.push(fmt(L.shape, { shape: s.toolbar.shapes[line.shape] }));
        if (line.newNumber !== undefined) parts.push(fmt(L.number, { number: line.newNumber }));
        if (line.accessible !== undefined) parts.push(line.accessible ? L.accessible : L.notAccessible);
        if (line.shifted) parts.push(L.shifted);
        return fmt(L.edited, { table: line.table, changes: parts.join(' · ') });
      }
      case 'moved': {
        const pair = { table: line.table, other: line.swapWith ?? '' };
        const swap = line.swapWith !== undefined;
        if (line.ok) return swap ? fmt(L.swapped, pair) : fmt(L.moved, { ...pair, where: where(line) });
        if (line.reason === 'no_table') return fmt(L.noTable, { table: line.missing ?? line.table });
        if (line.reason === 'no_landmark')
          return fmt(L.moveNoPlace, {
            table: line.table,
            place: line.nearLandmark ? placeOf(line.nearLandmark) : '',
          });
        if (swap) return fmt(line.reason === 'same' ? L.swapSame : L.swapNoRoom, pair);
        return fmt(line.reason === 'same' ? L.moveSame : L.moveNoRoom, { ...pair, where: where(line) });
      }
      case 'cleared':
        if (!line.ok) return fmt(line.reason === 'empty' ? L.emptyTable : L.noTable, { table: line.table });
        return plural(L.cleared, line.units, { table: line.table });
      case 'unseated':
        return fmt(line.ok ? L.unseated : L.notSeated, { names: people(line.units) });
      case 'seated':
        if (line.ok) return fmt(L.seated, { table: line.table, names: people(line.units) });
        if (line.reason === 'already')
          return fmt(L.seatedAlready, { table: line.table, names: people(line.units) });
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
        if (line.ok) return plural(L.rules, line.count);
        return line.reason === 'limit'
          ? plural(L.rulesLimit, line.count, { max: LIMITS.constraints })
          : plural(L.rulesSame, line.count);
      case 'wishes':
        return plural(line.ok ? L.wishes : L.wishesSame, line.count);
    }
  };
}
