// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AttendanceCell } from '@/features/invitations/app/guests/Attendance';
import type { GuestRecord } from '@/features/invitations/server/guests';
import { UiProvider } from '@/lib/i18n/provider';

// The guest list shows what the guest wrote: how many of those coming are adults and how many children.

afterEach(cleanup);

const guest = (response: GuestRecord['response'], partySize: number | null = 4): GuestRecord => ({
  id: 'g1',
  name: 'משפחת כהן',
  phone: null,
  email: null,
  partySize,
  group: null,
  language: null,
  token: 'tok',
  sendStatus: 'sent',
  sendChannel: 'whatsapp',
  sentAt: null,
  sendError: null,
  openedAt: null,
  lastOpenedAt: null,
  openCount: 0,
  createdAt: '2026-12-18T00:00:00Z',
  optedOut: false,
  retryAt: null,
  response,
});
const reply = (adults: number, children: number, attending = true) => ({
  id: 'r1',
  attending,
  adults,
  children,
  source: 'guest' as const,
  updatedAt: '2026-12-18T00:00:00Z',
});
const show = (g: GuestRecord) =>
  render(
    <UiProvider locale="he">
      <AttendanceCell guest={g} onOpen={() => {}} />
    </UiProvider>,
  );

describe('the guest list: who is coming, as the guest wrote it', () => {
  it('2 adults and 2 children: the total, and under it the split', () => {
    const { container } = show(guest(reply(2, 2)));
    expect(screen.getByRole('button').textContent).toContain('מגיעים · 4');
    expect(container.querySelector('[data-guest-split="g1"]')?.textContent).toBe('2 מבוגרים · 2 ילדים');
  });

  it('one child: in the singular', () => {
    const { container } = show(guest(reply(2, 1)));
    expect(container.querySelector('[data-guest-split="g1"]')?.textContent).toBe('2 מבוגרים · ילד אחד');
  });

  it('adults only, a "no" or no answer: no split', () => {
    for (const r of [reply(3, 0), reply(0, 0, false), null]) {
      const { container } = show(guest(r));
      expect(container.querySelector('[data-guest-split]')).toBeNull();
      cleanup();
    }
  });
});
