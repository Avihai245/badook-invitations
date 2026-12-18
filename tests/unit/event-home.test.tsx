// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import type { EventHomeData } from '@/features/invitations/server/event-home';
import type { InvitationSummary } from '@/features/invitations/server/host-db';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The event's home (council m20-d1, m21-d0, m20-d2): an archived event says it is archived and brings it
// back (it said "not published yet" and offered to design and publish it); and its countdown is the
// one the sidebar shows — the visitor's own today, not the event zone's next to it.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
const { refresh, api } = vi.hoisted(() => ({ refresh: vi.fn(), api: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh, replace: vi.fn() }),
  usePathname: () => '/app/invitations/inv-1',
}));
vi.mock('@/features/invitations/app/api', () => ({ hostApi: api, loginUrl: () => '/login' }));
// not what is tested here: the help bubble, the demo video, the tour, the analytics
vi.mock('@/features/invitations/app/HelpFor', () => ({ HelpFor: () => null }));
vi.mock('@/features/site/DemoVideo.client', () => ({ DemoVideo: () => null }));
vi.mock('@/features/invitations/app/home/Tour', () => ({ Tour: () => null }));
vi.mock('@/features/analytics/track', () => ({ track: () => {} }));

const { EventHome } = await import('@/features/invitations/app/home/EventHome');
const t = dictFor('he');

const item = (over: Partial<InvitationSummary> = {}): InvitationSummary => ({
  id: 'inv-1',
  slug: 'noa-and-itay',
  status: 'published',
  templateId: 'sahar-bordeaux',
  eventType: 'wedding',
  hosts: { primary: { he: 'נועה' }, secondary: { he: 'איתי' }, joiner: null } as never,
  date: '2027-06-17',
  locales: ['he'],
  defaultLocale: 'he',
  palette: null,
  monogram: null,
  sealColor: null,
  version: 1,
  unpublishedChanges: false,
  publishedAt: '2026-12-13T10:00:00Z',
  updatedAt: '2026-12-13T10:00:00Z',
  responses: 0,
  attending: 0,
  guests: 0,
  sent: 0,
  ...over,
});

function data(
  over: Partial<InvitationSummary> = {},
  daysLeft = 30,
  timeZone = 'Asia/Jerusalem',
): EventHomeData {
  const i = item(over);
  return {
    item: i,
    url: `https://badook.test/i/${i.slug}`,
    startsAt: Date.parse(`${i.date}T17:00:00Z`),
    timeZone,
    daysLeft,
    facts: {
      daysLeft,
      status: i.status,
      unpublishedChanges: false,
      guests: 0,
      sent: 0,
      notAnswered: 0,
      unmatched: 0,
      responses: 0,
      planning: null,
      seating: null,
      eventDay: false,
      gallery: false,
    },
    rsvp: {
      replies: 0,
      coming: 0,
      comingPeople: 0,
      comingFromLink: 0,
      declined: 0,
      unmatched: 0,
      listed: 0,
      notAnswered: 0,
    },
    caps: {
      planning: false,
      seating: null,
      eventDay: null,
      gallery: false,
      insights: false,
      tools: ['invite'],
    },
    chosenTools: ['invite'],
    planning: null,
  };
}

function show(d: EventHomeData) {
  return render(
    <UiProvider locale="he">
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>
          <EventHome data={d} tourDone />
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  api.mockReset();
  refresh.mockReset();
  vi.useRealTimers();
});

describe('an archived event’s home', () => {
  it('says it is archived — not "not published yet", no step to design and publish', () => {
    show(data({ status: 'archived' }));
    const hero = screen.getByTestId('home-hero');
    expect(within(hero).getByTestId('home-archived-pill').textContent).toBe(t.status.archived);
    expect(screen.queryByText(t.eventHome.hero.notLive)).toBeNull();
    expect(screen.queryByTestId('home-journey')).toBeNull();
    expect(screen.queryByText(t.eventHome.journey.steps.invitation.publish.cta)).toBeNull();
    const card = screen.getByTestId('home-archived');
    expect(within(card).getByRole('heading', { name: t.eventSettings.archive.restoreTitle })).toBeTruthy();
  });

  it('brings it back from the archive, and the page follows', async () => {
    api.mockResolvedValue({ status: 200, ok: true, body: { ok: true, status: 'published' } });
    show(data({ status: 'archived' }));
    fireEvent.click(screen.getByRole('button', { name: t.eventSettings.archive.restore }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(api).toHaveBeenCalledWith('/api/invitations/inv-1/archive', {
      method: 'POST',
      body: { archived: false },
    });
    expect(await screen.findByText(t.list.unarchived)).toBeTruthy();
  });

  it('at the plan’s limit says why and offers a bigger plan (no refresh, no error toast)', async () => {
    api.mockResolvedValue({ status: 402, ok: false, body: { ok: false, code: 'plan_limit', limit: 1 } });
    show(data({ status: 'archived' }));
    fireEvent.click(screen.getByRole('button', { name: t.eventSettings.archive.restore }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain(t.billing.upgrade.planLimitTitle);
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.queryByText(t.common.error)).toBeNull();
  });

  it('a published event keeps its path (and no archive card)', () => {
    show(data());
    expect(screen.getByTestId('home-journey')).toBeTruthy();
    expect(screen.queryByTestId('home-archived')).toBeNull();
  });
});

describe('the home’s countdown', () => {
  it('counts in the event’s own zone, once the page knows the time too (as the sidebar does)', async () => {
    // the event is today where it takes place (Kiritimati, UTC+14) while the visitor's own date is
    // still the day before: the home says "today", as the server counted it — not "tomorrow"
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-06-16T12:00:00Z'));
    show(data({}, 0, 'Pacific/Kiritimati'));
    const chip = screen.getByTestId('home-countdown');
    await new Promise((r) => setTimeout(r, 20));
    expect(chip.textContent).toBe(t.eventHome.hero.today);
    expect(screen.queryByText(t.eventHome.hero.daysLeft.one)).toBeNull();
  });
});
