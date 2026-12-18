// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import { GuestDialog } from '@/features/invitations/app/guests/GuestDialog';
import { LegalNoticesProvider } from '@/features/legal/notices/flag.client';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// Adding or editing a guest with the keyboard (m99-d3): "save" refused — the name left empty, a phone
// another guest already has — takes the focus to the first field to fix, whose error a screen reader
// reads with it (its description), as the RSVP form does. Before, the focus stayed on "save" in silence.

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/app/invitations',
}));

const form = dictFor('he').guests.form;

function show() {
  render(
    <UiProvider locale="he">
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>
          <LegalNoticesProvider active={false}>
            <GuestDialog
              id="inv-1"
              guest={null}
              locales={['he']}
              defaultLocale="he"
              onClose={() => {}}
              onSaved={() => {}}
              onLimit={() => {}}
            />
          </LegalNoticesProvider>
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
  const save = screen.getByRole('button', { name: form.save });
  return {
    name: screen.getByLabelText(new RegExp(form.name)),
    phone: screen.getByLabelText(new RegExp(form.phone)),
    save: async () => {
      save.focus();
      await act(async () => {
        fireEvent.click(save);
        await new Promise((r) => setTimeout(r, 0));
      });
    },
  };
}

/** what a screen reader says with the field: its description */
const described = (el: HTMLElement) =>
  (el.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');

let fetch: ReturnType<typeof vi.fn>;
beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }) as Response);
  vi.stubGlobal('fetch', fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a refused "save" in the guest window', () => {
  it('the name left empty: the focus goes to the name, its error read with it', async () => {
    const { name, save } = show();
    await save();
    expect(fetch).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(name);
    expect(described(name)).toContain(form.required);
  });

  it('a phone another guest has (409): the focus goes to the phone', async () => {
    fetch.mockImplementation(
      async () =>
        ({
          ok: false,
          status: 409,
          json: async () => ({ ok: false, code: 'duplicate', guest: { id: 'g2', name: 'דנה לוי' } }),
        }) as Response,
    );
    const { name, phone, save } = show();
    fireEvent.change(name, { target: { value: 'שירה גל' } });
    fireEvent.change(phone, { target: { value: '050-1234567' } });
    await save();
    await waitFor(() => expect(document.activeElement).toBe(phone));
    expect(described(phone)).toContain('דנה לוי');
  });
});
