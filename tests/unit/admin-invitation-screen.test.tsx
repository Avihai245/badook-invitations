// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import type { InvitationDetail } from '@/features/admin/server/core-db';
import type { Permission } from '@/features/admin/permissions';
import { UiProvider } from '@/lib/i18n/provider';

// One invitation in the console (features/admin/ui/invitations/InvitationScreen.client.tsx): its
// versions in words with the right number form, a feature's dialog whose ✕ and confirm don't share a
// name, and on a phone (no tooltips) the reason the feature buttons are off.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/app/admin/invitations/x',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/live/client', () => ({ useLiveRefresh: () => 'live' }));

const { AdminUiProvider } = await import('@/features/admin/ui/AdminUi.client');
const { InvitationScreen } = await import('@/features/admin/ui/invitations/InvitationScreen.client');

const none = { queued: 0, sending: 0, sent: 0, delivered: 0, read: 0, failed: 0 };
const INVITATION: InvitationDetail = {
  id: '2e1348ae-c4d3-48cf-a3ff-853cc3dd7be4',
  slug: 'noa-and-itay',
  title: 'נועה ואיתי',
  status: 'published',
  eventType: 'wedding',
  templateId: 'sahar-bordeaux',
  eventDate: '2027-06-17',
  startTime: '19:30',
  timezone: 'Asia/Jerusalem',
  locales: ['he'],
  defaultLocale: 'he',
  version: 1,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  publishedAt: '2026-12-01T10:00:00Z',
  firstPublishedAt: '2026-12-01T10:00:00Z',
  unpublishedChanges: false,
  source: null,
  owner: { id: 'ce7d8292-8c91-4811-8fbc-1e4193b15eed', name: 'דנה', email: 'dana@example.com' },
  features: null,
  counts: {
    guests: 0,
    guestsWithPhone: 0,
    rsvps: { yes: 0, no: 0, people: 0 },
    messages: { invitation: none, table: none, gallery: none },
    gallery: { enabled: null, items: 0, published: 0 },
    versions: { publishes: 1, saves: 0 },
    visits: { total: 0, d30: 0 },
  },
};

function show(permissions: Permission[]) {
  return render(
    <UiProvider locale="he">
      <ToastProvider label="הודעות" viewportLabel="הודעות" closeLabel="סגירה">
        <AdminUiProvider
          locale="he"
          staff={{ email: 's@example.com', role: 'owner', permissions }}
          realtime={null}
        >
          <HintProvider>
            <InvitationScreen
              invitation={INVITATION}
              templateName="סהר"
              features={[
                { feature: 'checkin', on: true, why: null, package: 'premium', granted: true },
                { feature: 'seating', on: false, why: 'plan', package: 'premium', granted: false },
              ]}
            />
          </HintProvider>
        </AdminUiProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

// Radix measures the popover's arrow; jsdom has no ResizeObserver
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

afterEach(cleanup);

describe('an invitation in the console', () => {
  it('says "פרסום אחד", not "1 פרסומים"', () => {
    show(['invitations.view', 'invitations.features']);
    expect(screen.getByText('פרסום אחד · 0 שמירות ביניים')).toBeTruthy();
  });

  it('a feature’s dialog: the ✕ (closes the window) and the confirm (turns the feature off) have their own names', () => {
    show(['invitations.view', 'invitations.features']);
    fireEvent.click(screen.getByTestId('admin-feature-checkin'));
    const dialog = screen.getByRole('dialog');
    const names = within(dialog)
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim());
    expect(names).toContain('סגירת היכולת');
    expect(names.filter((n) => n === 'סגירה')).toHaveLength(1);
  });

  it('on a phone, the features’ ? says why their buttons are off for this role', () => {
    show(['invitations.view']);
    expect((screen.getByTestId('admin-feature-seating') as HTMLButtonElement).disabled).toBe(true);
    const card = screen.getByTestId('admin-invitation-features');
    fireEvent.click(within(card).getByRole('button', { name: 'הסבר על הפעולות באזור הזה' }));
    expect(screen.getByText('רק בעלים ואדמין יכולים לפתוח יכולות להזמנה.')).toBeTruthy();
  });
});
