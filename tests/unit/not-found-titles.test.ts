import { beforeEach, describe, expect, it, vi } from 'vitest';

// A page that answers "not found" with notFound() keeps the 404's tab title once it is live (council
// r3-n0): the title the browser ends with is the page's own metadata, so a page that is not there (a
// legal document not in force yet, the report and privacy forms before version 2) names itself as the
// 404 does — not the site's default title (m84-d1), nor the preview frame's "Preview" (r33-n1).

vi.mock('server-only', () => ({}));
const state = vi.hoisted(() => ({ active: false, locale: 'en' as 'he' | 'en' }));
vi.mock('@/features/legal/status', () => ({
  legalStatus: () => ({
    requested: false,
    missing: [],
    active: state.active,
    scheduled: false,
    effective: null,
  }),
}));
const session = vi.hoisted(() => ({ user: { id: 'owner' } as { id: string } | null }));
vi.mock('@/lib/supabase/session', () => ({ getSessionUser: async () => session.user }));
vi.mock('@/lib/feature', () => ({ invitationsEnabled: () => true, assertInvitationsEnabled: () => {} }));
vi.mock('@/features/invitations/server/host-db', () => ({
  hostDb: {
    // the owner's invitation, on sahar-bordeaux; its version 1 was on another design
    get: async (id: string, owner: string) =>
      id === 'mine' && owner === 'owner' ? { id, draft: { templateId: 'sahar-bordeaux' } } : null,
    version: async (_id: string, _owner: string, n: number) => (n === 1 ? { templateId: 'kalanit' } : null),
    entry: async () => null,
  },
}));
vi.mock('@/features/invitations/editor/preview/PreviewFrame.client', () => ({ PreviewFrame: () => null }));
vi.mock('@/lib/i18n/server', async () => {
  const { dictFor } = await import('@/lib/i18n/dict');
  return {
    getUi: async () => ({ locale: state.locale, t: dictFor(state.locale) }),
    getUiLocale: async () => state.locale,
  };
});

const { dictFor } = await import('@/lib/i18n/dict');
const refunds = await import('@/app/(site)/refunds/page');
const rules = await import('@/app/(site)/gallery-rules/page');
const report = await import('@/app/(site)/report/page');
const privacyRequest = await import('@/app/(site)/privacy-request/page');
const version = await import('@/app/(site)/legal/[doc]/[version]/page');
const frame = await import('@/app/(invitation)/app/preview-frame/[template]/page');

const none = { searchParams: Promise.resolve({}) };
const titleOf = async (meta: Promise<{ title?: unknown }>) => (await meta).title;

beforeEach(() => {
  state.active = false;
  state.locale = 'en';
  session.user = { id: 'owner' };
});

describe('the tab title of a page that is not found (r3-n0)', () => {
  it('a legal document not in force, the report and privacy forms before version 2: the 404’s title', async () => {
    for (const locale of ['en', 'he'] as const) {
      state.locale = locale;
      const notFound = dictFor(locale).errorPages.notFound.metaTitle;
      expect(await titleOf(refunds.generateMetadata()), `${locale} /refunds`).toBe(notFound);
      expect(await titleOf(rules.generateMetadata()), `${locale} /gallery-rules`).toBe(notFound);
      expect(await titleOf(report.generateMetadata(none)), `${locale} /report`).toBe(notFound);
      expect(await titleOf(privacyRequest.generateMetadata(none)), `${locale} /privacy-request`).toBe(
        notFound,
      );
    }
  });

  it('a version of a document that does not exist, or a document that does not: the 404’s title', async () => {
    const notFound = dictFor('en').errorPages.notFound.metaTitle;
    const params = (doc: string, v: string) => ({ params: Promise.resolve({ doc, version: v }) });
    expect(await titleOf(version.generateMetadata(params('terms', '99')))).toBe(notFound);
    expect(await titleOf(version.generateMetadata(params('no-such-doc', '1')))).toBe(notFound);
  });

  it('the preview frame that is not there: the 404’s title in the visitor’s language, not “Preview”', async () => {
    const meta = (template: string, q: Record<string, string> = {}) =>
      titleOf(
        frame.generateMetadata({ params: Promise.resolve({ template }), searchParams: Promise.resolve(q) }),
      );
    for (const locale of ['he', 'en'] as const) {
      state.locale = locale;
      const t = dictFor(locale);
      const notFound = { absolute: `${t.errorPages.notFound.metaTitle} · ${t.brand}` };
      // someone else's invitation, an unknown design, a version on another design
      expect(await meta('sahar-bordeaux', { invitation: 'someone-elses', lang: 'he' }), locale).toEqual(
        notFound,
      );
      expect(await meta('no-such-design')).toEqual(notFound);
      expect(await meta('sahar-bordeaux', { invitation: 'mine', version: '1' })).toEqual(notFound);
    }
    // the preview itself keeps the layout's title
    expect(await meta('sahar-bordeaux')).toBeUndefined();
    expect(await meta('sahar-bordeaux', { invitation: 'mine' })).toBeUndefined();
    // signed out: on to sign-in, no 404
    session.user = null;
    expect(await meta('sahar-bordeaux', { invitation: 'mine' })).toBeUndefined();
  });
});
