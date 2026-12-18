// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HintProvider, ToastProvider } from '@/components/app';
import type { HostAiView } from '@/features/ai-photos/types';
import { GuestTextProvider } from '@/features/live-gallery/ui/guest-text';
import { aiPhotosGuestHe as AI } from '@/lib/i18n/ai-photos-guest.he';
import { aiPhotosEn } from '@/lib/i18n/ai-photos.en';
import { UiProvider } from '@/lib/i18n/provider';

// AI photos with the hosts (council m72): the guest's studio when the hosts removed the person the guest
// chose meanwhile (a clear message, and the list catches up), the example in the request box (fits a
// bride as well as a groom), and the host's card counting one photo in the singular.

const NOA = { id: 'p-noa', role: 'bride', name: { he: 'נועה', en: 'Noa' }, photo: true };
const ITAY = { id: 'p-itay', role: 'groom', name: { he: 'איתי', en: 'Itay' }, photo: true };

const state = (people: object[]) => ({
  status: 200,
  ok: true,
  body: { ai: { people, perGuest: 3, left: 3, eventFull: false, toGallery: true, mine: [] } },
});

const calls: { path: string; body: Record<string, unknown> }[] = [];
let people: object[] = [NOA, ITAY];
vi.mock('@/features/live-gallery/client/api', () => ({
  galleryApi: vi.fn(async (path: string, body: Record<string, unknown>) => {
    calls.push({ path, body });
    if (path === '/api/gallery/ai/state') return state(people);
    if (path === '/api/gallery/ai/create') {
      const ids = people.map((p) => (p as { id: string }).id);
      return (body.people as string[]).some((id) => ids.includes(id))
        ? { status: 200, ok: true, body: { id: '11111111-1111-4111-8111-111111111111', left: 2 } }
        : { status: 400, ok: false, body: { ok: false, code: 'no_people' } };
    }
    return { status: 200, ok: true, body: {} };
  }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const { AiPhotoStudio } = await import('@/features/ai-photos/ui/AiPhotoStudio');
const { AiPhotosCard } = await import('@/features/ai-photos/ui/AiPhotosCard');

afterEach(() => {
  cleanup();
  calls.length = 0;
  people = [NOA, ITAY];
});

async function openStudio() {
  render(
    <GuestTextProvider locale="he">
      <AiPhotoStudio
        token={'g'.repeat(24)}
        code={() => null}
        uploader="testuploader0123456789"
        guest={null}
        name="דנה"
        eventType="wedding"
        onShared={() => undefined}
      />
    </GuestTextProvider>,
  );
  fireEvent.click(await screen.findByTestId('ai-photos-open'));
  return screen.getByTestId('ai-studio');
}
/** a person's toggle in step 2 (the ideas name them too) */
const person = (studio: HTMLElement, name: string) =>
  within(studio)
    .queryAllByRole('button', { name: new RegExp(name) })
    .find((b) => b.hasAttribute('aria-pressed')) ?? null;

describe('the guest’s studio', () => {
  it('the example in the request box fits a bride: no "כשהוא"', async () => {
    const studio = await openStudio();
    const box = within(studio).getByTestId('ai-prompt') as HTMLTextAreaElement;
    expect(box.placeholder).toBe('למשל: להוסיף את נועה לתמונה עם כוס מים ביד');
    expect(box.placeholder).not.toMatch(/כשהוא|כשהיא|תוסיף/);
  });

  it('a person the hosts removed meanwhile: says so, the list catches up, and the guest chooses again', async () => {
    const studio = await openStudio();
    fireEvent.click(within(studio).getByRole('button', { name: new RegExp(AI.photo.none) }));
    // only Itay
    fireEvent.click(person(studio, 'נועה')!);
    expect(person(studio, 'איתי')!.getAttribute('aria-pressed')).toBe('true');
    fireEvent.change(within(studio).getByTestId('ai-prompt'), { target: { value: 'איתי רוקד על השולחן' } });

    // the hosts remove Itay; the guest asks for the photo
    people = [NOA];
    fireEvent.click(within(studio).getByTestId('ai-create'));
    expect(await within(studio).findByRole('alert')).toHaveProperty('textContent', AI.errors.no_people);
    expect(AI.errors.no_people).not.toBe(AI.errors.generic);
    // the page asked again who is on the list: Itay is gone, nobody is chosen, and asking again waits
    await waitFor(() => expect(person(studio, 'איתי')).toBeNull());
    expect(person(studio, 'נועה')!.getAttribute('aria-pressed')).toBe('false');
    expect((within(studio).getByTestId('ai-create') as HTMLButtonElement).disabled).toBe(true);
    expect(studio.textContent).toContain(AI.need.who);

    // choosing Noa sends Noa only
    fireEvent.click(person(studio, 'נועה')!);
    fireEvent.click(within(studio).getByTestId('ai-create'));
    await waitFor(() => expect(calls.filter((c) => c.path === '/api/gallery/ai/create')).toHaveLength(2));
    expect(calls.filter((c) => c.path === '/api/gallery/ai/create')[1]!.body.people).toEqual(['p-noa']);
  });
});

describe('the host’s card', () => {
  const view = (done: number, used: number): HostAiView => ({
    id: '44444444-4444-4444-8444-444444444444',
    slug: 'noa-itay',
    feature: { on: true, why: null, package: 'vip', plan: 'business' },
    settings: {
      enabled: true,
      perGuest: 3,
      perEvent: 25,
      toGallery: true,
      consentAt: '2026-12-01T10:00:00Z',
    },
    people: [
      { id: 'p-noa', role: 'bride', name: { he: 'נועה' }, description: null, photo: 'https://x/n.jpg' },
    ] as unknown as HostAiView['people'],
    counts: { done, used, blocked: 0 },
    gallery: true,
    event: { eventType: 'wedding', locales: ['he'], defaultLocale: 'he' },
    roles: ['bride', 'groom'],
    suggested: [],
  });
  const card = (locale: 'he' | 'en', done: number, used: number) =>
    render(
      <UiProvider locale={locale}>
        <ToastProvider label="התראה" viewportLabel="התראות" closeLabel="סגירה">
          <HintProvider>
            <AiPhotosCard initial={view(done, used)} />
          </HintProvider>
        </ToastProvider>
      </UiProvider>,
    );

  it('one photo in the singular, more in the plural', () => {
    card('he', 1, 1);
    expect(screen.getByText('תמונה אחת נוצרה · 1 מתוך 25')).toBeTruthy();
    cleanup();
    card('he', 3, 4);
    expect(screen.getByText('3 תמונות נוצרו · 4 מתוך 25')).toBeTruthy();
    cleanup();
    card('en', 1, 1);
    expect(screen.getByText('1 photo made · 1 of 25')).toBeTruthy();
    cleanup();
    card('en', 2, 2);
    expect(screen.getByText('2 photos made · 2 of 25')).toBeTruthy();
  });

  it('an unnamed guest in English: "by a guest", in lower case mid-sentence', () => {
    expect(aiPhotosEn.photos.by.replace('{name}', aiPhotosEn.photos.anonymous)).toBe('by a guest');
  });
});
