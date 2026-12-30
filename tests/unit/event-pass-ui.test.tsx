import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { FEATURES, NO_OVERRIDES } from '@/features/flags/features';
import { PlanCards } from '@/features/site/PlanCards';
import { refundsDoc } from '@/features/legal/v2/refunds';
import { termsDoc } from '@/features/legal/v2/terms';
import type { LegalContext } from '@/features/legal/types';
import { he } from '@/lib/i18n/app.he';

// The package for one event: what it opens on its event, and that nothing is said of it while it isn't sold.

vi.mock('server-only', () => ({}));
let row: Record<string, unknown> = {};
vi.mock('@/lib/supabase/server', () => ({
  serviceDb: () => ({ rpc: async () => ({ data: row, error: null }) }),
}));
const { featureInput, eventExtras } = await import('@/features/flags/server');
const { effectiveFeatures } = await import('@/features/flags/features');

const base = {
  overrides: {},
  ownerId: 'u1',
  ownerEmail: 'a@x.test',
  planStatus: 'active',
  planRenewsAt: null,
};
const until = '2027-01-01T22:00:00Z';
const featuresWith = async (more: Record<string, unknown>) => {
  row = { ...base, plan: 'free', ...more };
  const input = (await featureInput('e1'))!;
  return {
    plan: input.plan,
    has: effectiveFeatures({ ...input, available: new Set(FEATURES), overrides: NO_OVERRIDES }),
  };
};

describe('on its event', () => {
  it('opens what Pro has, and not what only Business has', async () => {
    const free = await featuresWith({ pass: null });
    expect(free.plan).toBe('free');
    expect(free.has.has('rsvp')).toBe(false);
    const own = await featuresWith({ pass: { until } });
    const pro = await featuresWith({ plan: 'pro' });
    expect(own.plan).toBe('pro');
    expect([...own.has].sort()).toEqual([...pro.has].sort());
    expect(own.has.has('checkin')).toBe(false);
    expect(await eventExtras('e1')).toEqual({ gift: false, pass: false });
  });
  it('never lowers a higher plan; a database without it yet changes nothing', async () => {
    expect((await featuresWith({ plan: 'business', pass: { until } })).plan).toBe('business');
    expect((await featuresWith({})).plan).toBe('free');
  });
});

describe('where it is sold', () => {
  const t = he;
  const cards = (pass: { price: number } | null) =>
    renderToStaticMarkup(
      <PlanCards t={t} locale="he" prices={{ free: 0, pro: 49, business: 149 }} pass={pass} />,
    );
  it('a card right after Free; without it the plans are as they were', () => {
    const order = (html: string) => [...html.matchAll(/data-plan="(\w+)"/g)].map((m) => m[1]);
    expect(order(cards(null))).toEqual(['free', 'pro', 'business']);
    expect(cards(null)).not.toContain(t.billing.pass.name);
    const html = cards({ price: 99 });
    expect(order(html)).toEqual(['free', 'event', 'pro', 'business']);
    expect(html).toContain('99');
    expect(html).toContain('300 הודעות וואטסאפ');
    expect(html).toContain('עד 1,000 מוזמנים');
  });
  it('the terms and the refund policy speak of it only then, in both languages', () => {
    const context = (locale: 'he' | 'en', event: number | null) =>
      ({
        locale,
        brand: 'Badook',
        site: 'https://x.test',
        operator: { name: 'X', id: '', address: '', phone: '', email: 'x@x.test' },
        a11y: { name: '', phone: '', email: '', manualReview: '' },
        privacyEmail: 'x@x.test',
        prices: { pro: 49, business: 149, event },
        updated: '',
        version: '2',
        faceSearch: false,
      }) as LegalContext;
    for (const doc of [termsDoc, refundsDoc])
      for (const locale of ['he', 'en'] as const) {
        expect(JSON.stringify(doc(context(locale, null)))).not.toMatch(/99|לאירוע אחד|one event/);
        expect(JSON.stringify(doc(context(locale, 99)))).toMatch(/99/);
      }
  });
});
