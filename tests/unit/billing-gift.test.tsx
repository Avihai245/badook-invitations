import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { HintProvider, ToastProvider } from '@/components/app';
import { BillingScreen, creditReasons } from '@/features/billing/BillingScreen.client';
import { PLAN_LIMITS, effectivePlan, type PlanId } from '@/features/billing/plans';
import type { BillingPageData } from '@/features/billing/server/billing';
import { UiProvider } from '@/lib/i18n/provider';

// The customer's billing screen (/app/billing) and what the Badook team gave them from the admin
// console: a plan as a gift (it shows as one, has nothing to cancel, and ends by itself), credits
// added or removed by the team, a discount from the team. And the plan's status as the screen tells
// it — following the plan in force (a paid plan whose time is up reads as Free), the last day to pay
// after a failed charge, buying a canceled plan again — and a renewal's credits in the history.

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const NOW = Date.parse('2026-09-27T09:00:00Z');
// a gift through 31 October (Israel): it ends at midnight after it
const GIFT_ENDS = '2026-10-31T22:00:00.000Z';

function page(
  account: Partial<BillingPageData['account']>,
  more: Partial<BillingPageData> = {},
): BillingPageData {
  const base = {
    userId: '11111111-1111-4111-8111-111111111111',
    fullName: 'Dana',
    avatarUrl: null,
    phone: null,
    plan: 'free' as PlanId,
    planStatus: 'active' as const,
    planRenewsAt: null as string | null,
    billingProvider: null as string | null,
    hasSubscription: false,
    credits: 0,
    source: 'signup',
    createdAt: '2026-09-01T00:00:00Z',
    activeInvitations: 1,
    discount: null,
    planPrice: null,
    email: 'dana@example.com',
    admin: false,
    ...account,
  };
  const effective = effectivePlan(base, NOW);
  return {
    account: { ...base, effective, limits: PLAN_LIMITS[effective] },
    prices: { free: 0, pro: 49, business: 149 },
    discount: null,
    packs: [],
    packsNeedPlan: false,
    messagePrice: 0.16,
    mode: 'test',
    stripeTest: false,
    history: { checkouts: [], renewals: [], credits: [] },
    documents: {},
    memories: { price: 22.9, offer: null, subscription: null },
    pass: { price: null, events: [], passes: [] },
    returned: null,
    ...more,
  };
}

const render = (data: BillingPageData) =>
  renderToStaticMarkup(
    <UiProvider locale="en">
      <ToastProvider label="Notice" viewportLabel="Notices" closeLabel="Close">
        <HintProvider>
          <BillingScreen data={data} status={null} />
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );

describe('a plan the Badook team gave as a gift', () => {
  const gift = {
    plan: 'business' as PlanId,
    planStatus: 'canceled' as const,
    planRenewsAt: GIFT_ENDS,
    billingProvider: 'gift',
    planPrice: 0,
  };

  it('shows as a gift until its last day — never as a canceled subscription, with nothing to cancel', () => {
    const html = render(page(gift));
    expect(html).toContain('data-testid="plan-gift"');
    expect(html).toContain('A gift from the Badook team until 31 October 2026 (inclusive), with no charge.');
    expect(html).not.toContain('Canceled: active until');
    expect(html).not.toContain('Cancel subscription');
    expect(html).not.toContain('Move to Free');
    // no "monthly price" of ₪0
    expect(html).not.toContain('data-testid="plan-price"');
    // (a subscription the customer canceled still says so, and one they pay for can be canceled)
    const canceled = render(page({ ...gift, billingProvider: 'payplus', planPrice: 149 }));
    expect(canceled).toContain('Canceled: active until');
    expect(
      render(page({ ...gift, planStatus: 'active', billingProvider: 'payplus', planPrice: 149 })),
    ).toContain('Cancel subscription');
  });

  it('ends by itself: after the date the account is on the free plan', () => {
    const state = {
      plan: 'business' as PlanId,
      planStatus: 'canceled' as const,
      planRenewsAt: GIFT_ENDS,
      billingProvider: 'gift',
    };
    expect(effectivePlan(state, Date.parse(GIFT_ENDS) - 1)).toBe('business');
    expect(effectivePlan(state, Date.parse(GIFT_ENDS) + 1)).toBe('free');
    // and the screen says Free: no gift, nothing "canceled", no monthly price of ₪0
    const html = render(page({ ...gift, planRenewsAt: '2026-09-20T21:00:00.000Z' }));
    expect(html).toContain('Free, with no time limit');
    expect(html).not.toContain('data-testid="plan-gift"');
    expect(html).not.toContain('Canceled');
    expect(html).not.toContain('data-testid="plan-price"');
    expect(html).not.toContain('Cancel subscription');
  });
});

