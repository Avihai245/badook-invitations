// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { HintProvider, ToastProvider } from '@/components/app';
import { planRefusal } from '@/features/flags/features';
import type { HostGalleryView } from '@/features/live-gallery/server/host-api';
import type { HostPageData } from '@/features/live-gallery/server/pages';
import { fmt } from '@/lib/i18n/app';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// A host who opened a live gallery and then dropped to the free plan (council m88-d0): the tab says the
// gallery needs the plan, with the way to it; sharing a link guests can't use isn't offered; turning it
// on, or the guests' list for sending the link, answer "it's in Pro", not "something went wrong". The
// photos stay: nothing is deleted.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/app/invitations/x/gallery',
}));
vi.mock('@/lib/live/client', () => ({ useLiveRefresh: () => 'polling' }));

const { GalleryScreen } = await import('@/features/live-gallery/ui/host/GalleryScreen');
const { SendLinkDialog } = await import('@/features/live-gallery/ui/host/SendLinkDialog');

const t = dictFor('he');
const L = t.liveGallery;
const ID = '44444444-4444-4444-8444-444444444444';

type Features = HostGalleryView['features'];
const PLAN_OFF: Features = {
  live_gallery: { on: false, why: 'plan', package: 'premium', plan: 'pro' },
  projector: { on: false, why: 'plan', package: 'vip', plan: 'business' },
  gallery_ai: { on: false, why: 'plan', package: 'premium', plan: 'pro' },
  auto_reel: { on: false, why: 'plan', package: 'vip', plan: 'business' },
};
const PRO: Features = {
  ...PLAN_OFF,
  live_gallery: { on: true, why: null, package: 'premium', plan: 'pro' },
  gallery_ai: { on: true, why: null, package: 'premium', plan: 'pro' },
};

function view(features: Features, gallery: Partial<NonNullable<HostGalleryView['gallery']>> = {}) {
  return {
    id: ID,
    slug: 'noa-itay',
    timezone: 'Asia/Jerusalem',
    features,
    gallery: {
      enabled: true,
      mode: 'instant',
      paused: false,
      opensAt: null,
      closesAt: null,
      hasCode: false,
      state: features.live_gallery.on ? 'open' : 'off',
      uploadUrl: `https://badook.test/e/noa-itay/upload?t=tok`,
      qr: { svg: '<svg></svg>', png: 'data:image/png;base64,AA' },
      projectorUrl: null,
      realtime: null,
      ...gallery,
    },
    counts: {
      total: 0,
      published: 0,
      pending: 0,
      hidden: 0,
      rejected: 0,
      uploading: 0,
      images: 0,
      videos: 0,
      uploaders: 0,
      bytes: 0,
    },
  } satisfies HostGalleryView;
}

const page = (v: HostGalleryView): HostPageData => ({
  view: v,
  pending: [],
  items: [],
  next: null,
  expiresAt: 0,
  faces: null,
  album: null,
  aiPhotos: null,
});

function wrap(children: ReactNode) {
  return render(
    <UiProvider locale="he">
      <ToastProvider label="התראה" viewportLabel="התראות" closeLabel="סגירה">
        <HintProvider>{children}</HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

/** fetch: by method and path, the answer's status and body (the photo lists: empty) */
function answer(route: (method: string, url: string) => { status: number; body: unknown }) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const { status, body } = url.includes('/gallery/items?')
      ? { status: 200, body: { ok: true, items: [], next: null } }
      : route(init?.method ?? 'GET', url);
    return new Response(JSON.stringify(body), { status });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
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
  vi.unstubAllGlobals();
  push.mockReset();
  // the tab keeps the open part in the address (?view=settings)
  window.history.replaceState(null, '', '/');
});

describe('planRefusal', () => {
  it('reads the plan refusals of the APIs as the plan to offer', () => {
    expect(planRefusal(402, { code: 'plan', package: 'premium' }, 'business')).toBe('pro');
    expect(planRefusal(402, { code: 'plan' }, 'pro')).toBe('pro');
    expect(planRefusal(403, { code: 'feature_off', reason: 'plan', package: 'vip' }, 'pro')).toBe('business');
  });
  it('anything else is not a plan refusal', () => {
    expect(planRefusal(403, { code: 'feature_off', reason: 'switched_off' }, 'pro')).toBeNull();
    expect(planRefusal(402, { code: 'credits' }, 'pro')).toBeNull();
    expect(planRefusal(500, { code: 'plan' }, 'pro')).toBeNull();
    expect(planRefusal(402, null, 'pro')).toBeNull();
  });
});

