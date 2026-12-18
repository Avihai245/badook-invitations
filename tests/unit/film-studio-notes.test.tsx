// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HintProvider, ToastProvider } from '@/components/app';
import { evenBeats } from '@/features/film/beats';
import type { FilmLength } from '@/features/film/config';
import type { FilmView } from '@/features/film/server/api';
import { planFilm, whyShort, type PlanItem } from '@/features/film/timeline';
import type { TrackState } from '@/features/film/ui/useFilmTrack';
import { UiProvider } from '@/lib/i18n/provider';

// The film studio's notes (council m71): a film shorter than the length chosen says why — the song,
// or too few shots (a long song is not blamed); the buttons that can't be used say why, next to them;
// the invitation's song that can't be loaded says so (not "try another file"); "another song" before a
// file is picked asks for one.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/features/invitations/app/api', () => ({
  hostApi: async () => ({ status: 200, ok: true, body: {} }),
  loginUrl: () => '/login',
}));
// no fonts or canvas in jsdom
vi.mock('@/features/film/client/paint', async (original) => ({
  ...(await original<typeof import('@/features/film/client/paint')>()),
  loadCardFonts: async () => undefined,
  paintFrame: () => undefined,
}));
// the song as each test sets it (decoding audio is not what these tests are about)
let trackFor: (source: string, url: string | null) => TrackState = () => ({ status: 'idle' });
vi.mock('@/features/film/ui/useFilmTrack', () => ({
  useFilmTrack: (source: string, url: string | null) => ({ state: trackFor(source, url), pick: vi.fn() }),
}));

const { FilmStudio } = await import('@/features/film/ui/FilmStudio');

const ID = '55555555-5555-4555-8555-555555555555';
const SONG = 'https://x/song.mp3';

/** A decoded song of this many seconds, its beat at 120 per minute. */
function song(seconds: number, source: 'invitation' | 'upload' = 'invitation'): TrackState {
  return {
    status: 'ready',
    source,
    buffer: { duration: seconds } as AudioBuffer,
    analysis: {
      bpm: 120,
      beats: evenBeats(120, seconds),
      downbeat: 0,
      confidence: 1,
      start: 0,
      duration: seconds,
    },
    name: source === 'upload' ? 'long-song.wav' : null,
  };
}

function view(photos: number, music: string | null = SONG): FilmView {
  return {
    id: ID,
    slug: 'noa-itay',
    feature: { on: true, why: null, package: 'vip', plan: 'business' },
    gallery: true,
    items: Array.from({ length: photos }, (_, i) => ({
      id: `p${i}`,
      kind: 'image' as const,
      thumb: `https://x/t${i}.jpg`,
      display: `https://x/d${i}.jpg`,
      video: null,
      width: 1080,
      height: 1920,
      durationMs: null,
      at: new Date(Date.UTC(2026, 5, 18, 17, i)).toISOString(),
      sharpness: 0.8,
      brightness: 0.5,
      aiQuality: null,
      phash: null,
      faces: null,
    })),
    expiresAt: Date.now() + 24 * 3600_000,
    event: {
      locales: ['he'],
      defaultLocale: 'he',
      names: { he: 'נועה & איתי' },
      date: '2026-06-18',
      palette: {
        bg: '#fff',
        surface: '#fff',
        ink: '#111',
        inkMuted: '#555',
        accent: '#a33',
        accentInk: '#fff',
        line: '#ddd',
      },
      fonts: { display: {}, heading: {}, faces: [] },
    },
    music: { url: music, startAt: 0 },
  };
}

async function mount(initial: FilmView, locale: 'he' | 'en' = 'he') {
  const out = render(
    <UiProvider locale={locale}>
      <ToastProvider label="התראה" viewportLabel="התראות" closeLabel="סגירה">
        <HintProvider>
          <FilmStudio initial={initial} />
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
  await act(async () => undefined);
  return out;
}

const lengthButton = (seconds: number) => screen.getByRole('radio', { name: `${seconds} שנ׳` });
const short = () => screen.queryByTestId('film-short')?.textContent ?? null;
const text = (id: string) => screen.getByTestId(id).textContent;
const disabled = (id: string) => (screen.getByTestId(id) as HTMLButtonElement).disabled;

beforeEach(() => {
  window.localStorage.clear();
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
  trackFor = () => ({ status: 'idle' });
});
afterEach(cleanup);

const items = (n: number): PlanItem[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `i${i}`,
    kind: 'image',
    durationMs: null,
    priority: 1 - i / 1000,
  }));
const plan = (songSeconds: number, length: FilmLength, n: number) =>
  planFilm({
    beats: evenBeats(120, songSeconds),
    downbeat: 0,
    bpm: 120,
    trackDuration: songSeconds,
    startAt: 0,
    length,
    items: items(n),
  });

