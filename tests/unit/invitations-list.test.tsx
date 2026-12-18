// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import type { InvitationSummary } from '@/features/invitations/server/host-db';
import { fmt } from '@/lib/i18n/app';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The host's events list (council #15, #16, #22): each card's ⋯ is named after its event, the path's
// counter reads right for a single step, a copy says it is one, a list with only archived events
// doesn't call itself empty, and the archive confirm gives the focus back to the ⋯ it came from.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/app/invitations',
}));
// not what is tested here: the help bubble and the demo video
vi.mock('@/features/invitations/app/HelpFor', () => ({ HelpFor: () => null }));
vi.mock('@/features/site/DemoVideo.client', () => ({ DemoVideo: () => null }));

const { InvitationsList, isCopySlug } = await import('@/features/invitations/app/list/InvitationsList');
const t = dictFor('he');

const item = (over: Partial<InvitationSummary> = {}): InvitationSummary => ({
  id: 'inv-1',
  slug: 'noa-and-itay',
  status: 'draft',
  templateId: 'sahar-bordeaux',
  eventType: 'wedding',
  hosts: { primary: { he: 'נועה' }, secondary: { he: 'איתי' }, joiner: null } as never,
  date: '2027-06-17',
  locales: ['he'],
  defaultLocale: 'he',
  palette: null,
  monogram: null,
  sealColor: null,
  version: 0,
  unpublishedChanges: false,
  publishedAt: null,
  updatedAt: '2026-12-13T10:00:00Z',
  responses: 0,
  attending: 0,
  guests: 0,
  sent: 0,
  ...over,
});

function show(items: InvitationSummary[], props: Partial<Parameters<typeof InvitationsList>[0]> = {}) {
  return render(
    <UiProvider locale="he">
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>
          <InvitationsList items={items} name={null} {...props} />
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

describe('the events list', () => {
  it('names each card’s ⋯ after its event', () => {
    show([
      item(),
      item({
        id: 'inv-2',
        slug: 'dana-and-roy',
        hosts: { primary: { he: 'דנה' }, secondary: { he: 'רועי' } } as never,
      }),
    ]);
    expect(screen.getByRole('button', { name: fmt(t.list.moreFor, { name: 'נועה & איתי' }) })).toBeTruthy();
    expect(screen.getByRole('button', { name: fmt(t.list.moreFor, { name: 'דנה & רועי' }) })).toBeTruthy();
  });

  it('counts a path of one step in the singular', () => {
    show([item()], { tools: { 'inv-1': ['plan'] } });
    const path = screen.getByTestId('card-path');
    expect(path.textContent).toContain('0 מתוך שלב אחד');
    expect(path.textContent).not.toContain('שלבים');
  });

  it('tells a copy by the address the database gives it', () => {
    for (const slug of ['noa-and-itay-copy', 'noa-and-itay-copy-2', 'noa-and-itay-copy-a3f9', 'x-copy-copy'])
      expect(isCopySlug(slug), slug).toBe(true);
    for (const slug of ['noa-and-itay', 'copycat-party', 'noa-copyright', 'noa-and-itay-2'])
      expect(isCopySlug(slug), slug).toBe(false);
  });

  it('marks a copy (its address ends in -copy) and leaves the original as it is', () => {
    show([item({ id: 'copy', slug: 'noa-and-itay-copy' }), item()]);
    const [copy, original] = screen.getAllByTestId('event-card');
    expect(within(copy!).getByText(t.list.copy)).toBeTruthy();
    expect(within(original!).queryByText(t.list.copy)).toBeNull();
  });

  it('with only archived events, it doesn’t say there are no invitations', () => {
    show([item({ status: 'archived' })]);
    expect(screen.queryByText(t.list.summaryEmpty)).toBeNull();
    expect(screen.queryByText(t.list.emptyTitle)).toBeNull();
    expect(screen.getByText(t.list.summaryNoActive)).toBeTruthy();
    expect(screen.getByText(t.list.emptyTitleNoActive)).toBeTruthy();
    // and in the archive's own view
    fireEvent.click(screen.getByRole('button', { name: /ארכיון/ }));
    expect(screen.queryByText(t.list.summaryEmpty)).toBeNull();
  });

  it('the archive confirm gives the focus back to the card’s ⋯ (the menu item is gone by then)', async () => {
    show([item(), item({ id: 'inv-2', slug: 'dana-and-roy' })]);
    const more = screen.getAllByRole('button', { name: new RegExp(`^${t.common.more}`) })[1]!;
    more.focus();
    fireEvent.keyDown(more, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: t.list.menu.archive }));
    await screen.findByRole('dialog');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(more));
  });

  it('duplicating past the plan’s events: closing the limit gives the focus back to the ⋯ (r22-n1)', async () => {
    // the ⋯ is disabled while the copy is asked for: the menu can't give it the focus back meanwhile
    let answer = (_: Response) => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((r) => (answer = r))),
    );
    try {
      show([item(), item({ id: 'inv-2', slug: 'dana-and-roy' })]);
      const more = screen.getAllByRole('button', { name: new RegExp(`^${t.common.more}`) })[1]!;
      more.focus();
      fireEvent.keyDown(more, { key: 'Enter' });
      const copy = await screen.findByRole('menuitem', { name: t.list.menu.duplicate });
      copy.focus();
      fireEvent.click(copy);
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      await act(() => new Promise((r) => setTimeout(r, 0)));
      expect(document.activeElement).not.toBe(more);
      await act(async () =>
        answer(new Response(JSON.stringify({ ok: false, code: 'plan_limit', limit: 1 }), { status: 402 })),
      );
      const dialog = await screen.findByRole('dialog');
      await act(() => new Promise((r) => setTimeout(r, 0)));
      fireEvent.keyDown(dialog, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(more));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('duplicating: once the copy is made, the focus is back on the ⋯ it came from (r99-n0)', async () => {
    let answer = (_: Response) => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((r) => (answer = r))),
    );
    try {
      show([item(), item({ id: 'inv-2', slug: 'dana-and-roy' })]);
      const more = screen.getAllByRole('button', { name: new RegExp(`^${t.common.more}`) })[1]!;
      more.focus();
      fireEvent.keyDown(more, { key: 'Enter' });
      const copy = await screen.findByRole('menuitem', { name: t.list.menu.duplicate });
      copy.focus();
      fireEvent.click(copy);
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      await act(() => new Promise((r) => setTimeout(r, 0)));
      // disabled while the copy is asked for: the focus is nowhere
      expect(document.activeElement).toBe(document.body);
      await act(async () =>
        answer(new Response(JSON.stringify({ ok: true, slug: 'dana-and-roy-copy' }), { status: 200 })),
      );
      await waitFor(() => expect(document.activeElement).toBe(more));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
