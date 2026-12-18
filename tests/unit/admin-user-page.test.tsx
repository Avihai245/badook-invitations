// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import type { Permission } from '@/features/admin/permissions';
import type { UserDetail } from '@/features/admin/server/core-db';

// A customer's page in the console: on a phone (no tooltips) the actions card's ? says why an action
// is off for this role; an unknown user gets the console's own "not found", with the way to the list.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
let path = '/app/admin/users/00000000-0000-4000-8000-000000000000';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => path,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/live/client', () => ({ useLiveRefresh: () => 'live' }));

const { AdminUiProvider } = await import('@/features/admin/ui/AdminUi.client');
const { UserActions } = await import('@/features/admin/ui/users/UserActions.client');
const { AdminNotFound } = await import('@/features/admin/ui/AdminNotFound.client');

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const show = (ui: ReactNode, permissions: Permission[] = []) =>
  render(
    <ToastProvider label="הודעות" viewportLabel="הודעות" closeLabel="סגירה">
      <AdminUiProvider
        locale="he"
        staff={{ email: 'v@example.com', role: 'viewer', permissions }}
        realtime={null}
      >
        <HintProvider>{ui}</HintProvider>
      </AdminUiProvider>
    </ToastProvider>,
  );

const USER = {
  id: 'ce7d8292-8c91-4811-8fbc-1e4193b15eed',
  name: 'דנה',
  suspended: false,
  staff: null,
  discount: null,
  credits: { balance: 10 },
  plan: { plan: 'free', effective: 'free', gift: false, running: false },
} as unknown as UserDetail;

afterEach(cleanup);

describe('a customer’s page in the console', () => {
  it('the actions card’s ? says why each action is off for this role (a tap reads it)', () => {
    show(<UserActions user={USER} self={false} today="2026-12-18" />);
    expect((screen.getByTestId('admin-action-gift') as HTMLButtonElement).disabled).toBe(true);
    const card = screen.getByTestId('admin-user-actions');
    fireEvent.click(within(card).getByRole('button', { name: 'הסבר על הפעולות באזור הזה' }));
    const list = screen.getByTestId('area-help-list');
    expect(within(list).getByText('חבילה במתנה')).toBeTruthy();
    expect(within(list).getAllByText('כבויה עכשיו: לתפקיד שלך אין הרשאה לפעולה הזו.').length).toBeGreaterThan(
      1,
    );
  });

  it('an unknown user: the console’s "user not found", and the way back to the users', () => {
    path = '/app/admin/users/00000000-0000-4000-8000-000000000000';
    show(<AdminNotFound />);
    expect(screen.getByRole('heading', { name: 'המשתמש לא נמצא.' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'לכל המשתמשים' }).getAttribute('href')).toBe('/app/admin/users');
    expect(screen.queryByText(/ההזמנה נמחקה/)).toBeNull();
  });

  it('anything else the console can’t find leads back to its overview', () => {
    path = '/app/admin/system/old-link';
    show(<AdminNotFound />);
    expect(screen.getByRole('heading', { name: 'הדף הזה לא נמצא בניהול' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'לסקירה' }).getAttribute('href')).toBe('/app/admin');
  });
});