describe('invoices', () => {
  it('a payment with an invoice links to it; one without doesn’t', () => {
    const checkout = (id: string) => ({
      id,
      userId: 'u',
      product: 'credits_100' as const,
      amount: 16,
      provider: 'stripe',
      providerRef: null,
      status: 'paid' as const,
      createdAt: '2026-12-30T10:00:00Z',
      completedAt: '2026-12-30T10:01:00Z',
    });
    const html = render(
      page(
        {},
        {
          history: { checkouts: [checkout('a'), checkout('b')], renewals: [], credits: [] },
          documents: { a: 'https://pay.stripe.com/invoice/a/pdf' },
        },
      ),
    );
    expect(html.match(/href="https:\/\/pay\.stripe\.com[^"]*"/g)).toEqual([
      'href="https://pay.stripe.com/invoice/a/pdf"',
    ]);
    expect(html).toContain('aria-label="Invoice: 100 WhatsApp messages, ');
  });
});

describe('the team’s credits and discounts', () => {
  it('credits the team added or removed say so', () => {
    const html = render(
      page(
        { credits: 40 },
        {
          history: {
            checkouts: [],
            renewals: [],
            credits: [
              { delta: 50, reason: 'support', at: '2026-09-26T10:00:00Z' },
              { delta: -10, reason: 'support', at: '2026-09-25T10:00:00Z' },
            ],
          },
        },
      ),
    );
    expect(html).toContain('Added by the Badook team');
    expect(html).toContain('Removed by the Badook team');
  });

  it('a discount from the team is never credited to Badook Events', () => {
    const discount = { percent: 20, until: null, note: 'spring', source: 'admin' };
    const html = render(
      page(
        { discount },
        {
          discount: {
            percent: 20,
            until: null,
            source: 'admin',
            prices: { free: 0, pro: 39.2, business: 119.2 },
          },
        },
      ),
    );
    expect(html).toContain('20% off the plans');
    expect(html).toContain('From the Badook team');
    expect(html).not.toContain('Courtesy of Badook Events');
  });
});

// ─── the plan's status follows the plan in force ─────────────────────────────────────────────────

const DAY = 86_400_000;
const at = (days: number) => new Date(NOW + days * DAY).toISOString();
const pro = (over: Partial<BillingPageData['account']> = {}, more: Partial<BillingPageData> = {}) =>
  page(
    {
      plan: 'pro',
      planStatus: 'active',
      planRenewsAt: at(16),
      billingProvider: 'stripe',
      hasSubscription: true,
      ...over,
    },
    more,
  );
// the action at the bottom of a plan's card
const card = (html: string, plan: PlanId) => {
  const start = html.indexOf(`data-plan="${plan}"`);
  expect(start).toBeGreaterThan(-1);
  const end = html.indexOf('data-plan=', start + 10);
  return html.slice(start, end === -1 ? undefined : end);
};
// the "Your plan" box under the plans (not the heading of the plan in force above them)
const marked = (html: string, plan: PlanId) => card(html, plan).includes('>Your plan<');

describe('a paid plan in force', () => {
  it('renews on its date and can be canceled; the higher plan is a switch', () => {
    const html = render(pro());
    expect(html).toContain('Renews on 13 October 2026');
    expect(html).toContain('Cancel subscription');
    expect(marked(html, 'pro')).toBe(true);
    expect(card(html, 'business')).toContain('Switch to Business');
    expect(card(html, 'free')).toContain('Move to Free');
  });
});

