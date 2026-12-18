// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import type { HostAiView } from '@/features/ai-photos/types';
import { AiPhotosSetup } from '@/features/ai-photos/ui/AiPhotosSetup';
import { UiProvider } from '@/lib/i18n/provider';

// The AI photos' people of honor: each card's title follows the screen's language when the invitation
// has it, as the header and the sidebar do — "Noa", not "נועה", on the English screen (m89-d2).

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/app/invitations/x/gallery/ai',
}));

const view = (locales: HostAiView['event']['locales']): HostAiView =>
  ({
    id: '89898989-8989-4898-8989-898989898989',
    slug: 'noa-and-itay',
    feature: { on: true, why: null, package: 'event', plan: 'pro' },
    settings: { enabled: false, perGuest: 3, perEvent: 100, toGallery: false, consentAt: null },
    people: [],
    counts: { done: 0, used: 0, blocked: 0 },
    gallery: true,
    event: { eventType: 'wedding', locales, defaultLocale: locales[0]! },
    roles: ['bride', 'groom'],
    suggested: [
      { role: 'bride', name: { he: 'נועה', en: 'Noa' } },
      { role: 'groom', name: { he: 'איתי', en: 'Itay' } },
    ],
  }) as unknown as HostAiView;

function show(ui: 'he' | 'en', locales: HostAiView['event']['locales']) {
  return render(
    <UiProvider locale={ui}>
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <AiPhotosSetup initial={view(locales)} />
      </ToastProvider>
    </UiProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ ok: true, photos: [] }), { status: 200 })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the people of honor’s cards', () => {
  it('on the English screen of a Hebrew + English invitation: their English names', () => {
    show('en', ['he', 'en']);
    expect(screen.getByText('Noa')).toBeTruthy();
    expect(screen.getByText('Itay')).toBeTruthy();
    expect(screen.queryByText('נועה')).toBeNull();
  });

  it('on the Hebrew screen: their Hebrew names', () => {
    show('he', ['he', 'en']);
    expect(screen.getByText('נועה')).toBeTruthy();
    expect(screen.queryByText('Noa')).toBeNull();
  });

  it('an invitation without the screen’s language: its first language', () => {
    show('en', ['he']);
    expect(screen.getByText('נועה')).toBeTruthy();
  });
});
