// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Plan, type SeatingTable, type UnitInfo } from '@/features/seating/model';
import { AddGuestsPicker } from '@/features/seating/ui/dialogs';
import { plural } from '@/lib/i18n/app';
import { seatingEn } from '@/lib/i18n/seating.en';
import { seatingHe } from '@/lib/i18n/seating.he';
import { UiProvider } from '@/lib/i18n/provider';

// The seating screen (council m52): "מי יושב בשולחן N?" says so when the search finds nobody, instead
// of an empty area (n1); freeing the seats of families that said they won't come counts families, not
// seats — they took none (n0).

afterEach(cleanup);

const table: SeatingTable = {
  id: 't4',
  number: 4,
  label: null,
  shape: 'round',
  capacity: 10,
  x: 5,
  y: 5,
  w: 1.8,
  h: 1.8,
  rotation: 0,
  zones: [],
  locked: false,
};
const plan: Plan = {
  layout: {
    background: null,
    metersPerPixel: null,
    source: null,
    venuePlan: null,
    gridM: 0.5,
    landmarks: [],
    settings: DEFAULT_SETTINGS,
  },
  tables: [table],
  assignments: {},
  rules: [],
  units: {},
};
const unit = (id: string, name: string, seats: number): UnitInfo => ({
  id,
  guestId: null,
  name,
  status: 'confirmed',
  seats,
  adults: seats,
  children: 0,
  people: [],
  group: null,
});

function picker(locale: 'he' | 'en', candidates: UnitInfo[]) {
  render(
    <UiProvider locale={locale}>
      <AddGuestsPicker
        table={table}
        seated={0}
        candidates={candidates}
        plan={plan}
        onAdd={() => {}}
        onClose={() => {}}
      />
    </UiProvider>,
  );
  return screen.getByRole('dialog');
}

describe('"מי יושב בשולחן N?": a search that finds nobody', () => {
  it('says so (Hebrew)', () => {
    const dialog = picker('he', [unit('a', 'משפחת סויסה', 4), unit('b', 'משפחת כהן', 2)]);
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: 'זזזז' } });
    expect(within(dialog).getByText(seatingHe.guests.emptyFilter)).toBeTruthy();
    expect(within(dialog).queryAllByRole('listitem')).toHaveLength(0);
    // a search that finds someone: the list, and no such line
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: 'סויסה' } });
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(1);
    expect(within(dialog).queryByText(seatingHe.guests.emptyFilter)).toBeNull();
  });

  it('says so (English)', () => {
    const dialog = picker('en', [unit('a', 'The Levis', 4)]);
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: 'zzzz' } });
    expect(within(dialog).getByText(seatingEn.guests.emptyFilter)).toBeTruthy();
  });

  it('nobody left to seat at all: the line for that, not the search one', () => {
    const dialog = picker('he', []);
    expect(within(dialog).getByText(seatingHe.picker.nobodyLeft)).toBeTruthy();
    expect(within(dialog).queryByText(seatingHe.guests.emptyFilter)).toBeNull();
  });
});

describe('freeing the seats of families that said they won’t come', () => {
  it('counts the families taken off their tables, not seats (they took none)', () => {
    for (const n of [1, 2, 3]) {
      const he = plural('he', seatingHe.toasts.declinedFreed, n);
      const en = plural('en', seatingEn.toasts.declinedFreed, n);
      expect(he).toMatch(/משפח/);
      expect(he).not.toMatch(/מקום|מקומות/);
      expect(en).toMatch(/famil/);
      expect(en).not.toMatch(/seat/);
    }
    expect(plural('he', seatingHe.toasts.declinedFreed, 3)).toContain('3');
    expect(plural('en', seatingEn.toasts.declinedFreed, 3)).toContain('3');
  });
});
