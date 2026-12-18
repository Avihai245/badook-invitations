// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import { GuestDialog } from '@/features/invitations/app/guests/GuestDialog';
import { LegalNoticesProvider } from '@/features/legal/notices/flag.client';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The host adds a guest by hand: a party size the list can't take is refused with words, not just a red
// border — and nothing is sent.

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/app/invitations',
}));

function show(locale: 'he' | 'en') {
  const form = dictFor(locale).guests.form;
  render(
    <UiProvider locale={locale}>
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
  return {
    form,
    name: screen.getByLabelText(new RegExp(form.name)),
    party: screen.getByLabelText(new RegExp(form.partySize)) as HTMLInputElement,
    save: () => fireEvent.click(screen.getByRole('button', { name: form.save })),
  };
}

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

describe('adding a guest: the party size', () => {
  it.each(['he', 'en'] as const)('0 is refused with a message under the field (%s)', (locale) => {
    const { form, name, party, save } = show(locale);
    fireEvent.change(name, { target: { value: 'שירה גל' } });
    fireEvent.change(party, { target: { value: '0' } });
    save();
    expect(fetch).not.toHaveBeenCalled();
    expect(party.getAttribute('aria-invalid')).toBe('true');
    const said = (party.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent);
    expect(said).toContain(form.partyMin);
    expect(form.partyMin.trim()).not.toBe('');

    // a number from 1 clears it as it is typed
    fireEvent.change(party, { target: { value: '2' } });
    expect(party.getAttribute('aria-invalid')).toBeNull();
    expect(screen.queryByText(form.partyMin)).toBeNull();
  });

  it('empty is "not set", and is not refused', () => {
    const { form, name, save } = show('he');
    fireEvent.change(name, { target: { value: 'שירה גל' } });
    save();
    expect(screen.queryByText(form.partyMin)).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
    const body = JSON.parse(String((fetch.mock.calls[0] as [string, RequestInit])[1].body)) as {
      guest: { partySize: number | null };
    };
    expect(body.guest.partySize).toBeNull();
  });
});

describe('adding a guest: an error goes once it is fixed', () => {
  it('"required" under the name goes as a name is typed', () => {
    const { form, name, save } = show('he');
    save();
    expect(fetch).not.toHaveBeenCalled();
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText(form.required)).toBeTruthy();

    fireEvent.change(name, { target: { value: 'שירה גל' } });
    expect(name.getAttribute('aria-invalid')).toBeNull();
    expect(screen.queryByText(form.required)).toBeNull();
  });

  it('a wrong email: the error goes as the email is changed', () => {
    const { form, name, save } = show('en');
    fireEvent.change(name, { target: { value: 'Shira' } });
    const email = screen.getByLabelText(new RegExp(form.email)) as HTMLInputElement;
    fireEvent.change(email, { target: { value: 'shira@' } });
    save();
    expect(fetch).not.toHaveBeenCalled();
    expect(email.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(email, { target: { value: 'shira@example.com' } });
    expect(email.getAttribute('aria-invalid')).toBeNull();
    expect(screen.queryByText(form.badEmail)).toBeNull();
  });
});
