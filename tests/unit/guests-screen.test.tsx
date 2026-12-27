// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import { GuestsScreen } from '@/features/invitations/app/guests/GuestsScreen';
import type { GuestRecord, GuestsPageData } from '@/features/invitations/server/guests';
import { LegalNoticesProvider } from '@/features/legal/notices/flag.client';
import { fmt } from '@/lib/i18n/app';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The host's guest list: what the selection bar acts on is what the list shows (m39-d2), phones can select
// everyone shown (m40-d1), the bar is a group of its own after the list, in sight (m40-d0), the filters are one
// tab stop with arrow keys (m99-d7), each row's icon buttons carry the guest's name (m99-d7), a dialog
// opened from a row's ⋯ gives the focus back to it (m39-d5), a refused answer closes and refreshes
// (m43-d1), and lowering an answer warns before the guest's details go (m43-d2).

const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  usePathname: () => '/app/invitations/inv-1/guests',
}));

const he = dictFor('he');
const g = he.guests;

const guest = (id: string, name: string, over: Partial<GuestRecord> = {}): GuestRecord => ({
  id,
  name,
  phone: null,
  email: null,
  partySize: 2,
  group: null,
  language: null,
  token: `token-${id}-xxxx`,
  sendStatus: 'none',
  sendChannel: null,
  sentAt: null,
  sendError: null,
  openedAt: null,
  lastOpenedAt: null,
  openCount: 0,
  createdAt: '2026-12-01T10:00:00Z',
  optedOut: false,
  retryAt: null,
  response: null,
  ...over,
});

const coming = (id: string) => ({
  id,
  attending: true,
  adults: 2,
  children: 0,
  source: 'guest' as const,
  updatedAt: '2026-12-02T10:00:00Z',
});

const page = (guests: GuestRecord[], replies: GuestsPageData['replies'] = []): GuestsPageData => ({
  id: 'inv-1',
  slug: 'noa-and-itay',
  published: true,
  title: 'נועה ואיתי',
  dateLine: 'יום חמישי',
  eventType: 'wedding',
  locale: 'he',
  locales: ['he'],
  publicBaseUrl: 'https://example.test',
  guests,
  replies,
  greeting: null,
  plan: 'free',
  maxGuests: 150,
  credits: 0,
  unlimited: false,
  own: {},
  whatsapp: { configured: false, priceIls: 0, priceUsd: 0, langs: [], values: {}, buttons: false },
});