describe('why the film is short', () => {
  it('a long song with few shots: the shots, at every length', () => {
    for (const length of [30, 60, 90] as const) {
      const p = plan(150, length, 5);
      expect(p.duration).toBeLessThan(length - 8);
      expect(whyShort(p, length, 150)).toBe('shots');
    }
  });

  it('a short song with shots enough: the song', () => {
    for (const length of [60, 90] as const) expect(whyShort(plan(40, length, 60), length, 40)).toBe('song');
  });

  it('a short song and even fewer shots: the shots (more of them would make it longer)', () => {
    const p = plan(40, 60, 3);
    expect(p.duration).toBeLessThan(40 - 8);
    expect(whyShort(p, 60, 40)).toBe('shots');
  });

  it('not short: nothing to say; without music, only the shots can make it short', () => {
    expect(whyShort(plan(240, 60, 60), 60, 240)).toBeNull();
    expect(whyShort({ duration: 16, musicOffset: 0 }, 60, Infinity)).toBe('shots');
  });
});

describe('the film studio', () => {
  it('a 150-second song and 5 photos: the note blames the shots, not the song', async () => {
    trackFor = (source) => (source === 'invitation' ? song(150) : { status: 'idle' });
    await mount(view(5));
    for (const seconds of [30, 60, 90]) {
      fireEvent.click(lengthButton(seconds));
      expect(short()).toMatch(/^אין מספיק צילומים לאורך שבחרתם, אז הסרט יהיה כ־\d+ שניות\.$/);
      expect(short()).not.toContain('השיר קצר');
    }
  });

  it('a 40-second song and many photos: the note blames the song', async () => {
    trackFor = (source) => (source === 'invitation' ? song(40) : { status: 'idle' });
    await mount(view(40));
    fireEvent.click(lengthButton(90));
    expect(short()).toMatch(/^השיר קצר מהאורך שבחרתם, אז הסרט יהיה כ־\d+ שניות\.$/);
  });

  it('fewer than 3 shots: the buttons say why they are off', async () => {
    trackFor = (source) => (source === 'invitation' ? song(150) : { status: 'idle' });
    window.localStorage.setItem(
      `badook-film:${ID}`,
      JSON.stringify({ pinned: [], excluded: ['p0'], order: [], length: 30, shape: 'vertical' }),
    );
    await mount(view(3));
    expect(disabled('film-make-button')).toBe(true);
    expect(disabled('film-preview-play')).toBe(true);
    expect(text('film-blocked')).toContain('צריך לפחות 3 צילומים בסרט.');
  });

  it('enough shots and a song: nothing blocks, nothing to explain', async () => {
    trackFor = (source) => (source === 'invitation' ? song(150) : { status: 'idle' });
    await mount(view(40));
    expect(disabled('film-make-button')).toBe(false);
    expect(screen.queryByTestId('film-blocked')).toBeNull();
  });

  it('the invitation’s song can’t be loaded: says so, and how to go on (not "try another file")', async () => {
    trackFor = (source) =>
      source === 'invitation'
        ? { status: 'failed', source: 'invitation', reason: 'fetch' }
        : { status: 'idle' };
    await mount(view(10));
    expect(text('film-music-status')).toContain(
      'לא הצלחנו לטעון את השיר של ההזמנה. בחרו שיר אחר, או סרט בלי מוזיקה.',
    );
    expect(text('film-music-status')).not.toContain('נסו קובץ אחר');
    expect(text('film-blocked')).toContain('לא הצלחנו לטעון את השיר של ההזמנה');
  });

  it('"another song" before a file is picked: asks for one, next to the buttons too', async () => {
    await mount(view(10));
    const music = screen.getByRole('radiogroup', { name: /מוזיקה/ });
    fireEvent.click(within(music).getByRole('radio', { name: 'שיר אחר' }));
    expect(text('film-music-status')).toContain('בחרו קובץ שמע, או סרט בלי מוזיקה.');
    expect(disabled('film-make-button')).toBe(true);
    expect(text('film-blocked')).toContain('בחרו קובץ שמע, או סרט בלי מוזיקה.');
  });

  it('a file that can’t be read still says "try another file"; in English too', async () => {
    trackFor = (source) =>
      source === 'upload' ? { status: 'failed', source: 'upload', reason: 'decode' } : { status: 'idle' };
    await mount(view(10, null), 'en');
    fireEvent.click(screen.getByRole('radio', { name: 'Another song' }));
    expect(text('film-music-status')).toContain(
      'We couldn’t read this song. Try another file (MP3, M4A, WAV).',
    );
  });
});
