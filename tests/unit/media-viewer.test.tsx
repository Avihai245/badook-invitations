// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Locale } from '@/features/invitations/contracts/types';
import type { FeedItem } from '@/features/live-gallery/types';
import { MediaViewer, viewerPosition, type ViewerItem } from '@/features/live-gallery/ui/MediaViewer';
import { GuestTextProvider } from '@/features/live-gallery/ui/guest-text';
import { StoryViewer } from '@/features/live-gallery/ui/guest/StoryViewer';
import { groupStories, type Story } from '@/features/live-gallery/ui/guest/stories';
import { ALBUM_GUEST } from '@/lib/i18n/album-guest';
import { GALLERY_GUEST } from '@/lib/i18n/gallery-guest';
import { liveGalleryEn } from '@/lib/i18n/live-gallery.en';
import { galleryGuestHe } from '@/lib/i18n/gallery-guest.he';
import { liveGalleryHe } from '@/lib/i18n/live-gallery.he';

// The full-screen viewer shared by the album, the gallery (guests' and host's) and face search: its
// counter reads "3 of 51" in every language that labels it, and as a modal it keeps Tab inside itself
// and gives the focus back to what opened it (council m69-d0, m74-d0, m74-d3); the guests' stories
// viewer keeps Tab inside itself too (m73-d1).

const LOCALES: Locale[] = ['he', 'en', 'ru', 'ar', 'fr', 'es', 'am'];

const items: ViewerItem[] = Array.from({ length: 51 }, (_, k) => ({
  id: `p${k}`,
  kind: 'image',
  display: `https://d/${k}.jpg`,
  thumb: `https://t/${k}.jpg`,
  video: null,
  width: 800,
  height: 600,
}));

afterEach(cleanup);

describe('the counter', () => {
  const templates: [string, string][] = [
    ...LOCALES.map((l): [string, string] => [`album ${l}`, ALBUM_GUEST[l].viewer.position]),
    ...LOCALES.map((l): [string, string] => [`gallery ${l}`, GALLERY_GUEST[l].viewer.position]),
    ['host gallery he', liveGalleryHe.viewer.position],
    ['host gallery en', liveGalleryEn.viewer.position],
  ];

  it.each(templates)('%s reads the shown item out of the count', (_, template) => {
    const text = viewerPosition(template, 2, 51);
    expect(text).not.toMatch(/[{}]/);
    expect(text.match(/\d+/g)?.sort()).toEqual(['3', '51']);
  });

  it('the album in Hebrew and English: "3 מתוך 51", "3 of 51"', () => {
    expect(viewerPosition(ALBUM_GUEST.he.viewer.position, 2, 51)).toBe('3 מתוך 51');
    expect(viewerPosition(ALBUM_GUEST.en.viewer.position, 2, 51)).toBe('3 of 51');
  });

  it('follows the photo shown', () => {
    function Album() {
      const [index, setIndex] = useState(2);
      return (
        <MediaViewer
          items={items}
          index={index}
          onIndex={setIndex}
          onClose={() => {}}
          dir="rtl"
          labels={ALBUM_GUEST.he.viewer}
        />
      );
    }
    render(<Album />);
    expect(screen.getByText('3 מתוך 51')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'הבא' }));
    expect(screen.getByText('4 מתוך 51')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'End' });
    expect(screen.getByText('51 מתוך 51')).toBeTruthy();
  });
});

