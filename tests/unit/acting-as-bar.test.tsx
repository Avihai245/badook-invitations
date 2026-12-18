// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ToastProvider } from '@/components/app';
import { ActingAsBar } from '@/features/admin/ui/ActingAsBar.client';
import { UiProvider } from '@/lib/i18n/provider';

// The red "remote support" bar (council r92-n0): on a phone in English the address shared a line with
// "Back to the console", broke mid-domain ("example.c" / "om") and the bar took 100px. Now, below
// 640px, the address has a line of its own under the words (a 36-letter one fits 390px whole), it
// breaks only after its "@" (or at a hyphen) when longer, and the button is one word beside the words.
// The layout itself was measured in Chromium: 57px at 390px in English and Hebrew (was 100px), one
// 38px line from 768px.

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

afterEach(cleanup);

const EMAIL = 'm92-custa-mxsxidrhlgass8@example.com';
function show(locale: 'he' | 'en') {
  render(
    <UiProvider locale={locale}>
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <ActingAsBar who={EMAIL} />
      </ToastProvider>
    </UiProvider>,
  );
}

describe('the remote support bar', () => {
  it('puts the address on a line of its own on a phone, not inside the words’ line', () => {
    show('en');
    const who = screen.getByTestId('acting-as-who');
    expect(who.textContent).toBe(EMAIL);
    expect(who.closest('p')).toBeNull();
    expect(who.className).toMatch(/max-sm:basis-full/);
    expect(who.className).toMatch(/max-sm:order-last/);
    expect(screen.getByTestId('acting-as-bar').textContent).toContain(EMAIL);
  });

  it('lets the address break after its "@", not in the middle of the domain', () => {
    show('en');
    const who = screen.getByTestId('acting-as-who');
    const wbr = who.querySelector('wbr');
    expect(wbr).toBeTruthy();
    expect(wbr!.previousSibling?.textContent).toBe('m92-custa-mxsxidrhlgass8@');
    expect(wbr!.nextSibling?.textContent).toBe('example.com');
  });

  it.each([
    ['en', 'Back to the console', 'Exit'],
    ['he', 'חזרה לממשק הניהול', 'יציאה'],
  ] as const)('the way back: in full from 640px, one word on a phone (%s)', (locale, full, short) => {
    show(locale);
    const exit = screen.getByTestId('acting-as-exit');
    const [wide, narrow] = Array.from(exit.querySelectorAll('span'));
    expect(wide?.textContent).toBe(full);
    expect(wide?.className).toBe('max-sm:hidden');
    expect(narrow?.textContent).toBe(short);
    expect(narrow?.className).toBe('sm:hidden');
  });
});
