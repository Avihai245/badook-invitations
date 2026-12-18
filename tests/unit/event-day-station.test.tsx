// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Party, Totals } from '@/features/event-day/model';
import type { StationPageData } from '@/features/event-day/server/pages';
import { arrivingDefault, openQuery, Station, withFamily } from '@/features/event-day/ui/station/Station';
import { eventDayGuestHe } from '@/lib/i18n/event-day-guest.he';

// The entrance station as the person at the door uses it (jsdom, the server faked): a check-in that
// fails says so in the family's open card (the page's own message line is behind it), a check-in that
// succeeds clears an earlier failure, an open card follows what another station did, and the seats and
// the phone's last digits keep their separator between them in Hebrew.

const S = eventDayGuestHe.station;
const UNIT_LEVI = '22222222-2222-4222-8222-222222222222';
const UNIT_PERETZ = '33333333-3333-4333-8333-333333333333';

const party = (over: Partial<Party> = {}): Party => ({
  unitId: UNIT_LEVI,
  guestId: null,
  name: 'משפחת לוי',
  status: 'confirmed',
  seats: 2,
  people: [],
  phoneTail: '4101',
  table: { id: 't12', number: 12, label: null },
  arrived: 0,
  checkins: [],
  ...over,
});
const totals: Totals = { expected: 11, parties: 4, arrived: 0, arrivedParties: 0 };

const data: StationPageData = {
  slug: 'noa-and-itay',
  event: {
    title: 'נועה ואיתי',
    titles: { he: 'נועה ואיתי' },
    eventType: 'wedding',
    date: '2027-06-17',
    locales: ['he'],
    defaultLocale: 'he',
    accent: '#000000',
    accentInk: '#ffffff',
  },
  timezone: 'Asia/Jerusalem',
  totals,
  recent: [],
  realtime: null,
};

type Answer = { status: number; body: unknown } | 'offline';
/** the server's families (what search and the station's refresh read) and the next arrive's answer */
let families: Party[];
let arriveAnswers: Answer[];
let calls: { path: string; body: Record<string, unknown> }[];