describe('a gallery opened before the plan ended', () => {
  it('says it needs the plan, with the way to Pro, and keeps the photos', () => {
    answer(() => ({ status: 200, body: { ok: true } }));
    wrap(<GalleryScreen initial={page(view(PLAN_OFF))} />);
    // still the gallery's own screen (its photos and settings), not the start screen
    expect(screen.getByTestId('gallery-screen')).toBeTruthy();
    const upgrade = screen.getByTestId('gallery-upgrade');
    expect(upgrade.textContent).toContain(fmt(L.plan.title, { plan: 'Pro' }));
    expect(upgrade.textContent).toContain(L.plan.lapsed);
    expect(within(upgrade).getByRole('link', { name: 'שדרוג ל־Pro' }).getAttribute('href')).toBe(
      '/app/billing?plan=pro',
    );
  });

  it('does not invite the host to share a link guests cannot use', () => {
    answer(() => ({ status: 200, body: { ok: true } }));
    wrap(<GalleryScreen initial={page(view(PLAN_OFF))} />);
    // no "next step: share with the guests" while nothing was uploaded
    expect(screen.queryByTestId('gallery-next')).toBeNull();
    const share = screen.getByTestId('gallery-share');
    expect(within(share).queryByRole('link', { name: L.share.whatsapp })).toBeNull();
    expect(within(share).queryByTestId('gallery-send-links')).toBeNull();
    expect(within(share).queryByRole('img', { name: L.share.qrLabel })).toBeNull();
    expect(share.textContent).toContain(fmt(L.share.locked, { plan: 'Pro' }));
    expect(within(share).getByRole('link', { name: 'שדרוג ל־Pro' }).getAttribute('href')).toBe(
      '/app/billing?plan=pro',
    );
  });

  it('its switch cannot be turned on, and says why', () => {
    answer(() => ({ status: 200, body: { ok: true } }));
    wrap(<GalleryScreen initial={page(view(PLAN_OFF))} />);
    fireEvent.click(screen.getByRole('tab', { name: new RegExp(L.sections.settings.title) }));
    const settings = screen.getByTestId('gallery-settings');
    const on = within(settings).getByRole('switch', { name: L.settings.enabled }) as HTMLButtonElement;
    expect(on.disabled).toBe(true);
    expect(on.getAttribute('aria-checked')).toBe('false');
    expect(settings.textContent).toContain(fmt(L.settings.enabledPlan, { plan: 'Pro' }));
  });

  it('with the plan, nothing of it is there', () => {
    answer(() => ({ status: 200, body: { ok: true } }));
    wrap(<GalleryScreen initial={page(view(PRO))} />);
    expect(screen.queryByTestId('gallery-upgrade')).toBeNull();
    expect(screen.getByTestId('gallery-next')).toBeTruthy();
    expect(within(screen.getByTestId('gallery-share')).getByTestId('gallery-send-links')).toBeTruthy();
  });

  it('turning it on after the plan ended says it is in Pro (not "something went wrong")', async () => {
    const fetch = answer((method) =>
      method === 'PATCH'
        ? { status: 402, body: { ok: false, code: 'plan', package: 'premium' } }
        : { status: 200, body: { ok: true, view: view(PLAN_OFF, { enabled: false }) } },
    );
    // the page was opened while the plan still had the gallery
    wrap(<GalleryScreen initial={page(view(PRO, { enabled: false }))} />);
    fireEvent.click(screen.getByRole('tab', { name: new RegExp(L.sections.settings.title) }));
    fireEvent.click(screen.getByRole('switch', { name: L.settings.enabled }));
    // the toast (a list item of the toasts) says why
    const said = await screen.findAllByText(fmt(L.plan.title, { plan: 'Pro' }));
    const toast = said.map((el) => el.closest('li')).find(Boolean)!;
    expect(toast.textContent).toContain(L.plan.lapsed);
    expect(within(toast).getByRole('button', { name: fmt(L.plan.cta, { plan: 'Pro' }) })).toBeTruthy();
    expect(screen.queryByText(t.common.error)).toBeNull();
    // and the tab shows where it stands now: the plan card
    await waitFor(() => expect(screen.getByTestId('gallery-upgrade')).toBeTruthy());
    expect(fetch.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')).toBe(
      true,
    );
  });
});

describe('sending the gallery link when the plan has no gallery', () => {
  it('says the gallery is in Pro, with the way there, and offers no retry that cannot work', async () => {
    answer(() => ({
      status: 403,
      body: { ok: false, code: 'feature_off', feature: 'live_gallery', reason: 'plan', package: 'premium' },
    }));
    wrap(<SendLinkDialog id={ID} open onOpenChange={() => undefined} />);
    const dialog = await screen.findByRole('dialog');
    const line = await within(dialog).findByTestId('gallery-notices-plan');
    expect(line.textContent).toContain(fmt(t.galleryNotify.plan, { plan: 'Pro' }));
    expect(within(line).getByRole('link', { name: 'שדרוג ל־Pro' }).getAttribute('href')).toBe(
      '/app/billing?plan=pro',
    );
    expect(within(dialog).queryByText(t.galleryNotify.errors.failed)).toBeNull();
    expect(within(dialog).queryByRole('button', { name: t.common.retry })).toBeNull();
  });

  it('another failure still offers to try again', async () => {
    answer(() => ({ status: 500, body: { ok: false, code: 'failed' } }));
    wrap(<SendLinkDialog id={ID} open onOpenChange={() => undefined} />);
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(t.galleryNotify.errors.failed)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: t.common.retry })).toBeTruthy();
  });
});
