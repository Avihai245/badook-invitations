// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HintProvider, ToastProvider } from '@/components/app';
import { readDraft, saveDraft, type StartDraft } from '@/features/invitations/app/onboarding/answers';
import { SUPPORT_OPEN } from '@/features/support/open';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// "New event" (the start wizard): its screens are steps of the browser's history (Back and Forward move
// between them, a fresh screen on a later step gets this tab's answers back), the package's limit is said
// with the way to the plans, a past date is refused, the first field to fix gets the focus, and the
// event types are one radio group the arrows move through.

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
// Next's router: useSearchParams follows the address, as its patched history makes it do
vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (cb: () => void) => {
    window.addEventListener('popstate', cb);
    window.addEventListener('locationchange', cb);
    return () => {
      window.removeEventListener('popstate', cb);
      window.removeEventListener('locationchange', cb);
    };
  };
  return {
    useRouter: () => ({ push: nav.push }),
    useSearchParams: () =>
      new URLSearchParams(
        useSyncExternalStore(
          subscribe,
          () => window.location.search,
          () => '',
        ),
      ),
  };
});
vi.mock('@/features/site/DemoVideo.client', () => ({ DemoVideo: () => null }));
vi.mock('@/features/analytics/track', () => ({ track: vi.fn() }));

const { StartWizard } = await import('@/features/invitations/app/onboarding/StartWizard');

const t = dictFor('he');
const S = t.start;
const U = t.billing.upgrade;

beforeAll(() => {
  for (const m of ['pushState', 'replaceState'] as const) {
    const original = window.history[m].bind(window.history);
    window.history[m] = (...args: Parameters<History['pushState']>) => {
      original(...args);
      window.dispatchEvent(new Event('locationchange'));
    };
  }
});

