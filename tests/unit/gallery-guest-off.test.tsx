// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GuestPageData } from '@/features/live-gallery/server/pages';
import { offByHosts } from '@/features/live-gallery/state';
import { galleryGuestHe as HE } from '@/lib/i18n/gallery-guest.he';
import { GALLERY_GUEST } from '@/lib/i18n/gallery-guest';

// The guests' page of a gallery that is off: "the hosts closed the gallery" only when they did. Off
// because the event's plan ended (council m88-d0), it says neutrally that it isn't active now.

vi.mock('@/features/live-gallery/client/api', () => ({
  galleryApi: vi.fn(async () => ({ status: 403, ok: false, body: { ok: false, code: 'off', state: 'off' } })),
}));
vi.mock('@/features/live-gallery/client/idb', () => ({
  openStore: async () => ({ persistent: false, getMeta: async () => null, setMeta: async () => undefined }),
}));
vi.mock('@/features/live-gallery/client/uploader', () => ({
  randomToken: () => 'testuploader0123456789',
  Uploader: class {
    opts: { onChange(s: unknown): void };
    constructor(opts: { onChange(s: unknown): void }) {
      this.opts = opts;
    }
    snapshot() {
      return { items: [], preparing: 0, blocked: null, online: true, passive: false, persistent: false };
    }
    async start() {
      this.opts.onChange(this.snapshot());
    }
    stop() {}
    unblock() {}
    retryAll() {}
    async remove() {}
    async add() {
      return { added: 0, errors: [] };
    }
    async thumbnail() {
      return null;
    }
  },
}));
vi.mock('@/features/faces/client/upload-indexer', () => ({
  UploadFaceIndexer: class {
    add() {}
    stop() {}
  },
}));
vi.mock('@/lib/live/client', () => ({ useLiveRefresh: () => 'polling' }));
vi.mock('@/features/site/AccessibilityMenu.client', () => ({ AccessibilityPanel: () => null }));
vi.mock('@/features/faces/ui/FaceSearch', () => ({ FaceSearch: () => null }));
vi.mock('@/features/ai-photos/ui/AiPhotoStudio', () => ({ AiPhotoStudio: () => null }));

const { GuestGallery } = await import('@/features/live-gallery/ui/guest/GuestGallery');

const TOKEN = 'tok_ABCDEFGHIJKLMNOPQRST'.slice(0, 24);

function off(over: Partial<GuestPageData> = {}): GuestPageData {
  return {
    slug: 'noa-itay',
    event: {
      title: 'נועה ואיתי',
      titles: { he: 'נועה ואיתי' },
      eventType: 'wedding',
      date: '2026-10-20',
      locales: ['he'],
      defaultLocale: 'he',
      accent: '#1C1917',
      accentInk: '#FFFFFF',
    },
    state: 'off',
    mode: 'instant',
    opensAt: null,
    closesAt: null,
    needsCode: false,
    initial: null,
    brand: 'Badook',
    limits: { imageBytes: 1, videoBytes: 1, videoMinutes: 1 },
    faces: null,
    aiPhotos: false,
    legal: null,
    ...over,
  } as GuestPageData;
}

afterEach(() => {
  cleanup();
});

describe('who closed it', () => {
  it('the hosts only when the event has the gallery and it is off', () => {
    expect(offByHosts('off', true)).toBe(true);
    // the plan ended, or the site doesn't offer it now: not the hosts
    expect(offByHosts('off', false)).toBe(false);
    expect(offByHosts('open', true)).toBe(false);
  });

  it('every guest language has the neutral text', () => {
    for (const dict of Object.values(GALLERY_GUEST)) {
      expect(dict.off.inactive.length).toBeGreaterThan(5);
      expect(dict.off.inactive).not.toBe(dict.off.body);
    }
  });
});

describe('the guests’ page of a gallery that is off', () => {
  it('off for the event’s plan: not active now — the hosts are not named', async () => {
    render(<GuestGallery data={off({ offByHosts: false })} token={TOKEN} guest={null} lang="he" />);
    expect(await screen.findByText(HE.off.title)).toBeTruthy();
    expect(screen.getByText(HE.off.inactive)).toBeTruthy();
    expect(screen.queryByText(HE.off.body)).toBeNull();
  });

  it('closed by the hosts: says so', async () => {
    render(<GuestGallery data={off({ offByHosts: true })} token={TOKEN} guest={null} lang="he" />);
    expect(await screen.findByText(HE.off.body)).toBeTruthy();
  });
});
