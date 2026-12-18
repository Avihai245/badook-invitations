// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HintProvider, ToastProvider } from '@/components/app';
import { MessageHistory } from '@/features/invitations/app/messages/MessageHistory';
import type { HostGalleryView } from '@/features/live-gallery/server/host-api';
import type { HostPageData } from '@/features/live-gallery/server/pages';
import type { HistoryRow } from '@/features/whatsapp/hub';
import { UiProvider } from '@/lib/i18n/provider';

// Times drawn on the server (in UTC) and again in the host's browser (Israel): "what was sent" and
// the gallery's "opens on …" badge showed the server's hour until the page woke, then jumped two
// hours, with React's hydration error #418 (council r46-n0, r66-n0). Both are on the event's clock
// now, on both sides; a device on another clock is told which one it is, once the page is awake.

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

const ZONE = 'Asia/Jerusalem';
const SERVER_TZ = process.env.TZ;
afterEach(() => {
  cleanup();
  process.env.TZ = SERVER_TZ;
  document.body.innerHTML = '';
});

function frame(children: ReactNode) {
  return (
    <UiProvider locale="he">
      <ToastProvider label="התראה" viewportLabel="התראות" closeLabel="סגירה">
        <HintProvider>{children}</HintProvider>
      </ToastProvider>
    </UiProvider>
  );
}

/**
 * The server's HTML in its own zone (UTC), then the page woken in the browser's (Israel): the hydration
 * errors React recovers from, and the page as the host sees it.
 */
async function serverThenBrowser(node: ReactNode) {
  process.env.TZ = 'UTC';
  const html = renderToString(frame(node));
  const container = document.createElement('div');
  container.innerHTML = html;
  document.body.appendChild(container);
  process.env.TZ = ZONE;
  const errors: unknown[] = [];
  await act(async () => {
    hydrateRoot(container, frame(node), { onRecoverableError: (e) => errors.push(e) });
  });
  return { html, errors, text: container.textContent ?? '' };
}

// 11:56 UTC on 18 December is 13:56 in Israel (winter time, UTC+2)
const ROWS: HistoryRow[] = [
  {
    id: 'm1',
    kind: 'invitation',
    guestId: 'g1',
    name: 'דנה',
    status: 'delivered',
    error: null,
    at: '2026-12-18T11:56:00Z',
    stageId: null,
  },
];

describe('"what was sent"', () => {
  it('shows the event’s hour on the server and in the browser, without a hydration error', async () => {
    const { html, errors, text } = await serverThenBrowser(<MessageHistory rows={ROWS} timeZone={ZONE} />);
    expect(html).toContain('13:56');
    expect(html).not.toContain('11:56');
    expect(errors).toEqual([]);
    expect(text).toContain('13:56');
    // the device is on the event's clock: nothing more to say
    expect(text).not.toContain('לפי שעון');
  });

  it('names the event’s clock on a device whose clock is another', () => {
    process.env.TZ = 'Europe/London';
    render(frame(<MessageHistory rows={ROWS} timeZone={ZONE} />));
    expect(screen.getByTestId('message-history').textContent).toContain('13:56');
    expect(screen.getByText(/השעות לפי שעון ירושלים\./)).toBeTruthy();
  });
});

const view = (): HostGalleryView => ({
  id: '55555555-5555-4555-8555-555555555555',
  slug: 'noa-itay',
  timezone: ZONE,
  features: {
    live_gallery: { on: true, why: null, package: 'premium', plan: 'pro' },
    projector: { on: false, why: 'plan', package: 'vip', plan: 'business' },
    gallery_ai: { on: true, why: null, package: 'premium', plan: 'pro' },
    auto_reel: { on: false, why: 'plan', package: 'vip', plan: 'business' },
  },
  gallery: {
    enabled: true,
    mode: 'instant',
    paused: false,
    // 12:00 in Israel on 21 December
    opensAt: '2026-12-21T10:00:00Z',
    closesAt: null,
    hasCode: false,
    state: 'scheduled',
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
  },
});
const page = (): HostPageData => ({
  view: view(),
  pending: [],
  items: [],
  next: null,
  expiresAt: 0,
  faces: null,
  album: null,
  aiPhotos: null,
});

describe('the gallery’s "opens on …" badge', () => {
  it('is the event’s hour on the server and in the browser, without a hydration error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 500 })),
    );
    const { html, errors } = await serverThenBrowser(<GalleryScreen initial={page()} />);
    expect(html).toContain('תיפתח ב־21 בדצמ׳, 12:00');
    expect(errors).toEqual([]);
    expect(screen.getByTestId('gallery-state').textContent).toBe('תיפתח ב־21 בדצמ׳, 12:00');
    vi.unstubAllGlobals();
  });

  it('names the event’s clock on a device whose clock is another', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 500 })),
    );
    process.env.TZ = 'Europe/London';
    render(frame(<GalleryScreen initial={page()} />));
    expect(screen.getByTestId('gallery-state').textContent).toBe(
      'תיפתח ב־21 בדצמ׳, 12:00 (לפי שעון ירושלים)',
    );
    vi.unstubAllGlobals();
  });
});
