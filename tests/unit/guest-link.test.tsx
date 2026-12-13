// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dictEntries, t } from '@/features/invitations/i18n/dictionary';
import {
  GuestGreeting,
  GuestLink,
  setGuest,
  type GuestInfo,
} from '@/features/invitations/renderer/guest.client';
import { RSVP_NOTES } from '@/features/invitations/sections/rsvp/notes';
import { RsvpForm, type RsvpFormConfig } from '@/features/invitations/sections/rsvp/RsvpForm.client';
import { RSVP_KEYS } from '@/features/invitations/sections/rsvp/strings';

// A personal link (/i/<slug>?g=<token>) opened again in the same tab: the guest kept for the visit shows
// at once, then the server's answer decides — fresh details replace the kept ones, a guest the hosts
// deleted (404) takes everything of theirs away, and a network error leaves the kept guest as it was.

const TOKEN = 'GuestTokenMMMMMMMM';
const kept: GuestInfo = { token: TOKEN, name: 'מיכל אברהם', phone: '+972501111111', partySize: 2 };
/** what the tab kept for the visit */
const stored = (slug: string) => window.sessionStorage.getItem(`badook:guest:${slug}`);

const form = (slug: string): RsvpFormConfig => ({
  slug,
  locale: 'he',
  intl: 'he-IL',
  strings: dictEntries('he', RSVP_KEYS),
  notes: RSVP_NOTES.he,
  askChildren: false,
  maxAdults: 6,
  maxChildren: 0,
  requirePhone: false,
  requireEmail: false,
  askEmail: false,
  nameFormat: 'split',
  askMessage: false,
  perAttendeeDetails: false,
  dietary: { enabled: false, options: [], note: null },
  customQuestions: [],
  messageLabel: '',
  successMessage: '',
  declineMessage: '',
  closedMessage: '',
  calendar: null,
  submitMode: 'api',
});

function server(reply: { status: number; body?: unknown } | 'offline') {
  const fetch = vi.fn(async () => {
    if (reply === 'offline') throw new TypeError('Failed to fetch');
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      json: async () => reply.body,
    } as Response;
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

/** The tab kept the guest of an earlier visit; the link is opened again (a reload). */
function openLink(slug: string, token = TOKEN) {
  window.history.replaceState(null, '', `/i/${slug}?g=${token}`);
  window.sessionStorage.setItem(`badook:guest:${slug}`, JSON.stringify(kept));
  render(
    <>
      <GuestLink slug={slug} />
      <GuestGreeting text="{guest}, שמחים להזמין אותך!" />
      <RsvpForm config={form(slug)} />
    </>,
  );
  fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
}
const greeting = () => document.querySelector('[data-guest-name]')?.textContent ?? null;
const value = (key: Parameters<typeof t>[1]) =>
  (screen.getByLabelText(new RegExp(t('he', key))) as HTMLInputElement).value;

afterEach(() => {
  cleanup();
  act(() => setGuest(null));
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe('a personal link opened again in the same tab', () => {
  it('the hosts renamed the guest: the greeting and the form both follow the fresh details', async () => {
    const fetch = server({
      status: 200,
      body: { ok: true, guest: { name: 'מיכל אברהם-לוי', phone: '+972501111111', partySize: 4 } },
    });
    openLink('renamed');
    expect(fetch).toHaveBeenCalledOnce();
    await waitFor(() => expect(greeting()).toBe('מיכל אברהם-לוי'));
    expect([value('rsvp.firstName'), value('rsvp.lastName')]).toEqual(['מיכל', 'אברהם-לוי']);
    expect(screen.getByTestId('rsvp-invited-for').textContent).toBe(t('he', 'rsvp.invitedFor', { n: 4 }));
    expect(JSON.parse(stored('renamed')!)).toMatchObject({ name: 'מיכל אברהם-לוי' });
  });

  it('the hosts deleted the guest (404): no greeting, no prefill, no party size — and nothing kept', async () => {
    server({ status: 404, body: { ok: false, code: 'not_found' } });
    openLink('deleted');
    // the kept guest shows first, as before
    expect(greeting()).toBe('מיכל אברהם');
    await waitFor(() => expect(greeting()).toBeNull());
    expect([value('rsvp.firstName'), value('rsvp.lastName'), value('rsvp.phone')]).toEqual(['', '', '']);
    expect(screen.queryByTestId('rsvp-invited-for')).toBeNull();
    expect(stored('deleted')).toBeNull();
  });

  it('a network error, or a server error, keeps the guest kept for the visit', async () => {
    for (const reply of ['offline', { status: 500, body: { ok: false } }] as const) {
      const slug = reply === 'offline' ? 'offline' : 'server-error';
      const fetch = server(reply);
      openLink(slug);
      await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
      await act(async () => {});
      expect(greeting()).toBe('מיכל אברהם');
      expect([value('rsvp.firstName'), value('rsvp.lastName')]).toEqual(['מיכל', 'אברהם']);
      expect(screen.getByTestId('rsvp-invited-for')).toBeTruthy();
      expect(JSON.parse(stored(slug)!)).toEqual(kept);
      cleanup();
    }
  });

  it("a 404 for another guest's link leaves the guest kept in this tab alone", async () => {
    const fetch = server({ status: 404, body: { ok: false, code: 'not_found' } });
    openLink('other-guest', 'GuestTokenOTHEROTHER');
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    await act(async () => {});
    expect(greeting()).toBeNull();
    expect(JSON.parse(stored('other-guest')!)).toEqual(kept);
  });
});
