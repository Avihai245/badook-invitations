// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGAL_VERSIONS } from '@/features/legal/registry';
import { withMarketing } from '@/features/legal/marketing';
import type { LegalContext } from '@/features/legal/types';
import { trackedPath } from '@/features/marketing/paths';
import { isNewGoogleAccount } from '@/features/marketing/signup';
import { readConsent, saveConsent } from '@/features/site/consent';
import { parseConsent } from '@/features/site/consent-cookie';

// Marketing measurement (docs/marketing-tracking.md): off until allowed, each step once, nothing on the
// pages with guests' details, and policies that say so.

type Pushed = { event?: string; inv_event_id?: string; inv_params?: Record<string, unknown> | null };
const layer = () => (window as unknown as { dataLayer?: Pushed[] }).dataLayer ?? [];
const sent = () => layer().filter((e) => e.event);

describe('events', () => {
  let m: typeof import('@/features/marketing/events');
  beforeEach(async () => {
    vi.resetModules();
    delete (window as unknown as { dataLayer?: unknown }).dataLayer;
    localStorage.clear();
    m = await import('@/features/marketing/events');
  });

  it('sends nothing before the visitor allowed it, then the page view first and what waited', () => {
    m.marketing('inv_contact');
    expect(layer()).toEqual([]);
    m.startMarketing({ pageView: true });
    expect(sent().map((e) => e.event)).toEqual(['inv_page_view', 'inv_contact']);
    m.startMarketing();
    expect(sent()).toHaveLength(2);
  });

  it('drops what waited when refused, and works again when allowed later', () => {
    m.marketing('inv_contact');
    m.stopMarketing();
    m.marketing('inv_sign_up');
    expect(layer()).toEqual([]);
    m.startMarketing({ pageView: true });
    expect(sent().map((e) => e.event)).toEqual(['inv_page_view']);
  });

  it('counts a purchase once, under its own id, and clears the last event’s values', () => {
    m.startMarketing();
    const buy = () => m.marketing('inv_purchase', { value: 99, currency: 'ILS' }, { once: 'p1' });
    buy();
    buy();
    expect(sent()).toEqual([
      {
        event: 'inv_purchase',
        inv_event_id: 'p1',
        inv_params: { value: 99, currency: 'ILS', content_category: 'invitations' },
      },
    ]);
    m.marketing('inv_contact');
    expect(layer().at(-2)).toEqual({ inv_params: null });
    expect(sent().every((e) => e.event!.startsWith('inv_'))).toBe(true);
  });
});

describe('Google Analytics', () => {
  let m: typeof import('@/features/marketing/events');
  const ga = () =>
    ((window as unknown as { gaLayer?: ArrayLike<unknown>[] }).gaLayer ?? []).map((c) => Array.from(c));
  const events = () => ga().filter((c) => c[0] === 'event');
  beforeEach(async () => {
    vi.resetModules();
    delete (window as unknown as { dataLayer?: unknown }).dataLayer;
    delete (window as unknown as { gaLayer?: unknown }).gaLayer;
    document.head.innerHTML = '';
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    m = await import('@/features/marketing/events');
  });

  it('loads once, only when allowed, and counts each page by its cleaned address', () => {
    const id = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';
    m.marketing('inv_contact');
    expect(ga()).toEqual([]);
    expect(document.querySelector('script')).toBeNull();
    window.history.replaceState(null, '', `/app/invitations/${id}/guests?t=secret&utm_source=mail`);
    m.startAnalytics('G-TEST000000', `/app/invitations/${id}/guests`);
    m.startAnalytics('G-TEST000000', `/app/invitations/${id}/guests`);
    expect(document.querySelectorAll('script')).toHaveLength(1);
    expect(events().map((e) => e[1])).toEqual(['page_view', 'contact']);
    expect(events()[0]![2]).toMatchObject({
      page_location: `${window.location.origin}/app/invitations/:id/guests?utm_source=mail`,
      page_title: '/app/invitations/:id/guests',
    });
    window.history.replaceState(null, '', '/app/billing');
    m.startAnalytics('G-TEST000000', '/app/billing');
    expect(events().at(-1)![2]).toMatchObject({
      page_referrer: `${window.location.origin}/app/invitations/:id/guests?utm_source=mail`,
    });
    expect(JSON.stringify(ga())).not.toMatch(/secret|1b4e28ba/);
    // Google's script starts by itself before it reads "config", so what matters is set before that
    expect(ga().find((c) => c[0] === 'set' && 'send_page_view' in (c[1] as object))![1]).toMatchObject({
      send_page_view: false,
      cookie_prefix: 'rsvp',
    });
    // nothing of it reaches the shared container
    expect(layer()).toEqual([]);
  });

  it('counts a purchase once, beside the container’s own count', () => {
    m.startMarketing();
    m.startAnalytics('G-TEST000000', '/app/billing');
    for (let i = 0; i < 2; i++)
      m.marketing('inv_purchase', { value: 49, currency: 'ILS', content_name: 'pro' }, { once: 'p1' });
    expect(sent()).toHaveLength(1);
    expect(events().slice(1)).toEqual([
      [
        'event',
        'purchase',
        {
          value: 49,
          currency: 'ILS',
          transaction_id: 'p1',
          items: [{ item_id: 'pro', item_name: 'pro', price: 49, quantity: 1 }],
        },
      ],
    ]);
  });

  it('leaves out guests’ pages, gifts, the admin console and other sites’ queries', async () => {
    const a = await import('@/features/marketing/analytics');
    for (const p of ['/', '/signup', '/app/invitations/x/guests']) expect(a.measured(p), p).toBe(true);
    for (const p of ['/i/dana', '/e/t', '/gift/k', '/app/gift/k', '/app/admin', '/review/k', '/auth/confirm'])
      expect(a.measured(p), p).toBe(false);
    const site = 'https://x.test';
    expect(a.analyticsReferrer(`${site}/i/dana-and-noa?g=1`, site)).toBe(`${site}/`);
    expect(a.analyticsReferrer('https://google.com/search?q=dana', site)).toBe('https://google.com/search');
    expect(a.analyticsReferrer('', site)).toBe('');
  });
});

