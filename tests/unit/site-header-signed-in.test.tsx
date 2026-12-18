// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SiteHeader } from '@/features/site/SiteHeader.client';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The public site's header (the contact page, the policies): a host who is signed in — the account
// menu's "contact us" brings them here — gets the way back to their events, not "sign in" and "create
// an invitation" as a visitor does (m89-d4).

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/contact',
}));
vi.mock('@/app/(site)/ui-locale', () => ({ setUiLocale: vi.fn() }));

const he = dictFor('he');

function show() {
  return render(
    <UiProvider locale="he">
      <SiteHeader />
    </UiProvider>,
  );
}

const clearCookies = () => {
  for (const c of document.cookie.split('; ')) {
    const name = c.split('=')[0];
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
};

beforeEach(clearCookies);
afterEach(() => {
  cleanup();
  clearCookies();
});

describe('the public header', () => {
  it('for a visitor: sign in and create an invitation', () => {
    show();
    expect(screen.getByRole('link', { name: he.home.login }).getAttribute('href')).toBe('/login');
    expect(screen.getByRole('link', { name: he.home.start }).getAttribute('href')).toBe('/signup');
    expect(screen.queryByRole('link', { name: he.shell.nav.invitations })).toBeNull();
  });

  it('for a signed-in host: their events, in the bar and in the phone’s menu', () => {
    document.cookie = 'signed_in=1; path=/';
    show();
    expect(screen.getByRole('link', { name: he.shell.nav.invitations }).getAttribute('href')).toBe(
      '/app/invitations',
    );
    expect(screen.queryByRole('link', { name: he.home.login })).toBeNull();
    expect(screen.queryByRole('link', { name: he.home.start })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: he.site.nav.menu }));
    const menu = document.getElementById('site-menu')!;
    expect(within(menu).getByRole('link', { name: he.shell.nav.invitations })).toBeTruthy();
    expect(within(menu).queryByRole('link', { name: he.home.login })).toBeNull();
  });

  it('a marker of a signed-out browser (emptied) is a visitor', () => {
    document.cookie = 'signed_in=; path=/';
    show();
    expect(screen.getByRole('link', { name: he.home.login })).toBeTruthy();
  });
});
