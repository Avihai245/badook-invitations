import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UiLocale } from '@/lib/i18n/app';

// The English site: the tab's title on the pages that follow the visitor's UI language (the default
// one, and a "not found" from notFound(), were Hebrew on English pages), and the home page's dates.

vi.mock('server-only', () => ({}));
const state = vi.hoisted(() => ({ locale: 'en' as UiLocale }));
vi.mock('@/lib/i18n/server', async () => {
  const { dictFor } = await import('@/lib/i18n/dict');
  return {
    getUiLocale: async () => state.locale,
    getUi: async () => ({ locale: state.locale, t: dictFor(state.locale) }),
  };
});
vi.mock('@/features/site/SiteRoot', () => ({ SiteRoot: () => null }));
vi.mock('@/lib/supabase/session', () => ({ getSessionUser: async () => null }));

const layout = await import('@/app/(site)/layout');
const notFound = await import('@/app/(site)/not-found');
const { siteEn } = await import('@/lib/i18n/site.en');
const { siteHe } = await import('@/lib/i18n/site.he');

describe('the site’s titles', () => {
  beforeEach(() => {
    state.locale = 'en';
  });

  it('English: the default title and a “not found” are in English', async () => {
    expect(await layout.generateMetadata()).toMatchObject({
      title: { default: 'Badook — Digital invitations', template: '%s · Badook' },
      robots: { index: false, follow: false },
    });
    expect(await notFound.generateMetadata()).toEqual({ title: { absolute: 'Page not found · Badook' } });
  });

  it('Hebrew: as before, and a “not found” says so', async () => {
    state.locale = 'he';
    expect(await layout.generateMetadata()).toMatchObject({
      title: { default: 'Badook — הזמנות דיגיטליות', template: '%s · Badook' },
    });
    expect(await notFound.generateMetadata()).toEqual({ title: { absolute: 'העמוד לא נמצא · Badook' } });
  });
});

describe('the home page’s scenes', () => {
  it('write the date day first in English too, as the designs’ posters beside them do', () => {
    expect(siteEn.scenes.date).toBe('17.06.2027');
    expect(siteEn.scenes.date).toBe(siteHe.scenes.date);
  });
});
