import { describe, expect, it, vi } from 'vitest';
import { dictFor } from '@/lib/i18n/dict';

// The tab's title on /app/invitations/new: "New event" on the start wizard (any of its screens), the
// gallery's own on the gallery.

const ui = vi.hoisted(() => ({ locale: 'he' as 'he' | 'en' }));
vi.mock('@/lib/i18n/server', async () => {
  const { dictFor: dict } = await import('@/lib/i18n/dict');
  return { getUi: async () => ({ t: dict(ui.locale), locale: ui.locale }) };
});
vi.mock('server-only', () => ({}));
vi.mock('@/features/agent/server/deps', () => ({ agentAvailable: () => false }));
vi.mock('@/features/billing/server/account', () => ({ isAdminEmail: () => false }));
vi.mock('@/features/flags/server', () => ({ accountFeatures: vi.fn(), deploymentFeatures: vi.fn() }));
vi.mock('@/features/invitations/app/gallery/TemplateGallery', () => ({ TemplateGallery: () => null }));
vi.mock('@/features/invitations/app/onboarding/StartWizard', () => ({ StartWizard: () => null }));
vi.mock('@/lib/supabase/session', () => ({ getSessionUser: async () => null }));

const { generateMetadata } = await import('@/app/(site)/app/(shell)/invitations/new/page');

const titleOf = async (params: Record<string, string>) =>
  (await generateMetadata({ searchParams: Promise.resolve(params) })).title;

describe('the new event page’s title', () => {
  it('is "New event" on the start wizard and the gallery’s own on the gallery', async () => {
    for (const locale of ['he', 'en'] as const) {
      ui.locale = locale;
      const t = dictFor(locale);
      expect(await titleOf({})).toBe(t.start.metaTitle);
      expect(await titleOf({ step: '3' })).toBe(t.start.metaTitle);
      expect(await titleOf({ gallery: '1' })).toBe(t.gallery.title);
      expect(await titleOf({ type: 'wedding' })).toBe(t.gallery.title);
    }
  });
});
