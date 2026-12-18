// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dictEntries, t } from '@/features/invitations/i18n/dictionary';
import { RSVP_NOTES } from '@/features/invitations/sections/rsvp/notes';
import { RsvpForm, type RsvpFormConfig } from '@/features/invitations/sections/rsvp/RsvpForm.client';
import { RSVP_KEYS } from '@/features/invitations/sections/rsvp/strings';

// The RSVP form with a keyboard (m99-d4): once Send goes through, the thank-you takes the focus (read out,
// with "add to calendar" the next Tab); "edit my answer" puts the focus back on the form's first choice.
// Before, both left it on <body>, the top of the whole invitation.

const config = (slug: string): RsvpFormConfig => ({
  slug,
  locale: 'he',
  intl: 'he-IL',
  strings: dictEntries('he', RSVP_KEYS),
  notes: RSVP_NOTES.he,
  askChildren: false,
  maxAdults: 2,
  maxChildren: 0,
  requirePhone: false,
  requireEmail: false,
  askEmail: false,
  nameFormat: 'full',
  askMessage: false,
  perAttendeeDetails: false,
  dietary: { enabled: false, options: [], note: null },
  customQuestions: [],
  messageLabel: '',
  successMessage: 'תודה, נתראה!',
  declineMessage: 'חבל!',
  closedMessage: '',
  calendar: null,
  submitMode: 'api',
});

let now = 1_790_000_000_000;

beforeEach(() => {
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function send(answer: Record<string, unknown> | 'offline') {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (answer === 'offline') throw new TypeError('Failed to fetch');
      return { json: async () => answer } as Response;
    }),
  );
  fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
  // how many come starts at 0: the first "+" on the adults is the guest's answer
  fireEvent.click(screen.getAllByRole('button', { name: t('he', 'rsvp.increase') })[0]!);
  fireEvent.change(screen.getByLabelText(new RegExp(t('he', 'rsvp.fullName'))), {
    target: { value: 'דנה לוי' },
  });
  now += 10_000;
  const submit = screen.getByRole('button', { name: t('he', 'rsvp.submit') });
  submit.focus();
  await act(async () => {
    fireEvent.click(submit);
  });
}

describe('the RSVP form’s focus', () => {
  it('after Send: on the thank-you; after "edit my answer": on the chosen answer', async () => {
    render(<RsvpForm config={config('focus-sent')} />);
    await send({ ok: true, responseId: 'r-1', editToken: 'x'.repeat(43) });
    const heading = await screen.findByRole('heading', { name: 'תודה, נתראה!' });
    expect(document.activeElement).toBe(heading);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('he', 'rsvp.editResponse') }));
    });
    expect(document.activeElement).toBe(screen.getByLabelText(t('he', 'rsvp.yes')));
  });

  it('a failed Send (offline) leaves the focus where it was: on Send', async () => {
    render(<RsvpForm config={config('focus-offline')} />);
    await send('offline');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: t('he', 'rsvp.submit') }));
  });
});
