// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import { partnersHe } from '@/features/admin/i18n/partners.he';
import type { PartnersPageData } from '@/features/admin/partners/server';

// The console's Badook Events page (features/admin/partners/ui/PartnersScreen.client.tsx): on a phone
// a tap opens the explanations of "venue owner", "signs in by themselves" and the accounts without who
// opened them (an ⓘ, not a hover-only tooltip); its income tile writes agorot as the line under it.

vi.mock('next/link', () => ({
  // `scroll`: whether Next takes the page to the link's #section (false: it stays where it was)
  default: ({ href, children, scroll, ...rest }: { href: string; children: ReactNode; scroll?: boolean }) => (
    <a href={href} data-scroll={scroll === undefined ? undefined : String(scroll)} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/app/admin/partners',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/live/client', () => ({ useLiveRefresh: () => 'live' }));

const { AdminUiProvider } = await import('@/features/admin/ui/AdminUi.client');
const { PartnersScreen } = await import('@/features/admin/partners/ui/PartnersScreen.client');

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const DATA: PartnersPageData = {
  overview: {
    accounts: {
      total: 30,
      last30: 4,
      active30: 3,
      paid: 1,
      revenue: 39.2,
      revenueMonth: 39.2,
      unknownOpener: 22,
    },
    openers: [
      {
        id: 'be-u-1',
        name: 'רונית',
        email: null,
        role: 'owner',
        via: 'venue',
        accounts: 8,
        paid: 1,
        venues: ['אולמי הגן'],
        lastAt: '2026-12-10T10:00:00Z',
      },
    ],
    venues: [],
    api: {
      days: [],
      last24h: { calls: 0, refused: 0, failed: 0, avgMs: 0 },
      lastCall: null,
      lastError: null,
      endpoints: [],
    },
  },
  accounts: {
    total: 1,
    page: 1,
    pageSize: 25,
    query: '',
    rows: [
      {
        userId: '11111111-2222-4333-8444-555555555555',
        name: 'דנה',
        email: 'd***@example.com',
        phone: null,
        externalId: 'be-c-1',
        openedAt: '2026-12-01T10:00:00Z',
        opener: null,
        venue: null,
        plan: 'pro',
        planStatus: 'active',
        paidPlan: true,
        active: true,
        invitations: 1,
        revenue: 39.2,
        lastSignInAt: null,
        userManaged: true,
      },
    ],
  },
};

function show(data: PartnersPageData = DATA) {
  return render(
    <ToastProvider label="הודעות" viewportLabel="הודעות" closeLabel="סגירה">
      <AdminUiProvider
        locale="he"
        staff={{ email: 'f@example.com', role: 'finance', permissions: ['partners.view', 'finance.view'] }}
        realtime={null}
      >
        <HintProvider>
          <PartnersScreen data={data} />
        </HintProvider>
      </AdminUiProvider>
    </ToastProvider>,
  );
}

afterEach(cleanup);

describe('the Badook Events page on a phone', () => {
  it.each([
    ['via-venue-info', partnersHe.openers.viaVenueHelp],
    ['unknown-openers-info', partnersHe.openers.unknownHelp],
    ['self-managed-info', partnersHe.accounts.selfManagedHelp],
  ])('a tap on %s opens its explanation', (testId, text) => {
    show();
    const [button] = screen.getAllByTestId(testId);
    expect(button!.getAttribute('aria-label')).toMatch(/^הסבר: /);
    fireEvent.click(button!);
    expect(within(screen.getByRole('dialog')).getByText(text)).toBeTruthy();
  });

  it('the income tile writes agorot as the line under it: ₪39.20, never ₪39.2', () => {
    show();
    const html = screen.getByTestId('admin-partners').textContent ?? '';
    expect(html).toContain('39.20');
    expect(html).not.toMatch(/39\.2(?!0)/);
  });
});

// council r98-n1: "next" to the short last page left the screen where the long page had been scrolled,
// below the new rows (the API's health); and with "next" gone (disabled there) the focus fell to <body>
describe('the accounts’ pages', () => {
  const pageOf = (page: number): PartnersPageData => ({
    ...DATA,
    accounts: { ...DATA.accounts, total: 56, pageSize: 50, page },
  });

  it('another page is taken to the top of the accounts list (its link is not kept from scrolling)', () => {
    show(pageOf(1));
    const pager = screen.getByRole('navigation', { name: /עמוד 1/ });
    const next = within(pager).getByRole('link', { name: /הבא/ });
    expect(next.getAttribute('href')).toMatch(/page=2.*#accounts$/);
    expect(next.getAttribute('data-scroll')).not.toBe('false');
  });

  it('on the last page, where "next" is disabled, the focus goes to the list’s heading', () => {
    const view = show(pageOf(1));
    const next = within(screen.getByRole('navigation', { name: /עמוד 1/ })).getByRole('link', {
      name: /הבא/,
    });
    next.focus();
    fireEvent.click(next);
    // the new page: the link it had the focus on is now a disabled button
    view.rerender(
      <ToastProvider label="הודעות" viewportLabel="הודעות" closeLabel="סגירה">
        <AdminUiProvider
          locale="he"
          staff={{ email: 'f@example.com', role: 'finance', permissions: ['partners.view', 'finance.view'] }}
          realtime={null}
        >
          <HintProvider>
            <PartnersScreen data={pageOf(2)} />
          </HintProvider>
        </AdminUiProvider>
      </ToastProvider>,
    );
    expect(document.activeElement?.id).toBe('accounts-title');
  });
});