describe('a paid plan whose time is up reads as Free (m86-d1)', () => {
  it('canceled, and its period over: Free with no date, no "Canceled", nothing to cancel', () => {
    const html = render(pro({ planStatus: 'canceled', planRenewsAt: at(-1) }));
    expect(html).toContain('Free, with no time limit');
    expect(html).not.toContain('Canceled');
    expect(html).not.toContain('26 September 2026');
    expect(html).not.toContain('Cancel subscription');
    expect(marked(html, 'free')).toBe(true);
    expect(card(html, 'pro')).toContain('Upgrade to Pro');
    expect(card(html, 'business')).toContain('Upgrade to Business');
  });

  it('a renewal that never came, past the grace days: Free, no renewal date, no cancel button', () => {
    const html = render(pro({ planRenewsAt: at(-20), planPrice: 39.2 }));
    expect(html).toContain('Free, with no time limit');
    expect(html).not.toContain('Renews on');
    expect(html).not.toContain('Cancel subscription');
    expect(html).not.toContain('Move to Free');
    // nor the monthly price of a plan that is not charged any more
    expect(html).not.toContain('data-testid="plan-price"');
    expect(marked(html, 'free')).toBe(true);
    expect(card(html, 'pro')).toContain('Upgrade to Pro');
  });

  it('a failed charge, past the grace days: Free, no "Failed" badge, nothing to pay again', () => {
    const html = render(pro({ planStatus: 'past_due', planRenewsAt: at(-20) }));
    expect(html).toContain('Free, with no time limit');
    expect(html).not.toContain('Failed');
    expect(html).not.toContain('Pay again');
    expect(html).not.toContain('Cancel subscription');
  });
});

describe('a failed monthly charge, in its grace days (m86-d2)', () => {
  it('the last day to pay is the end of the grace days, not the renewal date that passed', () => {
    // renewed on 25 September; 14 grace days: in force until 9 October
    const html = render(pro({ planStatus: 'past_due', planRenewsAt: at(-2) }));
    expect(html).toContain(
      'The last charge didn’t go through. Try again or update your payment method by 9 October 2026.',
    );
    expect(html).not.toContain('25 September 2026');
    expect(html).toContain('Failed');
    expect(card(html, 'pro')).toContain('Pay again');
  });
});

describe('a canceled plan, still in force (m86-d3)', () => {
  it('its card still says it is the plan in force, and offers to buy it again — as a new payment', () => {
    const html = render(pro({ planStatus: 'canceled' }));
    expect(html).toContain('Canceled: active until 13 October 2026, then free');
    expect(html).not.toContain('Cancel subscription');
    const own = card(html, 'pro');
    expect(own).toContain('data-testid="plan-renew"');
    expect(own).toContain('>Your plan<');
    expect(own).toContain('Renew Pro (new payment)');
    expect(card(html, 'business')).toContain('Upgrade to Business');
    expect(card(html, 'free')).not.toContain('Move to Free');
  });

  it('a canceled Business: the lower plan is a switch, not an upgrade', () => {
    const html = render(pro({ plan: 'business', planStatus: 'canceled' }));
    expect(card(html, 'business')).toContain('Renew Business (new payment)');
    expect(card(html, 'pro')).toContain('Switch to Pro');
    expect(card(html, 'pro')).not.toContain('Upgrade to Pro');
  });

  it('a gift has nothing to buy again (it is not a canceled subscription)', () => {
    const html = render(
      pro({ plan: 'business', planStatus: 'canceled', billingProvider: 'gift', planRenewsAt: GIFT_ENDS }),
    );
    expect(html).not.toContain('Renew Business');
    expect(marked(html, 'business')).toBe(true);
  });
});

describe('a renewal’s credits in the history (m86-d0)', () => {
  // billing_apply records a renewal's credits as a 'purchase', written with the renewal itself
  const renewedAt = '2026-09-26T10:00:00.123456+00:00';
  const history: BillingPageData['history'] = {
    checkouts: [],
    renewals: [
      { product: 'pro', amount: 49, status: 'paid', at: renewedAt },
      { product: 'pro', amount: 49, status: 'failed', at: '2026-09-20T10:00:00.5+00:00' },
    ],
    credits: [
      { delta: 50, reason: 'purchase', at: renewedAt },
      { delta: 100, reason: 'purchase', at: '2026-09-21T08:00:00.25+00:00' },
      // nothing paid at the failed renewal's moment, but a purchase that happened then stays one
      { delta: 300, reason: 'purchase', at: '2026-09-20T10:00:00.5+00:00' },
      { delta: -1, reason: 'whatsapp_send', at: '2026-09-19T08:00:00+00:00' },
      { delta: 50, reason: 'plan_grant', at: '2026-08-26T10:00:00+00:00' },
    ],
  };

  it('a paid renewal’s credits are the plan’s monthly credits; packs stay purchases', () => {
    expect(creditReasons(history)).toEqual([
      'plan_grant',
      'purchase',
      'purchase',
      'whatsapp_send',
      'plan_grant',
    ]);
  });

  it('the history says so', () => {
    const html = render(pro({}, { history }));
    expect(html.match(/>Monthly plan credits</g)).toHaveLength(2);
    expect(html.match(/>Purchase</g)).toHaveLength(2);
  });
});
