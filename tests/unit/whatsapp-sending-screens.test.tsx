// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import { BillingScreen } from '@/features/billing/BillingScreen.client';
import { PLAN_LIMITS } from '@/features/billing/plans';
import type { BillingPageData } from '@/features/billing/server/billing';
import { packageFor, planForPackage } from '@/features/flags/features';
import { GuestsScreen } from '@/features/invitations/app/guests/GuestsScreen';
import { OwnSendQueue } from '@/features/invitations/app/guests/ReplyMatch';
import { ManualSend } from '@/features/invitations/app/messages/ManualSend';
import { MessagesScreen } from '@/features/invitations/app/messages/MessagesScreen';
import { SendDialog } from '@/features/invitations/app/messages/SendDialog';
import { SmartSchedule } from '@/features/invitations/app/messages/SmartSchedule';
import type { GuestRecord, GuestsPageData } from '@/features/invitations/server/guests';
import { LegalNoticesProvider } from '@/features/legal/notices/flag.client';
import type { HubData, StoredStage } from '@/features/whatsapp/hub';
import { fmt } from '@/lib/i18n/app';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// Messages to the guests, as the host sees them: a canceled sequence turns on again with its stages
// (m46-d0), the stage editor checks the date being edited (m46-d1), the times say whose clock they are
// on when it isn't the host's (m46-d2), the album's thank-you on a plan without the album says which
// plan has it (m44-d1), the confirmation fits the message being sent (m44-d2), the own-WhatsApp queue
// tells who was skipped (m45-d0) and the row says "sent by hand" at once (m45-d1), a Back pressed while
// the WhatsApp page loads ends on the guest list (m40-d4), and "buy credits" lands on the packs (m44-d0).

const nav = vi.hoisted(() => ({
  pathname: '/app/invitations/inv-1/guests/whatsapp',
  replace: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace, refresh: nav.refresh, push: nav.push }),
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
}));

const he = dictFor('he');
const w = he.waMessages;
const s = w.smart;
const g = he.guests;

const NOW = Date.parse('2027-06-01T09:00:00Z');

const guest = (id: string, name: string, over: Partial<GuestRecord> = {}): GuestRecord => ({
  id,
  name,
  phone: null,
  email: null,
  partySize: 2,
  group: null,
  language: null,
  token: `token-${id}-xxxx`,
  sendStatus: 'none',
  sendChannel: null,
  sentAt: null,
  sendError: null,
  openedAt: null,
  lastOpenedAt: null,
  openCount: 0,
  createdAt: '2026-12-01T10:00:00Z',
  optedOut: false,
  retryAt: null,
  response: null,
  ...over,
});

const page = (guests: GuestRecord[], over: Partial<GuestsPageData> = {}): GuestsPageData => ({
  id: 'inv-1',
  slug: 'noa-and-itay',
  published: true,
  title: 'נועה ואיתי',
  dateLine: 'יום חמישי',
  eventType: 'wedding',
  locale: 'he',
  locales: ['he'],
  publicBaseUrl: 'https://example.test',
  guests,
  replies: [],
  greeting: null,
  plan: 'pro',
  maxGuests: 150,
  credits: 100,
  unlimited: false,
  own: {},
  whatsapp: {
    configured: true,
    priceIls: 0.5,
    priceUsd: 0.15,
    langs: [{ locale: 'he', code: 'he' }],
    values: {},
    buttons: false,
  },
  ...over,
});

const stage = (key: string, sendAt: string, over: Partial<StoredStage> = {}): StoredStage => ({
  id: `stage-${key}`,
  key,
  kind: key === 'invitation' ? 'invitation' : 'event_reminder',
  message: key === 'invitation' ? 'invitation' : 'event_reminder',
  audience: key === 'invitation' ? 'not_received' : 'attending',
  label: null,
  sendAt,
  enabled: true,
  status: 'scheduled',
  ranAt: null,
  outcome: null,
  stats: {},
  ...over,
});

const hub = (over: Partial<HubData> = {}): HubData => ({
  schedule: {
    preset: 'basic',
    status: 'active',
    consentAt: '2027-05-20T10:00:00Z',
    activatedAt: '2027-05-20T10:00:00Z',
    updatedAt: '2027-05-25T10:00:00Z',
  },
  // Thursday 3 June and Wednesday 16 June 2027 at 11:00 in Israel
  stages: [stage('invitation', '2027-06-03T08:00:00Z'), stage('event_reminder', '2027-06-16T08:00:00Z')],
  history: [],
  replies: [],
  maybe: [],
  rsvpButtons: [],
  scheduledSends: [],
  picture: null,
  slug: 'noa-and-itay',
  approved: ['invitation', 'reminder', 'event_reminder', 'thanks'],
  album: false,
  albumFeature: true,
  checkins: false,
  values: {},
  timeZone: 'Asia/Jerusalem',
  eventDate: '2027-06-17',
  startTime: '19:00',
  rsvpDeadline: null,
  eventStart: Date.parse('2027-06-17T16:00:00Z'),
  eventEnd: Date.parse('2027-06-17T21:00:00Z'),
  plan: 'pro',
  admin: false,
  ...over,
});