const fetchMock = vi.fn();
beforeEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/app/invitations/new');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show() {
  return render(
    <UiProvider locale="he">
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>
          <StartWizard />
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const onScreen = (text: string) => waitFor(() => expect(title()).toBe(text));
const nameField = () => screen.getByLabelText(/^שם 1/) as HTMLInputElement;
const inAYear = `${new Date().getFullYear() + 1}-06-01`;

/** A wedding's answers as kept in this tab: no invitation (seating only), its details filled. */
function keep(over: Partial<StartDraft> = {}) {
  saveDraft({
    eventType: 'wedding',
    tools: ['seating'],
    names: { primary: 'דנה', secondary: 'רון', parents: '' },
    date: inAYear,
    guests: '120',
    budget: '',
    ...over,
  });
}

/** Through the screens to the last: a wedding with no invitation (seating only), its details filled. */
async function walkToDetails({ name = 'דנה', date = inAYear } = {}) {
  show();
  fireEvent.click(screen.getByRole('radio', { name: t.eventTypes.wedding }));
  await onScreen(S.needs.title);
  fireEvent.click(document.querySelector('[data-tool="invite"]')!);
  fireEvent.click(document.querySelector('[data-tool="seating"]')!);
  fireEvent.click(screen.getByRole('button', { name: S.next }));
  await onScreen(S.details.title);
  fireEvent.change(nameField(), { target: { value: name } });
  fireEvent.change(screen.getByLabelText(/^שם 2/), { target: { value: name && 'רון' } });
  fireEvent.change(document.querySelector('input[type="date"]')!, { target: { value: date } });
}

describe('the start wizard', () => {
  it('Back and Forward move between its screens, and the answers stay', async () => {
    show();
    fireEvent.click(screen.getByRole('radio', { name: t.eventTypes.wedding }));
    await onScreen(S.needs.title);
    expect(window.location.search).toBe('?step=2');
    fireEvent.click(screen.getByRole('button', { name: S.next }));
    await onScreen(S.details.title);
    expect(window.location.search).toBe('?step=3');
    fireEvent.change(nameField(), { target: { value: 'רון' } });

    window.history.back();
    await onScreen(S.needs.title);
    expect(window.location.search).toBe('?step=2');
    window.history.forward();
    await onScreen(S.details.title);
    expect(nameField().value).toBe('רון');

    // the wizard's own Back is the browser's step back (Forward still leads on)
    fireEvent.click(screen.getByRole('button', { name: S.back }));
    await onScreen(S.needs.title);
    window.history.back();
    await onScreen(S.type.title);
    expect(window.location.search).toBe('');
    expect(screen.getByRole('radio', { name: t.eventTypes.wedding }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('a screen opened afresh on a later step gets this tab’s answers back, or starts at the first', async () => {
    keep();
    window.history.replaceState(null, '', '/app/invitations/new?step=3');
    show();
    await onScreen(S.details.title);
    expect(nameField().value).toBe('דנה');
    cleanup();

    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/app/invitations/new?step=3');
    show();
    await waitFor(() => expect(window.location.search).toBe(''));
    expect(title()).toBe(S.type.title);
  });

  it('a package with no room for another event says so, with the way to the plans', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ok: false, code: 'plan_limit', limit: 1 }), { status: 402 }),
    );
    await walkToDetails();
    fireEvent.click(screen.getByRole('button', { name: S.needs.cta }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(U.planLimitTitle)).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: U.cta }).getAttribute('href')).toBe('/app/billing');
    expect(fetchMock).toHaveBeenCalledWith('/api/invitations', expect.anything());
    expect(screen.queryByText(S.needs.error)).toBeNull();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('closing the package’s limit gives the focus back to "let’s go", though it lost it while it waited', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ok: false, code: 'plan_limit', limit: 1 }), { status: 402 }),
    );
    await walkToDetails();
    const go = screen.getByRole('button', { name: S.needs.cta });
    fireEvent.pointerDown(go);
    go.focus();
    // disabled while the event is made: the browser takes the focus from it (r17-n0)
    go.blur();
    fireEvent.click(go);
    const dialog = await screen.findByRole('dialog');
    await act(() => new Promise((r) => setTimeout(r, 0)));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: S.needs.cta })),
    );
  });

  it('has a help button of its own, on every screen (the floating one steps aside: m17-d0)', async () => {
    const asked = vi.fn();
    window.addEventListener(SUPPORT_OPEN, asked);
    show();
    fireEvent.click(screen.getByRole('button', { name: t.support.launcher }));
    expect(asked).toHaveBeenCalledTimes(1);
    expect((asked.mock.calls[0]![0] as CustomEvent).detail).toEqual({ tab: 'guide' });
    fireEvent.click(screen.getByRole('radio', { name: t.eventTypes.wedding }));
    await onScreen(S.needs.title);
    // next to Back, before the main button
    const footer = screen.getByRole('button', { name: S.next }).closest('footer')!;
    expect(within(footer).getByRole('button', { name: t.support.launcher })).toBeTruthy();
    expect(screen.getByTestId('start-wizard').hasAttribute('data-fullscreen')).toBe(true);
    window.removeEventListener(SUPPORT_OPEN, asked);
  });

  it('refuses a date that has passed, and the date gets the focus', async () => {
    await walkToDetails({ date: '2020-01-01' });
    fireEvent.click(screen.getByRole('button', { name: S.needs.cta }));
    expect(await screen.findByText(S.details.datePast)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    await waitFor(() => expect((document.activeElement as HTMLInputElement | null)?.type).toBe('date'));
  });

  it('gives the focus to the first field to fix', async () => {
    await walkToDetails({ name: '' });
    fireEvent.click(screen.getByRole('button', { name: S.needs.cta }));
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    expect(nameField().getAttribute('aria-invalid')).toBe('true');
  });

  it('the event types are one Tab stop, and the arrows move the choice without leaving the screen', async () => {
    show();
    const radios = screen.getAllByRole('radio');
    expect(radios.filter((r) => r.tabIndex === 0)).toEqual([radios[0]]);
    radios[0]!.focus();
    fireEvent.keyDown(radios[0]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(radios[1]);
    expect(radios[1]!.getAttribute('aria-checked')).toBe('true');
    expect(radios.filter((r) => r.tabIndex === 0)).toEqual([radios[1]]);
    expect(title()).toBe(S.type.title);
    expect(window.location.search).toBe('');
  });

  it('keeps only answers it can read', () => {
    window.sessionStorage.setItem('badook:start-draft', JSON.stringify({ eventType: 'party', tools: [] }));
    expect(readDraft()).toBeNull();
    window.sessionStorage.setItem(
      'badook:start-draft',
      JSON.stringify({ eventType: 'brit', tools: ['plan', 'x'], names: { primary: 3 }, date: '2031-01-01' }),
    );
    expect(readDraft()).toEqual({
      eventType: 'brit',
      tools: ['plan'],
      names: { primary: '', secondary: '', parents: '' },
      date: '2031-01-01',
      time: '',
      guests: '',
      budget: '',
    });
  });
});

describe('a plan with the invitation alone (the free one)', () => {
  const free = () =>
    render(
      <UiProvider locale="he">
        <ToastProvider label="t" viewportLabel="t" closeLabel="x">
          <HintProvider>
            <StartWizard locked={['plan', 'seating']} inviteOnly />
          </HintProvider>
        </ToastProvider>
      </UiProvider>,
    );
  const heading = () => screen.getByRole('heading', { level: 1 }).textContent;

  it('goes from the kind of event to the details: two screens, and Back returns to the first', async () => {
    free();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuemax')).toBe('2');
    fireEvent.click(document.querySelector('[data-type="birthday"]')!);
    await waitFor(() => expect(heading()).toBe(S.details.title));
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('2');
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: S.back }));
    await waitFor(() => expect(heading()).toBe(S.type.title));
  });

  it('an address or a draft from the longer wizard still lands on the details, with the invitation', async () => {
    saveDraft({
      eventType: 'birthday',
      tools: ['day'],
      names: { primary: 'דנה', secondary: '', parents: '' },
      date: '',
      guests: '',
      budget: '',
    });
    window.history.replaceState(null, '', '/app/invitations/new?step=2');
    free();
    await waitFor(() => expect(heading()).toBe(S.details.title));
    await waitFor(() => expect(readDraft()?.tools).toEqual(['invite']));
    // opened here, not reached from the first screen: Back still leads to it
    fireEvent.click(screen.getByRole('button', { name: S.back }));
    await waitFor(() => expect(heading()).toBe(S.type.title));
  });
});