describe('focus', () => {
  function Page({ index = 0 }: { index?: number }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          tile
        </button>
        <button type="button">behind</button>
        {open ? (
          <MediaViewer
            items={items}
            index={index}
            onIndex={() => {}}
            onClose={() => setOpen(false)}
            dir="rtl"
            labels={ALBUM_GUEST.he.viewer}
            footer={() => <button type="button">הורדה</button>}
          />
        ) : null}
      </>
    );
  }
  const active = () =>
    (document.activeElement as HTMLElement | null)?.textContent ||
    document.activeElement?.getAttribute('aria-label');
  const tab = (shiftKey = false) =>
    fireEvent.keyDown(document.activeElement ?? window, { key: 'Tab', shiftKey });

  it('Tab goes round the viewer: past the last button back to the first, never to the page behind', () => {
    render(<Page />);
    const tile = screen.getByRole('button', { name: 'tile' });
    tile.focus();
    fireEvent.click(tile);
    expect(active()).toBe('סגירה');
    // the first photo: "previous" is disabled and skipped; the browser moves on to "next", then the download
    screen.getByRole('button', { name: 'הורדה' }).focus();
    tab();
    expect(active()).toBe('סגירה');
    tab(true);
    expect(active()).toBe('הורדה');
  });

  it('focus that got out of the viewer is brought back in', () => {
    render(<Page index={3} />);
    fireEvent.click(screen.getByRole('button', { name: 'tile' }));
    screen.getByRole('button', { name: 'behind' }).focus();
    tab();
    expect(active()).toBe('סגירה');
    screen.getByRole('button', { name: 'behind' }).focus();
    tab(true);
    expect(active()).toBe('הורדה');
  });

  it('closing gives the focus back to the photo that opened it', () => {
    render(<Page />);
    const tile = screen.getByRole('button', { name: 'tile' });
    tile.focus();
    fireEvent.click(tile);
    expect(screen.getByRole('dialog')).toBeTruthy();
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(tile);
  });
});

describe('the stories viewer keeps the focus too', () => {
  const S = galleryGuestHe.stories;
  const feed: FeedItem[] = [0, 1, 2].map((k) => ({
    id: `s${k}`,
    kind: 'image',
    thumb: `https://t/s${k}.jpg`,
    display: `https://d/s${k}.jpg`,
    video: null,
    width: 800,
    height: 600,
    durationMs: null,
    takenAt: null,
    at: `2026-10-03T18:${10 + k}:00Z`,
    name: 'דנה',
    by: 'aaaa',
  }));
  const stories = groupStories(feed);
  const nameOf = (s: Story) => s.name ?? '';

  function Page() {
    const [open, setOpen] = useState(false);
    return (
      <GuestTextProvider locale="he">
        <button type="button" onClick={() => setOpen(true)}>
          הסטורי של דנה
        </button>
        <button type="button">behind</button>
        {open ? (
          <StoryViewer
            stories={stories}
            startKey={stories[0]!.key}
            nameOf={nameOf}
            onClose={() => setOpen(false)}
            onWatched={() => undefined}
          />
        ) : null}
      </GuestTextProvider>
    );
  }
  const label = () =>
    document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent;
  const tab = (shiftKey = false) =>
    fireEvent.keyDown(document.activeElement ?? window, { key: 'Tab', shiftKey });

  it('Tab goes round its buttons (pause, close, previous, next), never to the page behind', () => {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    render(<Page />);
    const opener = screen.getByRole('button', { name: 'הסטורי של דנה' });
    opener.focus();
    fireEvent.click(opener);
    expect(label()).toBe(S.close);
    screen.getByRole('button', { name: S.next }).focus();
    tab();
    expect(label()).toBe(S.pause);
    tab(true);
    expect(label()).toBe(S.next);
    // focus that got out (a click on the page behind) is brought back in
    screen.getByRole('button', { name: 'behind' }).focus();
    tab();
    expect(label()).toBe(S.pause);
    // closing gives it back to the circle that opened it
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(screen.queryByTestId('story-viewer')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('a dialog opened on top of a viewer keeps its own Tab', () => {
    render(
      <>
        <MediaViewer
          items={items}
          index={0}
          onIndex={() => {}}
          onClose={() => {}}
          dir="rtl"
          labels={ALBUM_GUEST.he.viewer}
        />
        <div role="alertdialog">
          <button type="button">מחיקה</button>
        </div>
      </>,
    );
    const confirm = screen.getByRole('button', { name: 'מחיקה' });
    confirm.focus();
    // not prevented, not pulled into the viewer
    expect(fireEvent.keyDown(confirm, { key: 'Tab' })).toBe(true);
    expect(document.activeElement).toBe(confirm);
  });
});
