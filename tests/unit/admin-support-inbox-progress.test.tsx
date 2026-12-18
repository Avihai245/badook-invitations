// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HintProvider } from '@/components/app/Hint';
import type { AdminSupportList, AdminTicketItem, InboxQuery } from '@/features/support/tickets/types';

// The console's support inbox (council r100-n0): a click on a row's body (not the subject link) and a
// filter's change moved by a bare router.push, so on a slow line nothing showed the click was heard
// for seconds, and a select even showed its old value meanwhile. Both now start the top bar, and the
// filter shows its pick at once.

const push = vi.fn();
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push }),
  usePathname: () => '/app/admin/support',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/live/client', () => ({ useLiveRefresh: () => 'live' }));

const { AdminUiProvider } = await import('@/features/admin/ui/AdminUi.client');
const { SupportInbox } = await import('@/features/support/tickets/admin/SupportInbox.client');

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const ITEM: AdminTicketItem = {
  id: 't-1',
  number: 41,
  subject: 'לא מצליחה לשלוח',
  category: 'support',
  status: 'open',
  priority: 'normal',
  source: 'app',
  locale: 'he',
  createdAt: '2026-12-17T10:00:00Z',
  lastActivityAt: '2026-12-17T10:00:00Z',
  lastCustomerAt: '2026-12-17T10:00:00Z',
  lastTeamAt: null,
  closedAt: null,
  waitingSince: '2026-12-17T10:00:00Z',
  customer: { kind: 'account', userId: 'u-1', name: 'דנה', email: 'd***@example.com' },
  assignee: null,
} as AdminTicketItem;
const LIST: AdminSupportList = { items: [ITEM], counts: { open: 1, waiting: 0, closed: 0, all: 1 }, total: 1 };
const QUERY: InboxQuery = { status: 'open', scope: 'all', category: null, priority: null, q: '', page: 1 };

let starts = 0;
const onStart = () => starts++;
beforeEach(() => {
  starts = 0;
  push.mockClear();
  window.history.replaceState(null, '', '/app/admin/support');
  window.addEventListener('badook:nav-start', onStart);
});
afterEach(() => {
  window.removeEventListener('badook:nav-start', onStart);
  cleanup();
});

function show() {
  return render(
    <AdminUiProvider
      locale="he"
      staff={{ email: 's@example.com', role: 'owner', permissions: ['support.view'] }}
      realtime={null}
    >
      <HintProvider>
        <SupportInbox query={QUERY} list={LIST} summary={null} replyTime={null} />
      </HintProvider>
    </AdminUiProvider>,
  );
}

describe('the support inbox moves with the top bar', () => {
  it('a click on a row body opens the ticket and starts the bar', () => {
    show();
    const cell = screen.getAllByTestId('inbox-row')[0]!.querySelectorAll('td')[1]!;
    act(() => fireEvent.click(cell));
    expect(push).toHaveBeenCalledWith('/app/admin/support/t-1');
    expect(starts).toBe(1);
  });

  it('a filter starts the bar and shows its pick at once', () => {
    show();
    const select = screen.getByTestId('inbox-category') as HTMLSelectElement;
    const value = Array.from(select.options).find((o) => o.value)!.value;
    act(() => fireEvent.change(select, { target: { value } }));
    expect(push).toHaveBeenCalledWith(`/app/admin/support?category=${value}`);
    expect(starts).toBe(1);
    expect(select.value).toBe(value);
  });
});
