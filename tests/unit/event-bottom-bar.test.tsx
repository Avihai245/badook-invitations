// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Dialog } from '@/components/app';
import { OpenTools } from '@/features/invitations/app/workspace/context';
import type { InvitationSummary } from '@/features/invitations/server/host-db';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The phone's bottom bar inside an event (council m21-d1): a stage's sheet gives the focus back to the
// tab that opened it — it landed on <body>, and Enter after Escape did nothing. The strip on top of the
// event's screens (m21-d2): on a phone the publish button is its icon, so a draft's name is readable. And
// the days to the event (m20-d2, m75-d2): counted in the event's own zone, as its home counts them — a
// host abroad saw "today" on the home and "tomorrow" (or "it has passed") in the sidebar beside it.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
const { at } = vi.hoisted(() => ({ at: { path: '/app/invitations/inv-1' } }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => at.path,
}));

const { EventBar, EventBottomBar, EventSidebar } =
  await import('@/features/invitations/app/workspace/EventSpace');
const { daysUntilEvent } = await import('@/features/invitations/app/countdown');
const t = dictFor('he');

const item = (over: Partial<InvitationSummary> = {}): InvitationSummary => ({
  id: 'inv-1',
  slug: 'noa-and-itay',
  status: 'draft',
  templateId: 'sahar-bordeaux',
  eventType: 'wedding',
  hosts: { primary: { he: 'נועה' }, secondary: { he: 'איתי' }, joiner: null } as never,
  date: '2027-06-17',
  locales: ['he'],
  defaultLocale: 'he',
  palette: null,
  monogram: null,
  sealColor: null,
  version: 0,
  unpublishedChanges: false,
  publishedAt: null,
  updatedAt: '2026-12-13T10:00:00Z',
  responses: 0,
  attending: 0,
  guests: 0,
  sent: 0,
  ...over,
});
const caps = {
  planning: 'on' as const,
  seating: null,
  eventDay: null,
  gallery: false,
  insights: null,
  tools: ['invite', 'plan'] as const,
};

beforeAll(() => {
  // a link pressed in the sheet: no navigation in jsdom
  document.addEventListener('click', (e) => e.preventDefault());
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  at.path = '/app/invitations/inv-1';
});

describe('a stage’s sheet on the phone’s bottom bar', () => {
  it('gives the focus back to its tab — closed with Escape, with "close", or from a screen in it', async () => {
    render(
      <UiProvider locale="he">
        <EventBottomBar
          data={{ item: item(), caps: { ...caps, tools: [...caps.tools] }, plan: null, seating: null }}
        />
      </UiProvider>,
    );
    const tab = screen.getByRole('button', { name: t.workspace.nav.stages.invite });

    for (const close of ['escape', 'button', 'screen'] as const) {
      tab.focus();
      fireEvent.click(tab);
      const sheet = await screen.findByRole('dialog', { name: t.workspace.nav.stages.invite });
      if (close === 'escape') fireEvent.keyDown(sheet, { key: 'Escape' });
      else if (close === 'button')
        fireEvent.click(within(sheet).getByRole('button', { name: t.common.close }));
      else fireEvent.click(within(sheet).getByRole('link', { name: t.workspace.nav.items.guests }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(tab));
    }
  });
});

describe('the tools, opened from a stage’s sheet', () => {
  // the sheet's "add or remove tools" closes the sheet and opens the tools: closing them gives the focus
  // back to the tab that opened the sheet, not to <body> — the sheet's button is gone by then (r21-n1)
  function WithTools() {
    const [open, setOpen] = useState(false);
    return (
      <UiProvider locale="he">
        <OpenTools.Provider value={() => setOpen(true)}>
          <EventBottomBar
            data={{ item: item(), caps: { ...caps, tools: [...caps.tools] }, plan: null, seating: null }}
          />
          <Dialog open={open} onOpenChange={setOpen} title="tools" closeLabel="close">
            <input aria-label="field" />
          </Dialog>
        </OpenTools.Provider>
      </UiProvider>
    );
  }

  it('gives the focus back to the tab when they close', async () => {
    render(<WithTools />);
    const tab = screen.getByRole('button', { name: t.workspace.nav.stages.invite });
    tab.focus();
    fireEvent.click(tab);
    const sheet = await screen.findByRole('dialog', { name: t.workspace.nav.stages.invite });
    const add = within(sheet).getByRole('button', { name: new RegExp(t.workspace.nav.addTools) });
    add.focus();
    fireEvent.click(add);
    const tools = await screen.findByRole('dialog', { name: 'tools' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: t.workspace.nav.stages.invite })).toBeNull(),
    );
    await act(() => new Promise((r) => setTimeout(r, 0)));
    fireEvent.keyDown(tools, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(tab));
  });
});

describe('the strip on top of an event’s screens', () => {
  it('names the publish button for every size, its word only from a tablet up', () => {
    at.path = '/app/invitations/inv-1/guests';
    render(
      <UiProvider locale="he">
        <EventBar
          data={{ item: item(), caps: { ...caps, tools: [...caps.tools] }, plan: null, seating: null }}
        />
      </UiProvider>,
    );
    const publish = screen.getByRole('link', { name: t.workspace.publish });
    expect(publish.querySelector('.max-sm\\:hidden')?.textContent).toBe(t.workspace.publish);
  });
});

describe('the days to the event', () => {
  it('are counted in the event’s own zone when it is known', () => {
    // Kiritimati (UTC+14) is already on the event's day; Honolulu (UTC−10) is still on the day before
    expect(daysUntilEvent('2027-06-17', new Date('2027-06-16T12:00:00Z'), 'Pacific/Kiritimati')).toBe(0);
    expect(daysUntilEvent('2027-06-17', new Date('2027-06-17T05:00:00Z'), 'Pacific/Honolulu')).toBe(1);
    expect(daysUntilEvent('2027-06-17', new Date('2027-06-18T09:00:00Z'), 'Asia/Jerusalem')).toBe(-1);
    // no zone (the events list), or one the browser doesn't know: the visitor's own day
    expect(daysUntilEvent('2027-06-17', new Date('2027-06-16T12:00:00Z'))).toBe(1);
    expect(daysUntilEvent('2027-06-17', new Date('2027-06-16T12:00:00Z'), 'Not/AZone')).toBe(1);
  });

  it('the sidebar’s card and its "on the day" stage say "today" with the event’s home', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-06-16T12:00:00Z'));
    render(
      <UiProvider locale="he">
        <EventSidebar
          data={{
            item: item({ status: 'published' }),
            timeZone: 'Pacific/Kiritimati',
            caps: { ...caps, gallery: true, tools: ['invite', 'day'] },
            plan: null,
            seating: null,
          }}
          account={null}
        />
      </UiProvider>,
    );
    const sidebar = screen.getByTestId('event-sidebar');
    await waitFor(() =>
      expect(sidebar.querySelector('[data-countdown]')?.getAttribute('data-countdown')).toBe('today'),
    );
    const stage = sidebar.querySelector('[data-stage="celebrate"]')!;
    expect(stage.textContent).toContain(t.workspace.nav.status.today);
  });
});
