// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AlbumPageData, AlbumPhoto } from '@/features/album/types';
import { AlbumUnavailable } from '@/features/album/ui/AlbumUnavailable';
import { AlbumView } from '@/features/album/ui/AlbumView';
import { LOCALES } from '@/features/invitations/contracts/types';
import { ALBUM_GUEST } from '@/lib/i18n/album-guest';

// The album's page for guests (council m74): the viewer's counter follows the photo ("2 of 3", in the
// page's language), and "Share the album" shares the album's link, not the place the page was scrolled
// to (#album-letter).

const TOKEN = 'a'.repeat(24);
const photo = (id: string): AlbumPhoto => ({
  id,
  kind: 'image',
  thumb: `https://t/${id}.jpg`,
  display: `https://d/${id}.jpg`,
  video: null,
  width: 800,
  height: 600,
  durationMs: null,
  at: '2026-10-03T18:30:00Z',
  name: null,
});
const data = (): AlbumPageData => ({
  slug: 'noa-itay',
  state: 'open',
  opensAt: null,
  event: {
    eventType: 'wedding',
    date: '2026-10-03',
    timezone: 'Asia/Jerusalem',
    locales: ['he', 'en'],
    defaultLocale: 'he',
    names: { he: 'נועה & איתי', en: 'Noa & Itay' },
    phrase: { he: 'בחתונה שלנו', en: 'at our wedding' },
    palette: {
      bg: '#ffffff',
      surface: '#ffffff',
      ink: '#111111',
      inkMuted: '#555555',
      accent: '#aa3355',
      accentInk: '#ffffff',
      line: '#dddddd',
    },
    fonts: { display: {}, heading: {} },
  },
  title: {},
  message: {},
  items: [photo('item-1'), photo('item-2'), photo('item-3')],
  layout: {
    cover: null,
    highlights: [],
    chapters: [
      {
        key: 'c1',
        label: null,
        auto: 'heart',
        icon: null,
        time: null,
        start: null,
        ids: ['item-1', 'item-2', 'item-3'],
      },
    ],
  },
  expiresAt: 0,
  brand: 'Badook',
});

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 600 });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'Image',
    class {
      src = '';
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('the album page', () => {
  it('the viewer counts the photo shown out of all, in Hebrew and in English', () => {
    render(<AlbumView data={data()} token={TOKEN} lang={null} />);
    fireEvent.click(screen.getAllByRole('button', { name: /^פתיחת תמונה/ })[1]!);
    const viewer = screen.getByRole('dialog');
    expect(within(viewer).getByText('2 מתוך 3')).toBeTruthy();
    fireEvent.click(within(viewer).getByRole('button', { name: 'הבא' }));
    expect(within(viewer).getByText('3 מתוך 3')).toBeTruthy();
    expect(viewer.textContent).not.toMatch(/[{}]/);
    cleanup();

    render(<AlbumView data={data()} token={TOKEN} lang="en" />);
    fireEvent.click(screen.getAllByRole('button', { name: /^Open photo/ })[0]!);
    expect(within(screen.getByRole('dialog')).getByText('1 of 3')).toBeTruthy();
  });

  it('shares the album’s link without the place the page was scrolled to', async () => {
    window.history.replaceState(null, '', `/e/noa-itay/album?a=${TOKEN}#album-letter`);
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<AlbumView data={data()} token={TOKEN} lang={null} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('album-share'));
    });
    expect(writeText).toHaveBeenCalledWith(`http://localhost:3000/e/noa-itay/album?a=${TOKEN}`);
  });
});

// council r69-n0: an album the event's plan no longer includes isn't one the hosts closed
describe('an album that is off', () => {
  it('says the hosts closed it only when they did, in every language of the invitation', () => {
    for (const locale of LOCALES) {
      const t = ALBUM_GUEST[locale];
      expect(t.off.inactive).toBeTruthy();
      expect(t.off.inactive).not.toBe(t.off.body);
      render(<AlbumUnavailable locale={locale} off="inactive" />);
      expect(screen.getByTestId('album-unavailable').textContent).toContain(t.off.inactive);
      expect(screen.getByTestId('album-unavailable').textContent).not.toContain(t.off.body);
      cleanup();
      render(<AlbumUnavailable locale={locale} off="hosts" />);
      expect(screen.getByTestId('album-unavailable').textContent).toContain(t.off.body);
      cleanup();
    }
    render(<AlbumUnavailable locale="he" off="inactive" />);
    expect(screen.getByRole('heading').textContent).toBe('האלבום סגור');
    expect(screen.getByText('האלבום של האירוע לא פעיל כרגע.')).toBeTruthy();
    expect(screen.queryByText(/בעלי השמחה סגרו/)).toBeNull();
  });
});