function fakeServer() {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace('/api/checkin/', '');
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push({ path, body });
      let answer: Answer = { status: 200, body: { ok: true } };
      if (path === 'search') {
        const q = String(body.q);
        answer = { status: 200, body: { ok: true, parties: families.filter((p) => p.name.includes(q)) } };
      } else if (path === 'station') {
        // the latest arrivals: every family's check-ins
        const recent = families.flatMap((p) =>
          p.checkins.map((c) => ({ ...c, unitId: p.unitId, name: p.name })),
        );
        answer = { status: 200, body: { ok: true, totals, recent, realtime: null } };
      } else if (path === 'arrive') {
        answer = arriveAnswers.shift() ?? { status: 500, body: { ok: false, code: 'server_error' } };
        // the server now holds the family as it answered
        const after =
          answer !== 'offline' && (answer.body as { ok?: boolean; party?: Party }).ok
            ? (answer.body as { party: Party }).party
            : null;
        if (after) families = families.map((p) => (p.unitId === after.unitId ? after : p));
      } else if (path === 'undo') {
        const of = families.find((p) => p.checkins.some((c) => c.id === body.id));
        const gone = of?.checkins.find((c) => c.id === body.id);
        if (of && gone) {
          const after = {
            ...of,
            arrived: of.arrived - gone.count,
            checkins: of.checkins.filter((c) => c !== gone),
          };
          families = families.map((p) => (p.unitId === after.unitId ? after : p));
          answer = { status: 200, body: { ok: true, party: after, totals } };
        } else answer = { status: 404, body: { ok: false, code: 'unknown_checkin' } };
      }
      if (answer === 'offline') throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(answer.body), {
        status: answer.status,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
}

const arrived = (p: Party, count: number): Answer => {
  const after = {
    ...p,
    arrived: p.arrived + count,
    checkins: [...p.checkins, { id: `c-${count}`, count, at: '2027-06-17T17:00:00Z', station: 'כניסה' }],
  };
  return {
    status: 200,
    body: { ok: true, checkinId: `c-${count}`, party: after, totals: { ...totals, arrived: count } },
  };
};

async function openCard(name: string) {
  fireEvent.change(screen.getByTestId('station-search'), { target: { value: name } });
  const row = await screen.findByRole('button', { name: new RegExp(name) });
  fireEvent.click(row);
  return within(await screen.findByRole('dialog'));
}

beforeEach(() => {
  families = [
    party(),
    party({ unitId: UNIT_PERETZ, name: 'משפחת פרץ', seats: 4, phoneTail: '7788', table: null }),
  ];
  arriveAnswers = [];
  fakeServer();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a check-in that fails at the station', () => {
  it('is said in the open card — why, and that the family was not checked in', async () => {
    arriveAnswers = [
      { status: 500, body: { ok: false, code: 'server_error' } },
      'offline',
      { status: 429, body: { ok: false, code: 'rate' } },
    ];
    render(<Station data={data} token="tok" lang="he" brand="Badook" />);
    const card = await openCard('לוי');
    const tap = () => fireEvent.click(card.getByTestId('party-checkin'));

    tap();
    expect((await card.findByRole('alert')).textContent).toBe(`${S.notCheckedIn} ${S.failed}`);
    // the page's own line, behind the card, doesn't hold it as well
    expect(screen.getAllByTestId('station-notice')).toHaveLength(1);

    tap();
    await waitFor(() => expect(card.getByRole('alert').textContent).toBe(`${S.notCheckedIn} ${S.offline}`));
    tap();
    await waitFor(() => expect(card.getByRole('alert').textContent).toBe(`${S.notCheckedIn} ${S.rate}`));
    expect((card.getByTestId('party-checkin') as HTMLButtonElement).disabled).toBe(false);
  });

  it('a check-in that then goes through clears the failure, in the card and on the page', async () => {
    arriveAnswers = ['offline', arrived(families[0]!, 2)];
    render(<Station data={data} token="tok" lang="he" brand="Badook" />);
    const card = await openCard('לוי');
    fireEvent.click(card.getByTestId('party-checkin'));
    await card.findByRole('alert');
    fireEvent.click(card.getByTestId('party-checkin'));
    await card.findByTestId('party-done');
    expect(screen.queryByTestId('station-notice')).toBeNull();
    fireEvent.click(card.getByTestId('party-next'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByTestId('station-notice')).toBeNull();
  });
});

describe('an open card', () => {
  it('follows a check-in made at another station: it shows who already came and warns', async () => {
    render(<Station data={data} token="tok" lang="he" brand="Badook" />);
    const card = await openCard('פרץ');
    expect(card.queryByTestId('party-over')).toBeNull();
    // another station checks the four of them in; its live hint makes this station refresh
    families = families.map((p) =>
      p.unitId === UNIT_PERETZ
        ? {
            ...p,
            arrived: 4,
            checkins: [{ id: 'c-b', count: 4, at: '2027-06-17T17:00:00Z', station: 'כניסה ב' }],
          }
        : p,
    );
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(card.getByTestId('party-arrivals').textContent).toContain('כבר הגיעו 4'));
    expect(card.getByTestId('party-over').textContent).toContain('4');
    expect(card.getByTestId('party-all-here')).toBeTruthy();
    expect(calls.filter((c) => c.path === 'search').at(-1)!.body.q).toBe('משפחת פרץ');
  });

  it('searches again by the family’s name as the search reads it', () => {
    expect(openQuery({ name: '  משפחת   כהן ' })).toBe('משפחת כהן');
    expect(openQuery({ name: 'א' })).toBeNull();
    expect(openQuery({ name: 'x'.repeat(90) })).toHaveLength(60);
  });

  it('keeps the separator between the seats and the phone’s last digits (only the digits read left to right)', async () => {
    render(<Station data={data} token="tok" lang="he" brand="Badook" />);
    const card = await openCard('לוי');
    const line = card.getByText(/2 מקומות/);
    expect(line.textContent).toBe('2 מקומות · ··4101');
    const ltr = line.querySelector('[dir="ltr"]')!;
    expect(ltr.textContent).toBe('··4101');
  });
});

describe('an undo at the station', () => {
  // the family's row in the search results (also behind an open card)
  const row = () =>
    within(screen.getByTestId('station-results')).getByRole('button', { name: /משפחת לוי/, hidden: true });

  it('takes the arrival off the search results, and a card opened from them starts as the family is now', async () => {
    arriveAnswers = [arrived(families[0]!, 2)];
    render(<Station data={data} token="tok" lang="he" brand="Badook" />);
    let card = await openCard('לוי');
    expect(card.getByTestId('party-count').textContent).toBe('2');
    fireEvent.click(card.getByTestId('party-checkin'));
    await card.findByTestId('party-done');
    // a mistake: undone on the welcome
    fireEvent.click(card.getByRole('button', { name: S.undo }));
    await waitFor(() => expect(card.queryByTestId('party-done')).toBeNull());
    await waitFor(() => expect(card.queryByTestId('party-arrivals')).toBeNull());
    fireEvent.click(card.getByRole('button', { name: S.close }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // the row the staff member taps next says nobody came, and so does its card
    expect(row().textContent).not.toContain('כבר הגיעו');
    expect(row().querySelector('svg')).toBeNull();
    fireEvent.click(row());
    card = within(await screen.findByRole('dialog'));
    expect(card.queryByTestId('party-arrivals')).toBeNull();
    expect(card.queryByTestId('party-all-here')).toBeNull();
    expect(card.queryByTestId('party-over')).toBeNull();
    expect(card.getByTestId('party-count').textContent).toBe('2');
  });

  it('from the latest arrivals, takes it off the search results too', async () => {
    arriveAnswers = [arrived(families[0]!, 2)];
    render(<Station data={data} token="tok" lang="he" brand="Badook" />);
    const card = await openCard('לוי');
    fireEvent.click(card.getByTestId('party-checkin'));
    await card.findByTestId('party-done');
    fireEvent.click(card.getByRole('button', { name: S.close }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(row().textContent).toContain('כבר הגיעו 2');

    const undoIt = await screen.findByRole('button', { name: S.undoOne.replace('{name}', 'משפחת לוי') });
    fireEvent.click(undoIt);
    await waitFor(() => expect(screen.getByTestId('station-notice').textContent).toBe(S.undone));
    expect(row().textContent).not.toContain('כבר הגיעו');
    expect(row().querySelector('svg')).toBeNull();
  });

  it('done at another station: a card opened from an older row reads the family again, and the count follows', async () => {
    // the row was read while two of them had arrived; another station then undid it
    const levi = families[0]!;
    families = [
      {
        ...levi,
        arrived: 2,
        checkins: [{ id: 'c-b', count: 2, at: '2027-06-17T17:00:00Z', station: 'כניסה ב' }],
      },
      families[1]!,
    ];
    render(<Station data={data} token="tok" lang="he" brand="Badook" />);
    fireEvent.change(screen.getByTestId('station-search'), { target: { value: 'לוי' } });
    await waitFor(() => expect(row().textContent).toContain('כבר הגיעו 2'));
    families = [levi, families[1]!];

    fireEvent.click(row());
    const card = within(await screen.findByRole('dialog'));
    await waitFor(() => expect(card.queryByTestId('party-arrivals')).toBeNull());
    expect(card.queryByTestId('party-all-here')).toBeNull();
    expect(card.queryByTestId('party-over')).toBeNull();
    expect(card.getByTestId('party-count').textContent).toBe('2');
    // and the row behind the card
    expect(row().textContent).not.toContain('כבר הגיעו');
  });

  it('a count the staff member set stays when the family is read again', async () => {
    render(<Station data={data} token="tok" lang="he" brand="Badook" />);
    const card = await openCard('פרץ');
    expect(card.getByTestId('party-count').textContent).toBe('4');
    fireEvent.click(card.getByRole('button', { name: S.less }));
    expect(card.getByTestId('party-count').textContent).toBe('3');
    const before = calls.length;
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(calls.slice(before).some((c) => c.path === 'search')).toBe(true));
    expect(card.getByTestId('party-count').textContent).toBe('3');
  });

  it('offers those still to come (at least one), and replaces only the family read', () => {
    expect(arrivingDefault({ seats: 4, arrived: 1 })).toBe(3);
    expect(arrivingDefault({ seats: 2, arrived: 2 })).toBe(1);
    expect(arrivingDefault({ seats: 0, arrived: 0 })).toBe(1);
    const [levi, peretz] = families as [Party, Party];
    const now = { ...levi, arrived: 1 };
    expect(withFamily([levi, peretz], now)).toEqual([now, peretz]);
    expect(withFamily(null, now)).toBeNull();
  });
});
