// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withMarketing } from '@/features/legal/marketing';
import { withRecording } from '@/features/legal/recording';
import { LEGAL_VERSIONS } from '@/features/legal/registry';
import type { LegalContext } from '@/features/legal/types';
import { GUEST_TEXT } from '@/features/recording/guest-text';
import { SECRET_PARAMS, areaOf, cleanUrl, recordable } from '@/features/recording/privacy';
import { LOCALES } from '@/features/invitations/contracts/types';
import { readConsent, saveConsent } from '@/features/site/consent';

// Session recordings (docs/session-recording.md): only the pages meant for it, no keys or phones in
// addresses, and policies that say so.

const BASE = 'https://rsvp.example.com/app/invitations';

it('records the site, the app and guests’ pages, never pages whose address is a key or the console', () => {
  for (const p of ['/', '/login', '/app/invitations/x/guests', '/i/dana', '/e/dana/upload', '/e/dana/table'])
    expect(recordable(p), p).toBe(true);
  for (const p of [
    '/gift/abc',
    '/app/gift/abc',
    '/review/abc/he',
    '/auth/continue',
    '/app/admin',
    '/app/admin/users/1',
    '/app/preview-frame/x',
    '/e/dana/projector',
  ])
    expect(recordable(p), p).toBe(false);
  expect(['/', '/app/billing', '/i/x', '/e/x/way'].map(areaOf)).toEqual([
    'site',
    'app',
    'invitation',
    'event',
  ]);
});

it('takes phones, keys and personal links out of addresses, and leaves the others as they are', () => {
  const clean = (href: string) => cleanUrl(href, BASE);
  expect(clean('tel:+972501234567')).toBe('tel:');
  expect(clean('mailto:dana@example.com')).toBe('mailto:');
  expect(clean('https://wa.me/972501234567?text=hi')).toBe('https://wa.me/');
  expect(clean('https://api.whatsapp.com/send?phone=1')).toBe('https://api.whatsapp.com/');
  expect(clean('/i/dana?g=SECRET&lang=he')).toBe('https://rsvp.example.com/i/dana?lang=he');
  expect(clean('/review/SECRET')).toBe('https://rsvp.example.com/');
  expect(clean('https://rsvp.example.com/app/billing?plan=pro')).toBe(
    'https://rsvp.example.com/app/billing?plan=pro',
  );
  expect(clean('https://www.google.com/maps?q=hall')).toBe('https://www.google.com/maps?q=hall');
});

describe('the recorder', () => {
  type W = { clarity?: ((...a: unknown[]) => void) & { q?: unknown[][]; v?: string } };
  const w = window as unknown as W;
  beforeEach(() => {
    vi.resetModules();
    document.head.innerHTML = '';
    delete w.clarity;
    history.replaceState(null, '', '/app/invitations');
  });

  it('loads once, asks for no advertising cookies and always hides texts and keys', async () => {
    const { record } = await import('@/features/recording/recorder');
    record('testproject');
    record('testproject');
    expect([...document.querySelectorAll('script')].map((s) => s.src)).toEqual([
      'https://www.clarity.ms/tag/testproject',
    ]);
    expect(w.clarity!.q![0]).toEqual(['consentv2', { ad_Storage: 'denied', analytics_Storage: 'granted' }]);
    w.clarity!('start', { projectId: 'testproject', content: true, drop: ['x'] });
    expect(w.clarity!.q!.at(-1)).toEqual([
      'start',
      { projectId: 'testproject', content: false, drop: ['x', ...SECRET_PARAMS] },
    ]);
  });

  it('stops before a move to a page that is never recorded, and goes on after it', async () => {
    const { record } = await import('@/features/recording/recorder');
    record('testproject');
    const calls: unknown[][] = [];
    const at: string[] = [];
    w.clarity = Object.assign(
      (...a: unknown[]) => {
        calls.push(a);
        at.push(location.pathname);
      },
      { v: '1' },
    );
    history.pushState(null, '', '/app/admin');
    record('testproject');
    expect(calls[0]).toEqual(['stop']);
    expect(at[0]).toBe('/app/invitations');
    // stopped: Clarity's global is a queue again
    calls.length = 0;
    w.clarity = (...a: unknown[]) => void calls.push(a);
    history.pushState(null, '', '/app/billing');
    record('testproject');
    expect(calls[0]).toEqual(['start', {}]);
  });

  it('does not start on a page that is never recorded', async () => {
    history.replaceState(null, '', '/gift/abc');
    const { record, isRecording } = await import('@/features/recording/recorder');
    record('testproject');
    expect(isRecording()).toBe(false);
    expect(document.querySelector('script')).toBeNull();
  });

  it('a clicked phone link reads clean to Clarity and works as before', async () => {
    const { record } = await import('@/features/recording/recorder');
    record('testproject');
    document.body.innerHTML = '<a href="tel:+972501234567"><b>call</b></a>';
    const a = document.querySelector('a')!;
    const seen: string[] = [];
    const clarity = () => seen.push(a.href);
    document.addEventListener('click', clarity, true);
    a.addEventListener('click', (e) => {
      seen.push(a.href);
      e.preventDefault();
    });
    document.querySelector('b')!.click();
    document.removeEventListener('click', clarity, true);
    expect(seen).toEqual(['tel:', 'tel:+972501234567']);
    expect(a.getAttribute('href')).toBe('tel:+972501234567');
  });
});

