// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The screen's language switch, in the top bar and in the phone's account menu: each language is named
// in that language — "עברית" on an English screen, "English" on a Hebrew one — and marked so (lang),
// so a screen reader says it in its own voice (WCAG 3.1.2, m89-d5).

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/app/billing',
}));
vi.mock('@/app/(site)/(auth)/actions', () => ({ signOut: vi.fn() }));
vi.mock('@/app/(site)/ui-locale', () => ({ setUiLocale: vi.fn() }));
vi.mock('@/features/agent/client/store', () => ({ purgeThreads: vi.fn() }));

const { UiLanguageToggle } = await import('@/app/(site)/UiLanguageToggle');
const { UserMenu } = await import('@/app/(site)/app/(shell)/ShellNav.client');

beforeEach(() => {
  // a phone: the account menu holds the language (a wide screen has the switch beside it)
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

describe('the names of the screen’s languages', () => {
  it.each(['he', 'en'] as const)('the switch on a %s screen: each option in its own language', (ui) => {
    const t = dictFor(ui);
    render(
      <UiProvider locale={ui}>
        <UiLanguageToggle />
      </UiProvider>,
    );
    expect(screen.getByRole('radio', { name: t.common.hebrew }).getAttribute('lang')).toBe('he');
    expect(screen.getByRole('radio', { name: t.common.english }).getAttribute('lang')).toBe('en');
  });

  it.each(['he', 'en'] as const)(
    'the account menu on a %s screen: each option in its own language',
    async (ui) => {
      const t = dictFor(ui);
      render(
        <UiProvider locale={ui}>
          <UserMenu email="host@example.com" />
        </UiProvider>,
      );
      fireEvent.pointerDown(screen.getByTestId('user-menu'), { button: 0 });
      const hebrew = await screen.findByRole('menuitemradio', { name: t.common.hebrew });
      const english = screen.getByRole('menuitemradio', { name: t.common.english });
      expect(hebrew.querySelector('[lang="he"]')?.textContent).toBe(t.common.hebrew);
      expect(english.querySelector('[lang="en"]')?.textContent).toBe(t.common.english);
    },
  );
});
