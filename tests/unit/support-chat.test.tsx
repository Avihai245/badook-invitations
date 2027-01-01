// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import { LegalNoticesProvider } from '@/features/legal/notices/flag.client';
import { openSupport } from '@/features/support/open';
import { SupportChat } from '@/features/support/SupportChat.client';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The help panel's chat in the browser: a new conversation started while an answer is written, a reload
// in the middle of an answer, the links in its answers, the editor's round button and the team's tab
// when the bottom bar's "Help" tells of a new answer.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
const nav = vi.hoisted(() => ({ path: '/app/invitations' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => nav.path,
}));
// the guide's own words are not what is tested here
vi.mock('@/features/guide/GuidePanel', () => ({ default: () => <div data-testid="guide-stub" /> }));
// the bottom bar's module also holds the account menu, with its server actions
vi.mock('@/app/(site)/(auth)/actions', () => ({ signOut: vi.fn() }));
vi.mock('@/app/(site)/ui-locale', () => ({ setUiLocale: vi.fn() }));
vi.mock('@/features/agent/client/store', () => ({ purgeThreads: vi.fn() }));

const { MobileTabBar, UserMenu } = await import('@/app/(site)/app/(shell)/ShellNav.client');

const t = dictFor('he');
const s = t.support;
const STORE = 'badook:support';

function show(ui: ReactNode) {
  return render(
    <UiProvider locale="he">
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>
          <LegalNoticesProvider active={false}>{ui}</LegalNoticesProvider>
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

/** An answer the test writes piece by piece; stopping the request breaks the stream, as a browser does. */
function streamingAnswer() {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
        init?.signal?.addEventListener('abort', () => c.error(new DOMException('Aborted', 'AbortError')));
      },
    });
    return { ok: true, body, headers: new Headers() } as unknown as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return {
    fetchMock,
    write: async (text: string) => {
      await act(async () => {
        controller!.enqueue(encoder.encode(text));
        await new Promise((r) => setTimeout(r, 0));
      });
    },
    end: async () => {
      await act(async () => {
        controller!.close();
        await new Promise((r) => setTimeout(r, 0));
      });
    },
  };
}

/** A whole answer at once. */
function answer(text: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(text)),
  );
}

async function ask(question: string) {
  const input = screen.getByTestId('support-input');
  fireEvent.change(input, { target: { value: question } });
  await act(async () => {
    fireEvent.click(screen.getByTestId('support-send'));
    await new Promise((r) => setTimeout(r, 0));
  });
}

const log = () => screen.getByRole('log');
const stored = () => JSON.parse(window.sessionStorage.getItem(STORE) ?? 'null') as unknown;

