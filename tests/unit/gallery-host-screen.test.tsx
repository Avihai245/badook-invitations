// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { HintProvider, ToastProvider } from '@/components/app';
import type { HostGalleryView } from '@/features/live-gallery/server/host-api';
import type { HostPageData } from '@/features/live-gallery/server/pages';
import type { HostItem } from '@/features/live-gallery/types';
import { actionsFor } from '@/features/live-gallery/ui/host/ItemTile';
import { fmt, plural } from '@/lib/i18n/app';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The host's gallery tab (council m66, m68): its four parts are reached with the keyboard, the part
// shown is in the address without Next's state keeping an old one, the counts say what they count,
// and an item a report hid isn't offered back to the gallery (nor reported as "0 items are in the
// gallery" when the server leaves it hidden).

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/app/invitations/x/gallery',
}));
vi.mock('@/lib/live/client', () => ({ useLiveRefresh: () => 'polling' }));

const { GalleryScreen } = await import('@/features/live-gallery/ui/host/GalleryScreen');

const t = dictFor('he');
const L = t.liveGallery;
const ID = '55555555-5555-4555-8555-555555555555';
const A = '66666666-6666-4666-8666-666666666666';
const B = '77777777-7777-4777-8777-777777777777';

const ON: HostGalleryView['features'] = {
  live_gallery: { on: true, why: null, package: 'premium', plan: 'pro' },
  projector: { on: false, why: 'plan', package: 'vip', plan: 'business' },
  gallery_ai: { on: true, why: null, package: 'premium', plan: 'pro' },
  auto_reel: { on: false, why: 'plan', package: 'vip', plan: 'business' },
};

function view(counts: Partial<NonNullable<HostGalleryView['counts']>> = {}): HostGalleryView {
  return {
    id: ID,
    slug: 'noa-itay',
    timezone: 'Asia/Jerusalem',
    features: ON,
    gallery: {
      enabled: true,
      mode: 'instant',
      paused: false,
      opensAt: null,
      closesAt: null,
      hasCode: false,
      state: 'open',
      uploadUrl: 'https://badook.test/e/noa-itay/upload?t=tok',
      qr: { svg: '<svg></svg>', png: 'data:image/png;base64,AA' },
      projectorUrl: null,
      realtime: null,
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
      ...counts,
    },
  };
}

function item(id: string, status: HostItem['status'], reason: HostItem['reason']): HostItem {
  return {
    id,
    kind: 'image',
    thumb: null,
    display: null,
    video: null,
    width: 400,
    height: 300,
    durationMs: null,
    takenAt: null,
    at: '2026-12-01T10:00:00Z',
    name: 'דנה',
    status,
    reason,
    createdAt: '2026-12-01T10:00:00Z',
    originalDone: true,
    originalSize: 1000,
    originalType: 'image/jpeg',
    sharpness: null,
    brightness: null,
    aiNsfw: null,
    aiQuality: null,
    enhanced: false,
    guestName: null,
    source: 'guest',
  };
}

const page = (v: HostGalleryView, items: HostItem[] = []): HostPageData => ({
  view: v,
  pending: [],
  items,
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

/**
 * fetch: the moderation answer for POST …/gallery/items; the lists fail (the screen keeps what it
 * shows, so what it shows is its own doing), the tab's view as it is.
 */
function answer(moderated: unknown, v: HostGalleryView) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (url.includes('/gallery/items?')) return new Response('{}', { status: 500 });
    if (url.endsWith('/gallery/items') && method === 'POST')
      return new Response(JSON.stringify({ ok: true, ...(moderated as object) }), { status: 200 });
    return new Response(JSON.stringify({ ok: true, view: v }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(name) });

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
  window.history.replaceState(null, '', '/');
});

