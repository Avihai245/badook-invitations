// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// Deleting the account from /app/account: each opening of the confirm asks again, focus goes back to the
// button that opened it, and a refusal on purpose (staff viewing as the customer) says so.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/app/account',
}));
vi.mock('@/features/agent/client/store', () => ({ purgeThreads: vi.fn() }));
vi.mock('@/features/invitations/app/HelpFor', () => ({ HelpFor: () => null }));

const { AccountScreen } = await import('@/features/billing/AccountScreen.client');

const a = dictFor('he').accountPage;
const DATA = {
  email: 'host@example.com',
  fullName: 'דנה',
  phone: '',
  provider: 'email' as const,
  plan: 'free',
};

function show() {
  return render(
    <UiProvider locale="he">
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>
          <AccountScreen data={DATA} />
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

const openButton = () => screen.getAllByRole('button', { name: a.delete }).at(-1)!;
const confirmButton = () => screen.getByRole('button', { name: a.confirm });

beforeAll(() => {
  // Radix measures the checkbox; jsdom has no ResizeObserver
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const checked = (box: HTMLElement) => box.getAttribute('aria-checked') === 'true';
const disabled = (button: HTMLElement) => (button as HTMLButtonElement).disabled;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('deleting the account', () => {
  it('asks again each time: the "I understand" box is clear after cancel', async () => {
    show();
    fireEvent.click(openButton());
    const box = await screen.findByRole('checkbox');
    expect(disabled(confirmButton())).toBe(true);
    fireEvent.click(box);
    expect(disabled(confirmButton())).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: a.keep }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(openButton());
    expect(checked(await screen.findByRole('checkbox'))).toBe(false);
    expect(disabled(confirmButton())).toBe(true);
  });

  it('gives focus back to the button that opened the confirm', async () => {
    show();
    const opener = openButton();
    opener.focus();
    fireEvent.click(opener);
    await screen.findByRole('dialog');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('says why when staff viewing as the customer are refused, not "try again"', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ ok: false, code: 'acting_as' }), { status: 403 })),
    );
    show();
    fireEvent.click(openButton());
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(confirmButton());
    expect(await screen.findByText(a.actingAs)).toBeTruthy();
    expect(screen.queryByText(a.error)).toBeNull();
  });
});