function show(data: GuestsPageData) {
  render(
    <UiProvider locale="he">
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>
          <LegalNoticesProvider active={false}>
            <GuestsScreen data={data} />
          </LegalNoticesProvider>
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
const chip = (f: string) => document.querySelector<HTMLButtonElement>(`[data-filter="${f}"]`)!;
const toolbar = () => screen.queryByTestId('guests-selection');
const phoneSelectAll = () =>
  within(screen.getByTestId('guests-select-all')).getByRole('checkbox') as HTMLInputElement;

let fetch: ReturnType<typeof vi.fn>;
beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  fetch = vi.fn(
    async () => ({ ok: true, status: 200, json: async () => ({ ok: true, updated: 1 }) }) as Response,
  );
  vi.stubGlobal('fetch', fetch);
  refresh.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const LIST = [
  guest('a', 'דנה לוי'),
  guest('b', 'רון שחר'),
  guest('c', 'מיכל אברהם', { response: coming('r-c') }),
];

describe('the selection is of the guests the list shows', () => {
  it('a filter that hides the selected guests takes them out of the bar, and a bulk action never reaches them', async () => {
    show(page(LIST));
    fireEvent.click(chip('noReply'));
    fireEvent.click(phoneSelectAll());
    expect(toolbar()?.getAttribute('aria-label')).toBe(fmt(g.actions.selected.other, { n: '2' }));

    // "coming" shows only מיכל, who isn't selected: no bar, nothing to act on
    fireEvent.click(chip('attending'));
    expect(toolbar()).toBeNull();

    // the search narrows "no reply" to דנה: the bar counts her alone, and marks her alone as sent
    fireEvent.click(chip('noReply'));
    fireEvent.change(screen.getByRole('textbox', { name: g.search }), { target: { value: 'דנה' } });
    const bar = toolbar()!;
    expect(bar.getAttribute('aria-label')).toBe(g.actions.selected.one);
    fireEvent.click(within(bar).getByRole('button', { name: g.actions.markSent }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/invitations/inv-1/guests/sent');
    expect(JSON.parse(String(init.body))).toEqual({ ids: ['a'], sent: true });
  });

  it('the delete confirm counts only the guests shown', () => {
    show(page(LIST));
    fireEvent.click(phoneSelectAll());
    expect(toolbar()?.getAttribute('aria-label')).toBe(fmt(g.actions.selected.other, { n: '3' }));
    fireEvent.click(chip('noReply'));
    fireEvent.click(within(toolbar()!).getByRole('button', { name: g.actions.delete }));
    expect(screen.getByRole('dialog').textContent).toContain(fmt(g.confirmDelete.title.other, { n: '2' }));
  });
});

describe('deleting guests who already answered', () => {
  const askDelete = () => {
    show(page(LIST));
    fireEvent.click(phoneSelectAll());
    fireEvent.click(within(toolbar()!).getByRole('button', { name: g.actions.delete }));
    return within(screen.getByRole('dialog'));
  };
  const sent = () => {
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect([url, init.method]).toEqual(['/api/invitations/inv-1/guests', 'DELETE']);
    return JSON.parse(String(init.body));
  };

  it('the answers go too, and the dialog says how many', async () => {
    const dialog = askDelete();
    const box = dialog.getByRole('checkbox', { name: g.confirmDelete.replies.one }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(dialog.queryByRole('status')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: g.confirmDelete.confirm }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(sent()).toEqual({ ids: ['a', 'b', 'c'], replies: true });
  });

  it('the host can keep them, and is told that those people are still counted', async () => {
    const dialog = askDelete();
    fireEvent.click(dialog.getByRole('checkbox'));
    const r = LIST[2]!.response!;
    expect(dialog.getByRole('status').textContent).toBe(
      fmt(g.confirmDelete.repliesKept.other, { n: String(r.adults + r.children) }),
    );
    fireEvent.click(dialog.getByRole('button', { name: g.confirmDelete.confirm }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(sent()).toEqual({ ids: ['a', 'b', 'c'] });
  });

  it('a slow connection: a second press asks nothing more, and after a failure it can be tried again', async () => {
    let answer!: (r: Response) => void;
    fetch.mockImplementationOnce(() => new Promise<Response>((r) => (answer = r)));
    const dialog = askDelete();
    const button = () => dialog.getByRole('button', { name: g.confirmDelete.confirm }) as HTMLButtonElement;
    fireEvent.click(button());
    fireEvent.click(button());
    await settle();
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => answer({ ok: false, status: 503, json: async () => ({}) } as Response));
    // still open, with the same choice
    await waitFor(() => expect(button().disabled).toBe(false));
    expect((dialog.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(button());
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  });

  it('nobody answered: nothing to choose', async () => {
    show(page(LIST));
    fireEvent.click(chip('noReply'));
    fireEvent.click(phoneSelectAll());
    fireEvent.click(within(toolbar()!).getByRole('button', { name: g.actions.delete }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByRole('checkbox')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: g.confirmDelete.confirm }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(sent()).toEqual({ ids: ['a', 'b'] });
  });
});

describe('phones: selecting everyone shown, and the bar', () => {
  it('the card list has its own "select all": it selects every guest shown, and again clears them', () => {
    show(page(LIST));
    fireEvent.click(chip('notSent'));
    const all = phoneSelectAll();
    expect(all.checked).toBe(false);
    fireEvent.click(all);
    expect(all.checked).toBe(true);
    // מיכל answered through her link: the invitation reached her, she isn't "not sent"
    expect(toolbar()?.getAttribute('aria-label')).toBe(fmt(g.actions.selected.other, { n: '2' }));
    fireEvent.click(all);
    expect(toolbar()).toBeNull();
  });

  it('selecting the last guest: the actions stay in sight (sticky), not a strip atop the list', () => {
    show(page(LIST));
    const last = screen.getAllByRole('checkbox', {
      name: fmt(g.actions.selectGuest, { name: 'מיכל אברהם' }),
    });
    fireEvent.click(last[last.length - 1]!);
    const bar = toolbar()!;
    expect(bar.className).toMatch(/\bsticky\b/);
    expect(within(bar).getByRole('button', { name: g.actions.markSent })).toBeTruthy();
    expect(within(bar).getByRole('button', { name: g.actions.clearSelection })).toBeTruthy();
    // after the list, where the selected guest is: not above it, scrolled away
    const list = screen.getByRole('list', { name: g.title });
    expect(list.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('keyboard and screen readers', () => {
  it('the filters are one tab stop, and the arrows move between them (and choose)', () => {
    show(page(LIST));
    const stops = screen
      .getAllByRole('radio')
      .filter((r) => r.closest('[data-testid="guest-filters"]') && r.tabIndex === 0);
    expect(stops).toEqual([chip('all')]);
    chip('all').focus();
    fireEvent.keyDown(chip('all'), { key: 'ArrowDown' });
    const next = document.activeElement as HTMLElement;
    expect(next).not.toBe(chip('all'));
    expect(next.getAttribute('aria-checked')).toBe('true');
    expect(next.tabIndex).toBe(0);
    expect(chip('all').tabIndex).toBe(-1);
  });

  it("each row's icon buttons are named after the guest", () => {
    show(page(LIST));
    for (const name of ['דנה לוי', 'רון שחר']) {
      expect(
        screen.getAllByRole('button', { name: fmt(g.actions.copyLinkOf, { name }) }).length,
      ).toBeGreaterThan(0);
      expect(screen.getAllByRole('button', { name: fmt(g.actions.moreOf, { name }) }).length).toBeGreaterThan(
        0,
      );
    }
  });

  it("a dialog opened from a row's ⋯ (edit) gives the focus back to that ⋯", async () => {
    show(page(LIST));
    const more = screen.getAllByRole('button', { name: fmt(g.actions.moreOf, { name: 'רון שחר' }) })[0]!;
    more.focus();
    fireEvent.pointerDown(more, { button: 0 });
    const edit = await screen.findByRole('menuitem', { name: g.actions.edit });
    edit.focus();
    fireEvent.click(edit);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    await settle();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(document.activeElement).toBe(more);
  });
});

describe('the attendance dialog', () => {
  const answerOf = (name: string) =>
    screen.getAllByRole('button', { name: fmt(g.answer.edit, { name }) })[0]!;

  it('mounted as it opens and gone as it closes: the focus goes back to the attendance cell (m43-d0)', async () => {
    show(page(LIST));
    const cell = answerOf('רון שחר');
    cell.focus();
    fireEvent.click(cell);
    await waitFor(() => expect(screen.getByTestId('answer-dialog')).toBeTruthy());
    await settle();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('answer-dialog')).toBeNull());
    await settle();
    expect(document.activeElement).toBe(cell);
  });

  it('the guest answered meanwhile: the refusal closes the dialog and the list refreshes', async () => {
    fetch.mockImplementation(
      async () => ({ ok: false, status: 409, json: async () => ({ code: 'guest_reply' }) }) as Response,
    );
    show(page(LIST));
    fireEvent.click(answerOf('דנה לוי'));
    fireEvent.click(screen.getByRole('radio', { name: g.answer.declined }));
    fireEvent.click(screen.getByTestId('answer-save'));
    await waitFor(() => expect(screen.queryByTestId('answer-dialog')).toBeNull());
    expect(await screen.findByText(g.answer.guestReply)).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it('"not coming" or fewer: a warning when the guest filled in names or food, none when they did not', () => {
    const reply = (details: number) => ({
      id: 'r-c',
      name: 'מיכל אברהם',
      phone: null,
      attending: true,
      adults: 2,
      children: 0,
      guestId: 'c',
      createdAt: '2026-12-02T10:00:00Z',
      details,
    });
    show(page(LIST, [reply(2)]));
    fireEvent.click(answerOf('מיכל אברהם'));
    expect(screen.queryByTestId('answer-drops-details')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: g.answer.declined }));
    expect(screen.getByTestId('answer-drops-details').textContent).toBe(g.answer.dropsDetails);
    fireEvent.click(screen.getByRole('radio', { name: g.answer.coming }));
    expect(screen.queryByTestId('answer-drops-details')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: he.seating.inspector.fewer }));
    expect(screen.getByTestId('answer-drops-details').textContent).toBe(g.answer.dropsSomeDetails);
    cleanup();

    show(page(LIST, [reply(0)]));
    fireEvent.click(answerOf('מיכל אברהם'));
    fireEvent.click(screen.getByRole('radio', { name: g.answer.declined }));
    expect(screen.queryByTestId('answer-drops-details')).toBeNull();
  });
});

// An event in the archive (r22-n0): the guest list says so — not "not published yet" with the way to the
// editor — and offers the way back; a draft still says it isn't published.
describe('an event in the archive', () => {
  it('says it is archived, with the way back to its home (where it is brought back)', () => {
    show({ ...page(LIST), published: false, archived: true });
    expect(screen.queryByText(g.notPublished)).toBeNull();
    expect(screen.getByText(g.archived)).toBeTruthy();
    const back = screen.getByRole('link', { name: g.restore });
    expect(back.getAttribute('href')).toBe('/app/invitations/inv-1');
    expect(screen.queryByRole('link', { name: g.publish })).toBeNull();
  });

  it('a draft still says it is not published yet, with the way to the editor', () => {
    show({ ...page(LIST), published: false });
    expect(screen.getByText(g.notPublished)).toBeTruthy();
    expect(screen.getByRole('link', { name: g.publish }).getAttribute('href')).toBe(
      '/app/invitations/inv-1/edit',
    );
    expect(screen.queryByText(g.archived)).toBeNull();
  });
});

describe('the line under a queued guest', () => {
  it('a message WhatsApp held back says it is tried again in about a day; a busy line, in minutes', () => {
    const later = '2026-12-19T18:00:00Z';
    show(
      page([
        guest('held', 'יוסי כהן', {
          sendStatus: 'queued',
          retryAt: later,
          sendError: '131049 healthy ecosystem',
        }),
        guest('busy', 'עומס', { sendStatus: 'queued', retryAt: later, sendError: '130429 rate limit hit' }),
      ]),
    );
    const detail = (name: string) =>
      document.querySelector(`[data-guest-row="${name}"]:not([hidden])`)?.querySelector('[data-guest-detail]')
        ?.textContent;
    expect(detail('held')).toBe(g.reach.heldRetry);
    expect(detail('busy')).toBe(g.reach.retry);
  });
});