const canceled = (): HubData => {
  const base = hub();
  return {
    ...base,
    schedule: { ...base.schedule!, status: 'canceled' },
    stages: base.stages.map((x) => ({ ...x, status: 'canceled' as const })),
  };
};

const wrap = (node: ReactNode) =>
  render(
    <UiProvider locale="he">
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>
          <LegalNoticesProvider active={false}>{node}</LegalNoticesProvider>
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, updated: 1 }) }) as Response),
  );
  nav.pathname = '/app/invitations/inv-1/guests/whatsapp';
  nav.replace.mockClear();
  nav.refresh.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

describe('smart scheduling', () => {
  const smart = (h: HubData) => wrap(<SmartSchedule data={page([])} hub={h} onChange={() => {}} />);
  const cards = () => screen.getByTestId('schedule-stages');

  it('a canceled sequence turns on again: its stages are in the review, and they can be edited (m46-d0)', async () => {
    smart(canceled());
    // the cards still say canceled, and each can be edited before turning it on again
    expect(within(cards()).getAllByText(s.stageStatus.canceled)).toHaveLength(2);
    expect(within(cards()).getAllByRole('button', { name: s.edit })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: s.actions.restart }));
    const dialog = await screen.findByRole('dialog');
    const rows = within(screen.getByTestId('review-table')).getAllByRole('row');
    // the header and the two stages
    expect(rows).toHaveLength(3);
    expect(dialog.textContent).not.toContain(w.issues.none);
    const activate = within(dialog).getByRole('button', { name: w.review.activate }) as HTMLButtonElement;
    expect(activate.disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('checkbox'));
    expect(activate.disabled).toBe(false);
  });

  it('the editor checks the date as it is being edited (m46-d1)', async () => {
    smart(hub());
    const invitation = cards().querySelector('[data-stage="invitation"]') as HTMLElement;
    fireEvent.click(within(invitation).getByRole('button', { name: s.edit }));
    const dialog = await screen.findByRole('dialog');
    const day = dialog.querySelector('input[type="date"]') as HTMLInputElement;
    expect(dialog.textContent).not.toContain(w.issues.past);
    fireEvent.change(day, { target: { value: '2027-05-20' } });
    expect(dialog.textContent).toContain(w.issues.past);
    fireEvent.change(day, { target: { value: '2027-06-04' } });
    expect(dialog.textContent).not.toContain(w.issues.past);
  });

  it('the times name the event’s clock when the device is on another one, in Hebrew (m46-d2, m49-d2)', () => {
    // the tests' device is on UTC
    smart(hub({ timeZone: 'America/New_York' }));
    const line = fmt(s.clock, { city: 'ניו יורק' });
    expect(cards().textContent).toContain(`(${line})`);
    cleanup();
    // the same clock as the device's: nothing to add
    smart(hub({ timeZone: 'UTC' }));
    expect(cards().textContent).not.toContain(fmt(s.clock, { city: '' }).trim());
  });
});