describe("the gallery tab's parts", () => {
  it('the arrows, Home and End move between all four and open them', () => {
    answer({}, view());
    wrap(<GalleryScreen initial={page(view())} />);
    const share = tab(L.sections.share.title);
    share.focus();
    fireEvent.keyDown(share, { key: 'ArrowDown' });
    const photos = tab(L.sections.photos.title);
    expect(photos.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(photos);
    expect(photos.tabIndex).toBe(0);
    fireEvent.keyDown(photos, { key: 'End' });
    const settings = tab(L.sections.settings.title);
    expect(settings.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('gallery-danger')).toBeTruthy();
    fireEvent.keyDown(settings, { key: 'Home' });
    expect(tab(L.sections.share.title).getAttribute('aria-selected')).toBe('true');
  });

  it("puts the part in the address with a null state (Next's own would keep an old ?view)", () => {
    answer({}, view());
    window.history.replaceState({ __NA: true, tree: 'old' }, '', '/app/x/gallery?view=settings');
    wrap(<GalleryScreen initial={page(view())} />);
    fireEvent.click(tab(L.sections.photos.title));
    expect(window.location.search).toBe('?view=photos');
    expect(window.history.state).toBeNull();
    fireEvent.click(tab(L.sections.share.title));
    expect(window.location.pathname + window.location.search).toBe('/app/x/gallery');
    expect(window.history.state).toBeNull();
  });
});

describe('the counts say what they count', () => {
  it('the photos part counts everything in it, not "in the gallery"', () => {
    const v = view({ total: 8, published: 5, rejected: 2, hidden: 1 });
    answer({}, v);
    wrap(<GalleryScreen initial={page(v)} />);
    const photos = tab(L.sections.photos.title);
    expect(photos.textContent).toContain(fmt(L.sections.photos.body, { n: '8' }));
    expect(photos.textContent).not.toContain('8 בגלריה');
  });

  it('an empty gallery: nothing uploaded yet, and deleting it names no "all 0 photos"', async () => {
    answer({}, view());
    wrap(<GalleryScreen initial={page(view())} />);
    expect(tab(L.sections.photos.title).textContent).toContain(L.sections.photos.empty);
    fireEvent.click(tab(L.sections.settings.title));
    fireEvent.click(within(screen.getByTestId('gallery-danger')).getByRole('button'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain(L.danger.confirmEmpty);
    expect(dialog.textContent).not.toMatch(/\b0\b/);
  });

  it('deleting one item, and many', async () => {
    const one = view({ total: 1, published: 1, images: 1 });
    answer({}, one);
    wrap(<GalleryScreen initial={page(one)} />);
    fireEvent.click(tab(L.sections.settings.title));
    fireEvent.click(within(screen.getByTestId('gallery-danger')).getByRole('button'));
    expect((await screen.findByRole('dialog')).textContent).toContain(L.danger.confirmBody.one);
    cleanup();
    const many = view({ total: 8, published: 8, images: 8 });
    wrap(<GalleryScreen initial={page(many)} />);
    fireEvent.click(tab(L.sections.settings.title));
    fireEvent.click(within(screen.getByTestId('gallery-danger')).getByRole('button'));
    expect((await screen.findByRole('dialog')).textContent).toContain(
      fmt(L.danger.confirmBody.other, { n: '8' }),
    );
  });
});

describe('an item a report hid', () => {
  it('offers only deleting it (the site’s team brings it back, not the host)', () => {
    expect(actionsFor({ status: 'hidden', reason: 'report' })).toEqual(['delete']);
    expect(actionsFor({ status: 'hidden', reason: 'host' })).toEqual(['publish', 'delete']);
    expect(actionsFor({ status: 'rejected', reason: 'report' })).toEqual(['publish', 'delete']);
  });

  const select = (id: string) =>
    fireEvent.click(
      within(document.querySelector<HTMLElement>(`li[data-item="${id}"]`)!).getByRole('checkbox'),
    );
  const approveSelected = () =>
    fireEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: L.items.approve }));

  it('approved alone: says a report holds it — not a "0 items are in the gallery" success', async () => {
    const v = view({ total: 1, hidden: 1, images: 1 });
    answer({ count: 0, ids: [], held: [B] }, v);
    wrap(<GalleryScreen initial={page(v, [item(B, 'hidden', 'report')])} />);
    fireEvent.click(tab(L.sections.photos.title));
    select(B);
    approveSelected();
    expect(await screen.findByText(plural('he', L.items.held, 1))).toBeTruthy();
    expect(screen.queryByText(plural('he', L.items.done.publish, 0))).toBeNull();
    expect(document.querySelector(`li[data-item="${B}"]`)!.getAttribute('data-status')).toBe('hidden');
  });

  it('approved with others: the others go in, it stays hidden, and the toast says why', async () => {
    const v = view({ total: 2, hidden: 2, images: 2 });
    answer({ count: 1, ids: [A], held: [B] }, v);
    wrap(<GalleryScreen initial={page(v, [item(A, 'hidden', 'host'), item(B, 'hidden', 'report')])} />);
    fireEvent.click(tab(L.sections.photos.title));
    select(A);
    select(B);
    approveSelected();
    const title = await screen.findByText(plural('he', L.items.done.publish, 1));
    expect(title.closest('li')!.textContent).toContain(plural('he', L.items.held, 1));
    await waitFor(() =>
      expect(document.querySelector(`li[data-item="${A}"]`)!.getAttribute('data-status')).toBe('published'),
    );
    expect(document.querySelector(`li[data-item="${B}"]`)!.getAttribute('data-status')).toBe('hidden');
  });
});

describe('the screen’s "?" (council r83-n1)', () => {
  it('is named for the live gallery, not "this area"', () => {
    answer({}, view());
    wrap(<GalleryScreen initial={page(view())} />);
    const help = screen.getAllByTestId('area-help')[0]!;
    expect(help.getAttribute('aria-label')).toBe('הסבר על הכפתורים בגלריה החיה');
    expect(help.getAttribute('aria-label')).not.toBe(dictFor('he').common.helpLabel);
  });

  it('the event day’s is named for its screen too (LiveHall passes eventDay.helpLabel)', () => {
    for (const locale of ['he', 'en'] as const) {
      const d = dictFor(locale);
      expect(d.eventDay.helpLabel).toBeTruthy();
      expect(d.eventDay.helpLabel).not.toBe(d.common.helpLabel);
      expect(d.liveGallery.help.label).not.toBe(d.common.helpLabel);
    }
  });
});
