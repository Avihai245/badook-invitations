// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventData, RunOutcome } from '@/features/agent/client/AgentProvider';
import type { CardEntry } from '@/features/agent/client/store';
import { newPhoneBook } from '@/features/agent/model/paste';
import type { NewGuestRow } from '@/features/agent/model/protocol';
import { CardView } from '@/features/agent/ui/cards';
import type { GuestRecord } from '@/features/invitations/server/guests';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The agent's "add guests" card (a pasted list): a name already on the list without a phone, pasted
// again with one, is an update — and the plan's limit says how many still fit, with the way to the plans.

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/app/invitations',
}));
const actions = vi.hoisted(() => ({ fetchGuests: vi.fn(), addGuests: vi.fn() }));
vi.mock('@/features/agent/client/actions', async (original) => ({
  ...(await original<typeof import('@/features/agent/client/actions')>()),
  ...actions,
}));
const agent = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/features/agent/client/AgentProvider', () => ({ useAgent: () => agent.current }));

const G = dictFor('he').agent.guests.add;
const guest = (n: number, name: string, phone: string | null = null) =>
  ({ id: `g${n}`, name, phone, email: null, partySize: null, group: null }) as unknown as GuestRecord;

let outcome: RunOutcome | null;
function show(rows: NewGuestRow[], list: GuestRecord[], entry: Partial<CardEntry> = {}) {
  const ev = {
    id: 'inv-1',
    guests: list,
    reloadGuests: vi.fn(),
    reloadSeating: vi.fn(),
  } as unknown as EventData;
  agent.current = {
    event: ev,
    busy: false,
    working: false,
    phones: newPhoneBook(),
    run: async (_id: string, approve: () => Promise<RunOutcome>) => {
      outcome = await approve();
    },
    decline: vi.fn(),
    undo: vi.fn(),
    showCanvas: vi.fn(),
  };
  render(
    <UiProvider locale="he">
      <CardView entry={{ id: 'e1', card: { kind: 'add_guests', rows }, phase: 'ready', ...entry }} />
    </UiProvider>,
  );
}
const row = (name: string, phone = ''): NewGuestRow => ({ name, phone, partySize: null, group: null });

beforeEach(() => {
  outcome = null;
  actions.fetchGuests.mockReset();
  actions.addGuests.mockReset();
});
afterEach(cleanup);

describe('the "add guests" card', () => {
  const names = [guest(1, 'אסף כהן'), guest(2, 'בתיה לוי'), guest(3, 'גדעון שמעוני'), guest(4, 'דפנה רוזן')];
  const phoned = [
    row('אסף כהן', '050-1212001'),
    row('בתיה לוי', '050-1212002'),
    row('גדעון שמעוני', '050-1212003'),
    row('דפנה רוזן', '050-1212004'),
  ];

  // names first, then the same names with phones: the card said "add 4" and the list had each twice
  it('names on the list without a phone, pasted again with one: updates, each marked, all sent', async () => {
    show(phoned, names);
    expect(screen.getByRole('heading').textContent).toBe('עדכון 4 מוזמנים');
    const marks = screen.getAllByTestId('agent-add-mark');
    expect(marks.map((m) => m.dataset.mark)).toEqual(['exists', 'exists', 'exists', 'exists']);
    expect(marks.every((m) => m.textContent === G.marks.update)).toBe(true);
    actions.fetchGuests.mockResolvedValue({ ok: true, result: names });
    actions.addGuests.mockResolvedValue({ ok: true, result: { added: 0, updated: 4, total: 4 } });
    fireEvent.click(screen.getByTestId('agent-approve'));
    await waitFor(() => expect(outcome).toMatchObject({ ok: true, count: 4 }));
    expect(actions.addGuests.mock.calls[0]![1]).toHaveLength(4);
  });

  it('a name on the list that has a phone, pasted with another: a new guest, as before', () => {
    show(
      [row('אסף כהן', '050-1212001'), row('נועה', '050-1212005'), row('רון', '050-1212006')],
      [guest(1, 'אסף כהן', '+972509999999')],
    );
    expect(screen.getByRole('heading').textContent).toBe('הוספת 3 מוזמנים');
    expect(screen.queryAllByTestId('agent-add-mark')).toHaveLength(0);
  });

  // 300 pasted with 9 on a list of up to 150: "the list is full", no way to the plans
  it('the plan’s limit: how many still fit, and the way to the plans', async () => {
    const nine = Array.from({ length: 9 }, (_, i) => guest(i + 1, `אורח ${i + 1}`, `+9725000000${10 + i}`));
    const pasted = Array.from({ length: 300 }, (_, i) => row(`חדש ${i + 1}`, `052${String(1000000 + i)}`));
    show(pasted, nine);
    actions.fetchGuests.mockResolvedValue({ ok: true, result: nine });
    actions.addGuests.mockResolvedValue({ ok: false, code: 'guest_limit', extra: { max: 150 } });
    fireEvent.click(screen.getByTestId('agent-approve'));
    await waitFor(() => expect(outcome).not.toBeNull());
    expect(outcome).toEqual({
      ok: false,
      error: 'בחבילה שלכם עד 150 מוזמנים, ואפשר להוסיף עוד 141 בלבד. הדביקו רשימה קצרה יותר, או שדרגו.',
      code: 'guest_limit',
      final: true,
    });
    cleanup();
    show(pasted, nine, { phase: 'failed', code: 'guest_limit', error: (outcome as { error: string }).error });
    expect(screen.getByRole('alert').textContent).toContain('אפשר להוסיף עוד 141 בלבד');
    expect(screen.getByRole('link', { name: dictFor('he').agent.publish.plans }).getAttribute('href')).toBe(
      '/app/billing',
    );
  });

  it('a list that is full says so', async () => {
    const full = Array.from({ length: 150 }, (_, i) => guest(i + 1, `אורח ${i + 1}`));
    show([row('חדש', '0521000000'), row('עוד', '0521000001'), row('ועוד', '0521000002')], full);
    actions.fetchGuests.mockResolvedValue({ ok: true, result: full });
    actions.addGuests.mockResolvedValue({ ok: false, code: 'guest_limit', extra: { max: 150 } });
    fireEvent.click(screen.getByTestId('agent-approve'));
    await waitFor(() =>
      expect(outcome).toMatchObject({ ok: false, error: 'הרשימה מלאה: בחבילה שלכם עד 150 מוזמנים.' }),
    );
  });
});
