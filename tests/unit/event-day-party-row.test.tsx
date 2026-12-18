import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HintProvider } from '@/components/app';
import type { Party } from '@/features/event-day/model';
import { PartyRow } from '@/features/event-day/ui/live/TableSheet';
import { eventDayHe } from '@/lib/i18n/event-day.he';
import { UiProvider } from '@/lib/i18n/provider';

// A family's row on the host's live screen (M64): a family that declined and came anyway shows how
// many came — not "1 of 0 arrived" in the warning color.

const party = (over: Partial<Party>): Party => ({
  unitId: 'u1',
  guestId: 'g1',
  name: 'משפחת ביטון',
  status: 'confirmed',
  seats: 3,
  people: [],
  phoneTail: null,
  table: { id: 't3', number: 3, label: null },
  arrived: 0,
  checkins: [],
  ...over,
});

const text = (p: Party, locale: 'he' | 'en' = 'he') =>
  renderToStaticMarkup(
    <UiProvider locale={locale}>
      <HintProvider>
        <PartyRow party={p} told={undefined} onArrive={() => {}} onMove={() => {}} />
      </HintProvider>
    </UiProvider>,
  ).replace(/<[^>]+>/g, '|');

describe('a family’s row on the live screen', () => {
  it('a family that declined and came anyway: how many came, and that they had declined — never "of 0"', () => {
    const came = text(party({ status: 'declined', seats: 0, arrived: 1 }));
    expect(came).toContain('הגיע אורח אחד');
    expect(came).toContain(eventDayHe.sheet.declined);
    expect(came).not.toContain('מתוך 0');
    expect(text(party({ status: 'declined', seats: 0, arrived: 2 }), 'en')).toContain('2 guests arrived');
    // the others as before
    expect(text(party({ arrived: 2 }))).toContain('הגיעו 2 מתוך 3');
    expect(text(party({ status: 'declined', seats: 0 }))).toContain(eventDayHe.sheet.declined);
  });
});