it('starts on the public pages, never on an event’s or a guest’s', () => {
  for (const p of ['/', '/en', '/signup', '/signup/', '/app/billing', '/app/invitations'])
    expect(trackedPath(p), p).toBe(true);
  for (const p of ['/app/invitations/x', '/app/invitations/x/guests', '/i/dana', '/e/t', '/admin', '/reset'])
    expect(trackedPath(p), p).toBe(false);
});

describe('consent', () => {
  it('reads old choices as never asked about marketing, and nonsense as no choice', () => {
    expect(parseConsent('{"v":2,"media":false,"at":"x"}')).toEqual({ v: 2, media: false, at: 'x' });
    expect(parseConsent(encodeURIComponent('{"v":2,"media":true,"marketing":true}'))?.marketing).toBe(true);
    for (const bad of [undefined, '', 'yes', '%', '{"v":1,"media":true}'])
      expect(parseConsent(bad)).toBeNull();
  });
  it('allowing external content alone does not touch the marketing choice', () => {
    saveConsent({ media: false, marketing: false });
    saveConsent({ media: true });
    expect(readConsent()).toMatchObject({ media: true, marketing: false });
  });
});

it('counts a Google sign-in as a sign-up only when it just opened the account', () => {
  const now = Date.parse('2026-12-29T12:00:00Z');
  const user = (created_at: string, provider = 'google') => ({ created_at, app_metadata: { provider } });
  expect(isNewGoogleAccount(user('2026-12-29T11:59:30Z'), now)).toBe(true);
  expect(isNewGoogleAccount(user('2026-12-01T11:59:30Z'), now)).toBe(false);
  expect(isNewGoogleAccount(user('2026-12-29T11:59:30Z', 'email'), now)).toBe(false);
  expect(isNewGoogleAccount(null, now)).toBe(false);
});

describe('policies', () => {
  const context = (locale: 'he' | 'en') =>
    ({
      locale,
      brand: 'Badook',
      site: 'https://invitations.example.com',
      operator: { name: '', id: '', address: '', phone: '', email: '' },
      a11y: { name: '', phone: '', email: '', manualReview: '' },
      privacyEmail: '',
      prices: { pro: 1, business: 2 },
      updated: '',
      version: '1',
      faceSearch: false,
    }) as LegalContext;
  const none = /We do not use advertising or tracking cookies|לא משתמשים בעוגיות פרסום או מעקב/;

  it.each(['1', '2'])('version %s says what is used, and no longer that nothing is', (version) => {
    for (const locale of ['he', 'en'] as const) {
      const c = context(locale);
      const build = (key: 'cookies' | 'privacy') =>
        LEGAL_VERSIONS[key].find((v) => v.version === version)!.build(c);
      expect(JSON.stringify(build('cookies'))).toMatch(none);
      const cookies = withMarketing('cookies', build('cookies'), c);
      expect(JSON.stringify(cookies)).not.toMatch(none);
      expect(cookies.sections.at(-1)!.heading).toMatch(new RegExp(`^${cookies.sections.length}\\. `));
      expect(JSON.stringify(cookies.sections.at(-1))).toMatch(/Meta.*_fbp/);
      expect(JSON.stringify(cookies)).not.toMatch(/Google Analytics/);
      for (const key of ['cookies', 'privacy'] as const)
        expect(JSON.stringify(withMarketing(key, build(key), c, true)), key).toMatch(/Google Analytics/);
      const privacy = withMarketing('privacy', build('privacy'), c).sections.find((s) => s.id === 'cookies')!;
      expect(JSON.stringify(privacy.body)).toMatch(/Tag Manager.*Meta/);
    }
  });
});