describe('sending now', () => {
  it('the album’s thank-you on a plan without the album: which plan has it, and the way there (m44-d1)', () => {
    wrap(<ManualSend data={page([])} hub={hub({ albumFeature: false })} onSent={() => {}} />);
    const album = document.querySelector('[data-kind="album"] input') as HTMLInputElement;
    fireEvent.click(album);
    const blocked = screen.getByTestId('manual-blocked');
    const plan = planForPackage(packageFor('album'));
    expect(blocked.textContent).toContain(
      fmt(w.template.albumPlanBlocked, { plan: he.billing.upgrade.planNames[plan] }),
    );
    expect(blocked.textContent).not.toContain(w.template.unavailable);
    expect(within(blocked).getByRole('link').getAttribute('href')).toBe(`/app/billing?plan=${plan}`);
  });

  it('the confirmation speaks of the message being sent, not the invitation (m44-d2)', () => {
    wrap(
      <SendDialog
        data={page([])}
        kind="reminder"
        chosen={[guest('a', 'דנה לוי', { phone: '+972521234567', sendStatus: 'sent' })]}
        onClose={() => {}}
        onDone={() => {}}
      />,
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain(w.manual.consent);
    expect(dialog.textContent).not.toContain(g.whatsapp.consent);
  });
});

describe('sending from my own WhatsApp', () => {
  const QUEUE = [
    guest('a', 'דנה לוי', { phone: '+972521111111' }),
    guest('b', 'רון שחר', { phone: '+972522222222' }),
    guest('c', 'מיכל אברהם', { phone: '+972523333333' }),
  ];
  const o = g.own;

  it('the end of the queue says who was skipped, with a way back to them (m45-d0)', async () => {
    const onSend = vi.fn();
    wrap(<OwnSendQueue open onOpenChange={() => {}} queue={QUEUE} onSend={onSend} />);
    await settle();
    const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    click(o.open);
    click(o.next);
    click(o.skip);
    click(o.open);
    click(o.next);
    expect(onSend).toHaveBeenCalledTimes(2);
    const end = screen.getByTestId('own-queue-skipped');
    expect(end.textContent).toContain(fmt(o.doneSent.other, { n: '2' }));
    expect(end.textContent).toContain(o.doneSkipped.one);
    expect(screen.queryByText(o.done)).toBeNull();
    click(o.backToSkipped.one);
    const queue = screen.getByTestId('own-queue');
    expect(queue.textContent).toContain('רון שחר');
    expect(queue.textContent).toContain(fmt(o.progress, { i: '1', n: '1' }));
    // and when nobody was skipped, it says they all got it
    click(o.open);
    click(o.next);
    expect(screen.getByText(o.done)).toBeTruthy();
  });

  it('the row says "sent by hand" as soon as the chat opens, before the page refreshes (m45-d1)', async () => {
    const open = vi.fn(() => null);
    vi.stubGlobal('open', open);
    window.open = open as unknown as typeof window.open;
    wrap(
      <GuestsScreen
        data={page([guest('a', 'דנה לוי', { phone: '+972521234567' })], {
          plan: 'free',
          credits: 0,
          whatsapp: { configured: false, priceIls: 0, priceUsd: 0, langs: [], values: {}, buttons: false },
        })}
      />,
    );
    expect(screen.queryAllByText(g.status.manual)).toHaveLength(0);
    const more = screen.getAllByRole('button', { name: fmt(g.actions.moreOf, { name: 'דנה לוי' }) })[0]!;
    fireEvent.pointerDown(more, { button: 0 });
    fireEvent.click(await screen.findByRole('menuitem', { name: g.actions.sendOwn }));
    expect(open).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryAllByText(g.status.manual).length).toBeGreaterThan(0));
    // (the page's own refresh is asked for, but it didn't come: the row changed by itself)
    expect(nav.refresh).toHaveBeenCalled();
  });
});

describe('the WhatsApp page and the address (m40-d4)', () => {
  const messages = () => wrap(<MessagesScreen data={page([])} hub={hub()} tab="manual" />);

  it('shown under the guest list’s address (Back while it loaded): the guest list opens again', () => {
    nav.pathname = '/app/invitations/inv-1/guests';
    window.history.replaceState(null, '', '/app/invitations/inv-1/guests?filter=noReply');
    messages();
    expect(nav.replace).toHaveBeenCalledWith('/app/invitations/inv-1/guests?filter=noReply', {
      scroll: false,
    });
  });

  it('under its own address: it stays', () => {
    window.history.replaceState(null, '', '/app/invitations/inv-1/guests/whatsapp?tab=smart');
    messages();
    expect(nav.replace).not.toHaveBeenCalled();
    cleanup();
    // and in the dev preview (/dev/whatsapp), its own address too
    nav.pathname = '/dev/whatsapp';
    window.history.replaceState(null, '', '/dev/whatsapp?tab=smart');
    messages();
    expect(nav.replace).not.toHaveBeenCalled();
  });
});

describe('buying credits from a message (m44-d0)', () => {
  it('/app/billing#credits scrolls to the message packs once the page is there', () => {
    const scrolled: Element[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      window.history.replaceState(null, '', '/app/billing#credits');
      const account = {
        userId: '11111111-1111-4111-8111-111111111111',
        fullName: 'Dana',
        avatarUrl: null,
        phone: null,
        plan: 'free' as const,
        planStatus: 'active' as const,
        planRenewsAt: null,
        billingProvider: null,
        hasSubscription: false,
        credits: 0,
        source: 'signup',
        createdAt: '2026-09-01T00:00:00Z',
        activeInvitations: 1,
        discount: null,
        planPrice: null,
        email: 'dana@example.com',
        admin: false,
        effective: 'free' as const,
        limits: PLAN_LIMITS.free,
      };
      const data = {
        account,
        prices: { free: 0, pro: 49, business: 149 },
        discount: null,
        packs: [],
        packsNeedPlan: false,
        messagePrice: 0.16,
        mode: 'test',
        history: { checkouts: [], renewals: [], credits: [] },
        documents: {},
        memories: { price: 22.9, offer: null, subscription: null },
        pass: { price: null, events: [], passes: [] },
        returned: null,
      } as unknown as BillingPageData;
      wrap(<BillingScreen data={data} status={null} />);
      expect(scrolled.map((el) => el.id)).toContain('credits');
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
