// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HintProvider, ToastProvider } from '@/components/app';
import type { PrepareProgress } from '@/features/faces/client/prepare';
import type { FaceHostView } from '@/features/faces/server/api';
import { UiProvider } from '@/lib/i18n/provider';

// Face search in the host's gallery tab (council m70): while it is being prepared, the status line and
// the bar follow the run (not "0 of 10" until it ends); one face in English is "1 face"; and the
// "turn off" confirmation gives the focus back to its button when it closes.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/features/invitations/app/api', () => ({
  hostApi: vi.fn(async () => ({ status: 200, ok: true, body: {} })),
  loginUrl: () => '/login',
}));
let report: ((p: PrepareProgress) => void) | null = null;
let finish: (() => void) | null = null;
vi.mock('@/features/faces/client/prepare', () => ({
  prepareFaces: vi.fn(
    (_id: string, onProgress: (p: PrepareProgress) => void) =>
      new Promise((resolve) => {
        report = onProgress;
        finish = () => resolve({ ok: true, done: 10, faces: 14 });
      }),
  ),
}));

const { FaceSearchCard } = await import('@/features/faces/ui/FaceSearchCard');

const ID = '44444444-4444-4444-8444-444444444444';
const view = (state: Partial<FaceHostView['state']> = {}): FaceHostView => ({
  feature: { on: true, why: null, package: 'vip', plan: 'business' } as FaceHostView['feature'],
  state: {
    eventDate: '2026-12-10',
    timezone: 'Asia/Jerusalem',
    gallery: true,
    photos: 10,
    scanned: 0,
    faces: 0,
    excluded: 0,
    optouts: 0,
    ...state,
  },
  window: { open: true, until: '2027-01-09' },
});

function mount(initial: FaceHostView, locale: 'he' | 'en' = 'he') {
  return render(
    <UiProvider locale={locale}>
      <ToastProvider label="התראה" viewportLabel="התראות" closeLabel="סגירה">
        <HintProvider>
          <FaceSearchCard id={ID} initial={initial} />
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

beforeEach(() => {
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
  report = finish = null;
});

describe('face search card', () => {
  it('the status and the bar follow the run', async () => {
    mount(view());
    const status = screen.getByTestId('face-search-status');
    const bar = () => (status.nextElementSibling!.firstElementChild as HTMLElement).style.width;
    expect(status.textContent).toBe('0 מתוך 10 תמונות מוכנות לחיפוש · 0 פנים');
    fireEvent.click(screen.getByTestId('face-search-prepare'));
    await waitFor(() => expect(report).not.toBeNull());
    act(() => report!({ done: 8, total: 10, phase: 'faces', faces: 11 }));
    expect(screen.getByTestId('face-search-progress').textContent).toContain('8 מתוך 10');
    expect(status.textContent).toBe('8 מתוך 10 תמונות מוכנות לחיפוש · 11 פנים');
    expect(bar()).toBe('80%');
    await act(async () => finish!());
  });

  it('one face in English is "1 face"', () => {
    mount(view({ photos: 1, scanned: 1, faces: 1, excluded: 1 }), 'en');
    expect(screen.getByTestId('face-search-status').textContent).toBe(
      '1 of 1 photos ready for search · 1 face',
    );
    expect(screen.getByText('1 face removed from search at guests’ request')).toBeTruthy();
    cleanup();
    mount(view({ photos: 3, scanned: 3, faces: 4, excluded: 2 }), 'en');
    expect(screen.getByTestId('face-search-status').textContent).toBe(
      '3 of 3 photos ready for search · 4 faces',
    );
    expect(screen.getByText('2 faces removed from search at guests’ request')).toBeTruthy();
  });

  it('closing the "turn off" confirmation gives the focus back to its button', async () => {
    mount(view({ scanned: 10 }));
    const button = screen.getByTestId('face-search-switch-off');
    button.focus();
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(button);
  });
});
