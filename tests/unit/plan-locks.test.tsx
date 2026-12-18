// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HintProvider, ToastProvider } from '@/components/app';
import type { InvitationDocument } from '@/features/invitations/contracts/types';
import { EditorProvider, type EditorFeatures } from '@/features/invitations/editor/state/EditorProvider';
import { FIXTURES } from '@/features/invitations/templates/demo';
import { requireTemplate } from '@/features/invitations/templates/registry';
import { fmt } from '@/lib/i18n/app';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The locks name the plan the host can buy — Pro or Business, as the billing page and the pricing do —
// never an internal package (Basic / Premium / VIP), in Hebrew and in English (council m88-d2); and
// each offers the way to that plan: reading aloud (m88-d1), the automatic translation (m88-d3).

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/app',
}));

const { EventDayOff } = await import('@/features/event-day/ui/EventDayOff');
const { StudioEntry } = await import('@/features/art-direction/ui/StudioEntry');
const { VoiceCard } = await import('@/features/voice/ui/VoiceCard');
const { LanguagesPanel } = await import('@/features/invitations/editor/panels/LanguagesPanel');

const he = dictFor('he');

/** every string of a dictionary, with where it is */
function strings(value: unknown, path = ''): [string, string][] {
  if (typeof value === 'string') return [[path, value]];
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([k, v]) => strings(v, path ? `${path}.${k}` : k));
  return [];
}

describe('the plans by their names', () => {
  it('no text of the app names a package for a plan', () => {
    for (const locale of ['he', 'en'] as const) {
      const offenders = strings(dictFor(locale)).filter(
        ([, s]) =>
          s.includes('{package}') ||
          /חבילת (Basic|Premium|VIP)\b/.test(s) ||
          /\b(Basic|Premium|VIP) (package|plan)\b/.test(s),
      );
      expect(offenders, locale).toEqual([]);
    }
  });
});

function ui(children: ReactNode) {
  return render(
    <UiProvider locale="he">
      <ToastProvider label="התראה" viewportLabel="התראות" closeLabel="סגירה">
        <HintProvider>{children}</HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

const doc = () => structuredClone(FIXTURES['wedding-he-en']) as InvitationDocument;

function editor(features: EditorFeatures, children: ReactNode) {
  const d = doc();
  const { manifest, defaults } = requireTemplate(d.templateId);
  return ui(
    <EditorProvider
      initialDoc={d}
      initialMeta={{
        id: '55555555-5555-4555-8555-555555555555',
        slug: d.share.slug,
        status: 'draft',
        version: 0,
        publishedAt: null,
        unpublishedChanges: false,
      }}
      template={manifest}
      defaults={defaults}
      bases={{ templateMedia: '', uploads: '' }}
      publicBaseUrl="https://badook.test"
      initialLocale="he"
      features={features}
    >
      {children}
    </EditorProvider>,
  );
}

const BASE: EditorFeatures = { removeBranding: false, premiumTemplates: false };

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ ok: false }), { status: 404 })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('each lock names its plan and leads to it', () => {
  it('the event day: Business', () => {
    ui(<EventDayOff id="x" reason="plan" plan="business" />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      fmt(he.eventDay.off.title, { plan: 'Business' }),
    );
    expect(screen.getByTestId('upgrade-link').getAttribute('href')).toBe('/app/billing?plan=business');
  });

  it('"design it for me": Business', () => {
    ui(<StudioEntry access="plan" cinematic={false} />);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      fmt(he.studio.art.offTitle, { plan: 'Business' }),
    );
    expect(screen.getByRole('link', { name: he.studio.art.offCta }).getAttribute('href')).toBe(
      '/app/billing?plan=business',
    );
  });

  it('reading the invitation aloud: Pro, with the way to it (beside the editor)', () => {
    editor({ ...BASE, voice: 'plan' }, <VoiceCard />);
    const upsell = screen.getByTestId('voice-upsell');
    expect(upsell.textContent).toContain(fmt(he.studio.voice.offPlan, { plan: 'Pro' }));
    const link = within(upsell).getByRole('link', { name: /שדרוג ל־Pro/ });
    expect(link.getAttribute('href')).toBe('/app/billing?plan=pro');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('the automatic translation, when the plan lacks it: a line with the way to Pro', () => {
    editor({ ...BASE, translate: 'plan' }, <LanguagesPanel />);
    const upsell = screen.getByTestId('translate-upsell');
    expect(upsell.textContent).toContain(fmt(he.editor.f.languages.translateLocked, { plan: 'Pro' }));
    expect(
      within(upsell)
        .getByRole('link', { name: /שדרוג ל־Pro/ })
        .getAttribute('href'),
    ).toBe('/app/billing?plan=pro');
  });

  it('…and nothing when it is off for another reason (or on)', () => {
    editor(BASE, <LanguagesPanel />);
    expect(screen.queryByTestId('translate-upsell')).toBeNull();
  });
});
