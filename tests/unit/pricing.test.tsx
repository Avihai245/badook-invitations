import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PlanCards } from '@/features/site/PlanCards';
import { PriceCompare } from '@/features/site/PriceCompare';
import { addedBy, cheapestPacks, ourEventPrice, packPrices } from '@/features/site/pricing';
import { dictFor } from '@/lib/i18n/dict';

const PRICES = { free: 0, pro: 49, business: 149 };
const packs = packPrices(0.0353, 3.7);

describe('the pricing section', () => {
  it('buys the cheapest packs that cover the messages', () => {
    expect(packs).toEqual({ 100: 16, 300: 48, 1000: 160 });
    expect(cheapestPacks(0, packs)).toBe(0);
    expect(cheapestPacks(1, packs)).toBe(16);
    expect(cheapestPacks(550, packs)).toBe(96);
    // a big pack that is worth it covers a smaller need
    expect(cheapestPacks(550, { 100: 25, 300: 70, 1000: 90 })).toBe(90);
  });

  it('prices the compared event from the plan and the packs', () => {
    expect(ourEventPrice(49, packs)).toEqual({ messages: 600, packs: 96, total: 145 });
  });

  it('explains each capability once, on the plan that first has it', () => {
    expect(addedBy('free')).toEqual([]);
    expect(addedBy('pro')).toEqual([
      'create',
      'edit',
      'seating_auto',
      'seating_guide',
      'live_gallery',
      'album',
      'planning',
      'analytics',
    ]);
    expect(addedBy('business')).toEqual(['checkin', 'projector', 'auto_reel', 'ai_photos']);
  });

  it.each(['he', 'en'] as const)('leaves no placeholder in the texts (%s)', (locale) => {
    const t = dictFor(locale);
    const html = renderToStaticMarkup(
      <>
        <PlanCards t={t} locale={locale} prices={PRICES} />
        <PriceCompare t={t} locale={locale} prices={PRICES} packs={packs} />
      </>,
    );
    expect(html).not.toMatch(/\{\w+\}/);
    expect(html).toContain('145');
    expect(html).toContain('196');
    expect(html).toContain('479');
  });
});