it('a guest’s answer about recording leaves the marketing choice as it was', () => {
  saveConsent({ media: true, recording: true });
  expect(readConsent()).toMatchObject({ media: true, recording: true });
  expect(readConsent()?.marketing).toBeUndefined();
  saveConsent({ media: true, marketing: false });
  expect(readConsent()).toMatchObject({ marketing: false, recording: true });
});

it('asks guests in every invitation language', () => {
  expect(Object.keys(GUEST_TEXT).sort()).toEqual([...LOCALES].sort());
});

describe('policies', () => {
  const none = /We do not use advertising or tracking cookies|לא משתמשים בעוגיות פרסום או מעקב/;
  it.each(['1', '2'])('version %s says what is recorded, with and without marketing', (version) => {
    for (const locale of ['he', 'en'] as const) {
      const c = {
        locale,
        brand: 'Badook',
        site: 'https://invitations.example.com',
        operator: { name: '', id: '', address: '', phone: '', email: '' },
        a11y: { name: '', phone: '', email: '', manualReview: '' },
        privacyEmail: '',
        prices: { pro: 1, business: 2 },
        updated: '',
        version,
        faceSearch: false,
      } as LegalContext;
      const build = (key: 'cookies' | 'privacy') =>
        LEGAL_VERSIONS[key].find((v) => v.version === version)!.build(c);
      for (const base of [build('cookies'), withMarketing('cookies', build('cookies'), c)]) {
        const doc = withRecording('cookies', base, c);
        expect(JSON.stringify(doc)).not.toMatch(none);
        expect(doc.sections.at(-1)!.heading).toMatch(new RegExp(`^${doc.sections.length}\\. `));
        expect(JSON.stringify(doc.sections.at(-1))).toMatch(/Clarity.*_clck/);
      }
      const privacy = withRecording('privacy', build('privacy'), c).sections.find((s) => s.id === 'cookies')!;
      expect(JSON.stringify(privacy.body)).toMatch(/Clarity/);
    }
  });
});

describe('where a permission is needed first', () => {
  it('asks in the EEA, the United Kingdom and Switzerland, and only informs elsewhere', async () => {
    const { asksFirstIn } = await import('@/features/site/region');
    for (const z of ['Europe/Paris', 'Europe/London', 'Europe/Zurich', 'Atlantic/Canary', 'Asia/Nicosia'])
      expect(asksFirstIn(z), z).toBe(true);
    for (const z of ['Asia/Jerusalem', 'America/New_York', 'Europe/Moscow', 'UTC', ''])
      expect(asksFirstIn(z), z).toBe(false);
  });

  it('elsewhere runs whatever was chosen', async () => {
    const { measureAllowed } = await import('@/features/site/consent');
    const no = { v: 2 as const, media: false, marketing: false, recording: false, at: '' };
    const zone = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions');
    const at = (timeZone: string) => zone.mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions);
    at('Asia/Jerusalem');
    expect([measureAllowed(null, 'marketing'), measureAllowed(no, 'recording')]).toEqual([true, true]);
    at('Europe/Paris');
    expect([measureAllowed(null, 'marketing'), measureAllowed(no, 'recording')]).toEqual([false, false]);
    expect(measureAllowed({ ...no, marketing: true }, 'marketing')).toBe(true);
    zone.mockRestore();
  });
});
