// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// A ticket the console can't find (deleted as spam meanwhile, an old link): the console's own "ticket
// not found", inside its frame, with the way back to the inbox — not the site's 404 about invitations.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/app/admin/support/00000000-0000-4000-8000-000000000000',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/live/client', () => ({ useLiveRefresh: () => 'live' }));

const { AdminUiProvider } = await import('@/features/admin/ui/AdminUi.client');
const { AdminNotFound } = await import('@/features/admin/ui/AdminNotFound.client');

afterEach(cleanup);

describe('a ticket the console can’t find', () => {
  it.each([
    ['he', 'הפנייה לא נמצאה.', 'לכל הפניות'],
    ['en', 'The ticket wasn’t found.', 'All tickets'],
  ] as const)('%s: says so and leads back to the inbox', (locale, title, back) => {
    render(
      <AdminUiProvider
        locale={locale}
        staff={{ email: 's@example.com', role: 'support', permissions: [] }}
        realtime={null}
      >
        <AdminNotFound />
      </AdminUiProvider>,
    );
    expect(screen.getByRole('heading', { name: title })).toBeTruthy();
    expect(screen.getByRole('link', { name: back }).getAttribute('href')).toBe('/app/admin/support');
  });
});