beforeEach(() => {
  nav.path = '/app/invitations';
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe('the conversation', () => {
  it('"new conversation" while an answer is written starts clean: nothing of that answer is shown or kept', async () => {
    const stream = streamingAnswer();
    show(<SupportChat />);
    act(() => openSupport());
    await ask('תשובה ארוכה בבקשה');
    await stream.write('זו שורה מספר 1 בתשובה ארוכה. זו שורה');
    expect(log().textContent).toContain('זו שורה מספר 1');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: s.newChat }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(log().textContent).not.toContain('זו שורה מספר 1');
    expect(screen.queryByText(s.stopped)).toBeNull();
    // the greeting and this screen's three suggestions, as in a conversation never started
    for (const q of s.suggestions.general.slice(0, 3))
      expect(screen.getByRole('button', { name: q })).toBeTruthy();
    expect(screen.queryByRole('button', { name: s.newChat })).toBeNull();
    expect(stored()).toBeNull();

    // and the next question is answered as usual
    answer('תשובה חדשה.');
    await ask('שאלה חדשה');
    await waitFor(() => expect(log().textContent).toContain('תשובה חדשה.'));
    expect(stored()).toEqual([
      { role: 'user', content: 'שאלה חדשה' },
      { role: 'assistant', content: 'תשובה חדשה.' },
    ]);
  });

  it('a reload in the middle of an answer keeps the question, with the half answer marked as stopped', async () => {
    const stream = streamingAnswer();
    const first = show(<SupportChat />);
    act(() => openSupport());
    await ask('עוד תשובה ארוכה');
    // the question is kept from the moment it is sent
    expect(stored()).toEqual([
      { role: 'user', content: 'עוד תשובה ארוכה' },
      { role: 'assistant', content: '', state: 'streaming' },
    ]);
    await stream.write('זו שורה מספר 1.');
    expect(stored()).toEqual([
      { role: 'user', content: 'עוד תשובה ארוכה' },
      { role: 'assistant', content: 'זו שורה מספר 1.', state: 'streaming' },
    ]);

    // the page goes away mid-answer and comes back
    first.unmount();
    show(<SupportChat />);
    act(() => openSupport());
    expect(within(log()).getByText('עוד תשובה ארוכה')).toBeTruthy();
    expect(log().textContent).toContain('זו שורה מספר 1.');
    expect(screen.getByText(s.stopped)).toBeTruthy();
  });

  it('the stop button still keeps the half answer, marked as stopped', async () => {
    const stream = streamingAnswer();
    show(<SupportChat />);
    act(() => openSupport());
    await ask('תשובה ארוכה');
    await stream.write('חצי תשובה');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: s.stop }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(log().textContent).toContain('חצי תשובה');
    expect(screen.getByText(s.stopped)).toBeTruthy();
    expect(stored()).toEqual([
      { role: 'user', content: 'תשובה ארוכה' },
      { role: 'assistant', content: 'חצי תשובה', state: 'stopped' },
    ]);
  });
});

describe('links in an answer', () => {
  it('a full address of this site is shown under the page’s name, never as the address', async () => {
    answer(`סליחה, לא הצלחתי לענות כרגע. כתבו לנו: ${window.location.origin}/contact`);
    show(<SupportChat />);
    act(() => openSupport());
    await ask('נפילה');
    const link = await within(log()).findByRole('link', { name: 'טופס יצירת קשר' });
    expect(link.getAttribute('href')).toBe('/contact');
    expect(log().textContent).not.toContain('http');
  });

  it('the server’s own failure answer names the contact form', async () => {
    answer('סליחה, לא הצלחתי לענות כרגע. נסו שוב בעוד רגע, או כתבו לנו ב[טופס יצירת הקשר](/contact).');
    show(<SupportChat />);
    act(() => openSupport());
    await ask('נפילה');
    const link = await within(log()).findByRole('link', { name: 'טופס יצירת הקשר' });
    expect(link.getAttribute('href')).toBe('/contact');
    expect(log().textContent).toContain('או כתבו לנו בטופס יצירת הקשר.');
  });

  it('another site’s address stays plain text', async () => {
    answer('ראו https://example.org/contact');
    show(<SupportChat />);
    act(() => openSupport());
    await ask('שאלה');
    await waitFor(() => expect(log().textContent).toContain('https://example.org/contact'));
    expect(within(log()).queryByRole('link')).toBeNull();
  });
});

