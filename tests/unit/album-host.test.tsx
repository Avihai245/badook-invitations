// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HintProvider, ToastProvider } from '@/components/app';
import type { HostAlbumView } from '@/features/album/types';
import { UiProvider } from '@/lib/i18n/provider';

// The album's card and studio for the hosts (council m69): the counts in the singular when there is one,
// when the album opens on the event's clock (not the browser's: these tests run in UTC), the words as
// they were saved (trimmed, the save button back to disabled), and the thank-you dialog's cost line.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

type Answer = { status: number; ok: boolean; body: unknown };
const hostApi = vi.fn<(url: string, init?: { method?: string; body?: unknown }) => Promise<Answer>>();
vi.mock('@/features/invitations/app/api', () => ({
  hostApi: (url: string, init?: { method?: string; body?: unknown }) => hostApi(url, init),
  loginUrl: () => '/login',
}));

const { AlbumCard } = await import('@/features/album/ui/AlbumCard');
const { AlbumStudio } = await import('@/features/album/ui/AlbumStudio');

const ID = '44444444-4444-4444-8444-444444444444';
// 08:00 in Israel the morning after (summer time, UTC+3)
const MORNING = '2026-06-19T05:00:00.000Z';

const view = (over: Partial<NonNullable<HostAlbumView['album']>> = {}, counts = { images: 16, videos: 1 }) =>
  ({
    id: ID,
    slug: 'noa-itay',
    feature: { on: true, why: null, package: 'vip', plan: 'business' },
    gallery: true,
    album: {
      enabled: true,
      state: 'soon',
      opensAt: MORNING,
      custom: false,
      title: {},
      message: {},
      coverItemId: null,
      hiddenItems: [],
      showVideos: true,
      chapters: true,
      url: `https://x/e/noa-itay/album?a=${'a'.repeat(24)}`,
      qr: null,
      ...over,
    },
    counts,
    event: {
      eventType: 'wedding',
      date: '2026-06-18',
      timezone: 'Asia/Jerusalem',
      locales: ['he', 'en'],
      defaultLocale: 'he',
      names: { he: 'נועה & איתי', en: 'Noa & Itay' },
      phrase: { he: 'בחתונה שלנו', en: 'at our wedding' },
    },
  }) as HostAlbumView;

function mount(node: ReactNode, locale: 'he' | 'en' = 'he') {
  return render(
    <UiProvider locale={locale}>
      <ToastProvider label="התראה" viewportLabel="התראות" closeLabel="סגירה">
        <HintProvider>{node}</HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

beforeEach(() => {
  hostApi.mockReset();
  hostApi.mockImplementation(async (url) =>
    url.endsWith('/album/items')
      ? { status: 200, ok: true, body: { items: [], layout: { cover: null, highlights: [], chapters: [] } } }
      : { status: 200, ok: true, body: {} },
  );
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the album card', () => {
  it('counts one video in the singular, and leaves out what there is none of', () => {
    mount(<AlbumCard initial={view()} />);
    expect(screen.getByTestId('album-counts').textContent).toBe('16 תמונות · סרטון אחד באלבום');
    cleanup();
    mount(<AlbumCard initial={view({}, { images: 1, videos: 0 })} />);
    expect(screen.getByTestId('album-counts').textContent).toBe('תמונה אחת באלבום');
    cleanup();
    mount(<AlbumCard initial={view({}, { images: 16, videos: 1 })} />, 'en');
    expect(screen.getByTestId('album-counts').textContent).toBe('16 photos · 1 video in the album');
  });

  it('says when it opens on the event’s clock', () => {
    mount(<AlbumCard initial={view()} />);
    const badge = screen.getByTestId('album-state').textContent ?? '';
    expect(badge).toContain('08:00');
    expect(badge).not.toContain('05:00');
  });

  it('its "view" hint promises only what the link shows', async () => {
    mount(<AlbumCard initial={view()} />);
    const { albumHe } = await import('@/lib/i18n/album.he');
    expect(albumHe.card.openHint).not.toContain('גם לפני שנפתח');
  });
});

describe('the album studio', () => {
  it('the morning after, on the event’s clock', async () => {
    mount(<AlbumStudio initial={view()} />);
    const line = await screen.findByText(/בבוקר שאחרי —/);
    expect(line.textContent).toContain('08:00');
    expect(line.textContent).not.toContain('05:00');
  });

  it('after saving, the fields show what was saved and the button is off again', async () => {
    hostApi.mockImplementation(async (url, init) => {
      if (url.endsWith('/album/items'))
        return {
          status: 200,
          ok: true,
          body: { items: [], layout: { cover: null, highlights: [], chapters: [] } },
        };
      // the server keeps the words trimmed, empty ones left out, in the invitation's languages' order
      const b = init?.body as { title: Record<string, string>; message: Record<string, string> };
      const words = (o: Record<string, string>) =>
        Object.fromEntries(
          (['he', 'en'] as const).map((l) => [l, o[l]?.trim()] as const).filter(([, v]) => v),
        );
      return {
        status: 200,
        ok: true,
        body: { view: view({ title: words(b.title), message: words(b.message) }) },
      };
    });
    mount(<AlbumStudio initial={view({ title: { en: 'Our day' } })} />);
    const words = screen.getByTestId('album-words');
    const title = within(words).getByRole('textbox', { name: 'כותרת' }) as HTMLInputElement;
    const letter = within(words).getByRole('textbox', { name: 'מכתב התודה' }) as HTMLTextAreaElement;
    const save = within(words).getByRole('button', { name: 'שמירה' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.change(title, { target: { value: 'היום שלנו ' } });
    fireEvent.change(letter, { target: { value: '   ' } });
    expect(save.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(save);
    });
    await waitFor(() => expect(title.value).toBe('היום שלנו'));
    expect(letter.value).toBe('');
    expect(save.disabled).toBe(true);

    // only spaces at the end, or a field emptied that was empty: nothing to save
    fireEvent.change(title, { target: { value: 'היום שלנו  ' } });
    expect(save.disabled).toBe(true);
  });
});

describe('the thank-you dialog', () => {
  it('"הודעה אחת · יש לכם קרדיט אחד"', async () => {
    const { SendLinkDialog } = await import('@/features/live-gallery/ui/host/SendLinkDialog');
    hostApi.mockImplementation(async () => ({
      status: 200,
      ok: true,
      body: {
        rows: [
          {
            guestId: 'g1',
            name: 'דנה',
            phone: '+972501234567',
            token: 't'.repeat(24),
            group: null,
            reach: 'ok',
            last: null,
            queued: false,
            language: null,
          },
        ],
        ready: true,
        langs: [{ locale: 'he', code: 'he' }],
        credits: 1,
        unlimited: false,
        link: `https://x/e/noa-itay/album?a=${'a'.repeat(24)}`,
        own: { locale: 'he', locales: ['he'], hosts: { he: 'נועה & איתי' }, phrase: { he: 'בחתונה שלנו' } },
      },
    }));
    mount(<SendLinkDialog id={ID} open onOpenChange={() => {}} kind="album" />);
    expect(await screen.findByText('הודעה אחת · יש לכם קרדיט אחד')).toBeTruthy();
  });
});
