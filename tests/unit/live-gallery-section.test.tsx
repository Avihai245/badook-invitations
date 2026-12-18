// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCALES, type Locale, type SectionOf } from '@/features/invitations/contracts/types';
import { t as translate } from '@/features/invitations/i18n/dictionary';
import type { RenderContext } from '@/features/invitations/renderer/context-core';

// The gallery section on the invitation after the event (council m75-d3): with an album it promises
// the album and leads to it; without one (no album feature, a gallery behind a code, an album not made
// yet) it speaks of the gallery and leads to it — in every one of the invitation's seven languages. The
// editor still shows the hosts' words for after the event.

vi.mock('@/features/invitations/renderer/lazy.client', async () => ({
  LiveGalleryCard: (await import('@/features/invitations/sections/live-gallery/LiveGallery.client'))
    .LiveGalleryCard,
}));
const { LiveGalleryView } = await import('@/features/invitations/sections/live-gallery/LiveGalleryView');

const UPLOAD = '/e/noa/upload?t=upload-token';
const ALBUM = '/e/noa/album?a=album-token-0123456789';
// the event was yesterday: the section is past "during" (6 hours after the end)
const NOW = Date.parse('2026-12-18T12:00:00Z');

const section = {
  id: 's-gallery',
  type: 'live_gallery',
  data: {
    title: null,
    body: null,
    // the hosts' words after the event, as the editor seeds them: about the album
    afterTitle: { he: 'האלבום מהאירוע', en: 'The album from the event' },
    afterBody: null,
    showQr: false,
  },
} as unknown as SectionOf<'live_gallery'>;

function ctx(
  locale: Locale,
  opts: { album?: string | null; mode?: RenderContext['mode']; gallery?: boolean } = {},
) {
  return {
    mode: opts.mode ?? 'live',
    review: false,
    locale,
    now: NOW,
    publicBaseUrl: 'https://rsvp.example',
    doc: {
      timezone: 'Asia/Jerusalem',
      event: { date: '2026-12-17', startTime: '19:00', endTime: '23:30' },
    },
    // the editor's preview has no gallery address
    liveGallery: opts.gallery === false ? null : { url: UPLOAD, album: opts.album ?? null },
    text: (v: Record<string, string> | null) => (v ? (v[locale] ?? '') : ''),
    t: (key: string) => translate(locale, key as never),
    indexOf: () => 3,
  } as unknown as RenderContext;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the gallery section after the event', () => {
  it.each(LOCALES)('without an album speaks of the gallery and leads to it (%s)', (locale) => {
    const { container } = render(<LiveGalleryView section={section} prev={undefined} ctx={ctx(locale)} />);
    expect(container.querySelector('[data-phase]')!.getAttribute('data-phase')).toBe('after');
    const title = translate(locale, 'liveGallery.feedTitle' as never);
    const cta = translate(locale, 'liveGallery.cta.feed' as never);
    expect(screen.getByRole('heading').textContent).toBe(title);
    expect(container.textContent).toContain(translate(locale, 'liveGallery.feedBody' as never));
    const link = screen.getByRole('link');
    expect(link.textContent).toBe(cta);
    expect(link.getAttribute('href')?.startsWith('/e/noa/upload')).toBe(true);
    // no word of an album: not the hosts' after-event title, not the dictionary's, not "to the album"
    for (const key of ['liveGallery.afterTitle', 'liveGallery.afterBody', 'liveGallery.cta.after'])
      expect(container.textContent).not.toContain(translate(locale, key as never));
    expect(container.textContent).not.toContain('האלבום מהאירוע');
    expect(title).not.toBe(translate(locale, 'liveGallery.afterTitle' as never));
    expect(cta).not.toBe(translate(locale, 'liveGallery.cta.after' as never));
  });

  it('with an album promises the album and leads to it', () => {
    render(<LiveGalleryView section={section} prev={undefined} ctx={ctx('he', { album: ALBUM })} />);
    expect(screen.getByRole('heading').textContent).toBe('האלבום מהאירוע');
    const link = screen.getByRole('link');
    expect(link.textContent).toBe(translate('he', 'liveGallery.cta.after'));
    expect(link.getAttribute('href')?.startsWith('/e/noa/album')).toBe(true);
  });

  it('the editor shows the hosts’ words for after the event, to edit them', () => {
    const { container } = render(
      <LiveGalleryView section={section} prev={undefined} ctx={ctx('he', { mode: 'editor' })} />,
    );
    const heading = screen.getByRole('heading');
    expect(heading.textContent).toBe('האלבום מהאירוע');
    expect(heading.getAttribute('data-edit-path')).toBe('sections.3.data.afterTitle');
    expect(container.textContent).toContain(translate('he', 'liveGallery.cta.after'));
  });
});

// The QR switch (council m73-d2): on a wide screen the QR code shows beside the button — in the
// editor's preview too, where there is no gallery address yet (the site's address stands in), so the
// hosts see the switch work.
describe('the QR code beside the button', () => {
  beforeEach(() => {
    // a computer's screen, and the section in view
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    window.IntersectionObserver = class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        this.callback(
          [{ isIntersecting: true, target } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        );
      }
      disconnect() {}
    } as unknown as typeof IntersectionObserver;
  });
  const qr = { ...section, data: { ...section.data, showQr: true } } as SectionOf<'live_gallery'>;

  it('the editor’s preview shows it when the switch is on', async () => {
    const { container } = render(
      <LiveGalleryView section={qr} prev={undefined} ctx={ctx('he', { mode: 'editor', gallery: false })} />,
    );
    await waitFor(() => expect(container.querySelector('.lg-qr svg')).not.toBeNull());
    expect(container.querySelector('.lg-qr [role="img"]')!.getAttribute('aria-label')).toBe(
      translate('he', 'liveGallery.qrLabel'),
    );
    expect(container.querySelector('.lg-qr figcaption')!.textContent).toBe(
      translate('he', 'liveGallery.qrAfter'),
    );
  });

  it('the editor’s preview shows none when the switch is off', async () => {
    const { container } = render(
      <LiveGalleryView
        section={section}
        prev={undefined}
        ctx={ctx('he', { mode: 'editor', gallery: false })}
      />,
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector('.lg-qr')).toBeNull();
  });

  it('a guest on a computer gets it, for the gallery’s address', async () => {
    const { container } = render(<LiveGalleryView section={qr} prev={undefined} ctx={ctx('he')} />);
    await waitFor(() => expect(container.querySelector('.lg-qr svg')).not.toBeNull());
  });
});
