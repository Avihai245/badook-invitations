import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PlanCards } from '@/features/site/PlanCards';
import { PriceCompare } from '@/features/site/PriceCompare';
import { addedBy, planOfRow } from '@/features/site/pricing';
import { dictFor } from '@/lib/i18n/dict';

const PRICES = { free: 0, pro: 49, business: 149 };

describe('the pricing section', () => {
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
        <PriceCompare t={t} locale={locale} prices={PRICES} />
      </>,
    );
    expect(html).not.toMatch(/\{\w+\}/);
    expect(html).toContain(locale === 'he' ? 'בחינם' : 'Free');
    expect(planOfRow('invitation')).toBe('free');
  });

  it.each(['he', 'en'] as const)('says the replies are free only where they are (%s)', (locale) => {
    const t = dictFor(locale);
    const rsvp = t.site.plans.limits.rsvp;
    const cards = (freeRsvp: boolean) =>
      renderToStaticMarkup(<PlanCards t={t} locale={locale} prices={PRICES} freeRsvp={freeRsvp} />)
        .split('data-plan=')
        .slice(1);
    const [free, pro] = cards(false);
    expect(free).not.toContain(rsvp);
    expect(pro).toContain(rsvp);
    const [freeOn, proOn] = cards(true);
    expect(freeOn).toContain(rsvp);
    expect(freeOn).toContain(t.site.plans.freeRsvpBlurb);
    // said once, on the plan that first has it
    expect(proOn).not.toContain(rsvp);
    expect(planOfRow('rsvp')).toBe('pro');
    expect(planOfRow('rsvp', true)).toBe('free');
    expect(planOfRow('seating', true)).toBe('pro');
  });
});