describe('the chat and the guides', () => {
  const reply = (headers: Record<string, string>) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('כך מעלים רשימה.', { headers })),
    );

  it('shows the guide the server found for the question, as a card under the answer', async () => {
    reply({ 'x-badook-guide': `/guides/import-guests ${encodeURIComponent('מעלים רשימת מוזמנים')}` });
    show(<SupportChat />);
    act(() => openSupport());
    await ask('איך מעלים אקסל?');
    const card = await within(log()).findByTestId('support-guide');
    expect(card.getAttribute('href')).toBe('/guides/import-guests');
    expect(card.textContent).toContain('מעלים רשימת מוזמנים');
  });

  it('shows no card for an address that is not one of the guides', async () => {
    reply({ 'x-badook-guide': `https://example.org/guides/import-guests ${encodeURIComponent('מדריך')}` });
    show(<SupportChat />);
    act(() => openSupport());
    await ask('שאלה');
    await waitFor(() => expect(log().textContent).toContain('כך מעלים רשימה.'));
    expect(screen.queryByTestId('support-guide')).toBeNull();
  });

  it('opens with a question brought from the guides’ search, ready and not sent', async () => {
    reply({});
    window.location.hash = `#ask=${encodeURIComponent('איך משנים שיר?')}`;
    show(<SupportChat />);
    await waitFor(() =>
      expect((screen.getByTestId('support-input') as HTMLTextAreaElement).value).toBe('איך משנים שיר?'),
    );
    expect(window.location.hash).toBe('');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('the editor’s round button', () => {
  it('is named for the help panel it opens, and leaves phones and tablets to the editor’s top bar', () => {
    nav.path = '/app/invitations/inv-1/edit';
    show(<SupportChat />);
    const launcher = screen.getByTestId('support-launcher');
    expect(launcher.hasAttribute('data-compact')).toBe(true);
    expect(launcher.getAttribute('aria-label')).toBe(s.launcher);
    expect(launcher.className).toContain('max-lg:hidden');
    fireEvent.click(launcher);
    expect(document.querySelector('[data-help-tab="guide"]')!.getAttribute('aria-selected')).toBe('true');
  });

  it('is the full button with its words everywhere else', () => {
    show(<SupportChat />);
    const launcher = screen.getByTestId('support-launcher');
    expect(launcher.hasAttribute('data-compact')).toBe(false);
    expect(launcher.getAttribute('aria-label')).toBeNull();
    expect(launcher.className).not.toContain('max-lg:hidden');
    expect(launcher.textContent).toContain(s.launcher);
  });
});

describe('the phone’s bottom bar "Help"', () => {
  const unreadText = 'תשובה חדשה אחת מהצוות';

  it('with a new answer from the team (its dot), opens the team’s tab with that answer marked', () => {
    show(
      <>
        <MobileTabBar unread={1} />
        <SupportChat />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: `${t.shell.tabs.help}(${unreadText})` }));
    const tab = document.querySelector('[data-help-tab="contact"]')!;
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(tab.textContent).toContain(unreadText);
    const mine = screen.getByTestId('help-my-tickets');
    expect(mine.getAttribute('href')).toBe('/app/support');
    expect(mine.textContent).toContain(unreadText);
  });

  it('without one, opens the guide and marks nothing', () => {
    show(
      <>
        <MobileTabBar unread={0} />
        <SupportChat />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: t.shell.tabs.help }));
    expect(document.querySelector('[data-help-tab="guide"]')!.getAttribute('aria-selected')).toBe('true');
    const tab = document.querySelector('[data-help-tab="contact"]')!;
    expect(tab.textContent).not.toContain(unreadText);
    fireEvent.click(tab);
    expect(screen.getByTestId('help-my-tickets').textContent).toBe(t.helpCenter.contact.myTickets);
  });
});

describe('opened from the account menu’s "ask the assistant" (m89-d0)', () => {
  it.each(['Escape', 'the close button'])(
    'closing it (%s) gives the focus back to the menu’s button',
    async (how) => {
      globalThis.ResizeObserver ??= class {
        observe() {}
        unobserve() {}
        disconnect() {}
      } as unknown as typeof ResizeObserver;
      show(
        <>
          <UserMenu email="host@example.com" />
          <SupportChat />
        </>,
      );
      const menu = screen.getByTestId('user-menu');
      menu.focus();
      fireEvent.pointerDown(menu, { button: 0 });
      const item = await screen.findByRole('menuitem', { name: t.shell.nav.assistant });
      // the item has the focus as it is chosen (Radix focuses the item under the pointer, or the arrow keys')
      item.focus();
      fireEvent.click(item);
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      await act(() => new Promise((r) => setTimeout(r, 60)));
      if (how === 'Escape') fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
      else fireEvent.click(screen.getByTestId('support-close'));
      await waitFor(() => expect(document.activeElement).toBe(menu));
    },
  );
});
