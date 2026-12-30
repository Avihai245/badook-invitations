import { describe, expect, it, vi } from 'vitest';
import { eventLimits, GIFT_GUESTS, limitsWithPasses, PLAN_LIMITS } from '@/features/billing/plans';
import { effectiveFeatures, FEATURES, NO_OVERRIDES, whyOff } from '@/features/flags/features';
import { openGift, type GiftDeps, type GiftRecord } from '@/features/partner/gifts';

// The venue's gift: the partner API's POST /gifts, and what the gift adds to its event.

const record = (over: Partial<GiftRecord> = {}): GiftRecord => ({
  created: true,
  token: 'tok_en-1234567890123456789012',
  claimed: false,
  revoked: false,
  ...over,
});
const deps = (answer: GiftRecord | null = record(), rate = true) => {
  const open = vi.fn<GiftDeps['open']>(async () => answer);
  return { site: 'https://rsvp.test', rateHit: async () => rate, open };
};
const BODY = { dealId: 'be-lead-1', venueId: 'be-biz-1' };

describe('POST /gifts', () => {
  it('opens a gift: a link to its page, with a fresh long secret', async () => {
    const d = deps();
    const res = await openGift({ ...BODY, eventDate: '2027-06-01', createdBy: { id: 'be-7', name: '' } }, d);
    expect(res).toEqual({
      status: 201,
      body: {
        ok: true,
        created: true,
        gift: { url: 'https://rsvp.test/gift/tok_en-1234567890123456789012', claimed: false },
      },
    });
    const sent = d.open.mock.calls[0]![0];
    expect(sent).toMatchObject({
      dealId: 'be-lead-1',
      venueId: 'be-biz-1',
      eventDate: '2027-06-01',
      by: { id: 'be-7', name: null },
    });
    expect(sent.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    await openGift(BODY, d);
    expect(d.open.mock.calls[1]![0].token).not.toBe(sent.token);
  });

  it('the same deal again: 200 with the stored link, and whether it was taken', async () => {
    const res = await openGift(BODY, deps(record({ created: false, claimed: true })));
    expect(res).toMatchObject({ status: 200, body: { created: false, gift: { claimed: true } } });
  });

  it('refusals: a bad body, an unknown venue, a gift taken back, the hourly limit', async () => {
    const d = deps();
    // a customer's details are not this call's to send
    expect(await openGift({ ...BODY, email: 'dana@example.com' }, d)).toMatchObject({ status: 400 });
    expect(await openGift({ venueId: 'be-biz-1' }, d)).toMatchObject({
      status: 400,
      body: { fields: ['dealId'] },
    });
    expect(await openGift({ ...BODY, eventDate: '1.6.27' }, d)).toMatchObject({ status: 400 });
    expect(d.open).not.toHaveBeenCalled();
    expect(await openGift(BODY, deps(null))).toMatchObject({
      status: 404,
      body: { code: 'venue_not_found' },
    });
    expect(await openGift(BODY, deps(record({ revoked: true })))).toMatchObject({ status: 409 });
    expect(await openGift(BODY, deps(record(), false))).toMatchObject({ status: 429 });
  });
});

describe('what the gift adds to its event', () => {
  const input = {
    plan: 'free' as const,
    admin: false,
    overrides: NO_OVERRIDES,
    available: new Set(FEATURES),
  };

  it('the replies, seating by hand and planning, and none of the tools that cost on every use', () => {
    const before = effectiveFeatures(input);
    const added = [...effectiveFeatures({ ...input, gift: true })].filter((f) => !before.has(f));
    expect(added.sort()).toEqual(['planning', 'rsvp', 'seating']);
    expect(whyOff('seating', { ...input, gift: true })).toBeNull();
    expect(whyOff('seating', input)).toBe('plan');
    expect(whyOff('seating_auto', { ...input, gift: true })).toBe('plan');
  });

  it('the host still switches a tool off', () => {
    const off = { ...input, gift: true, overrides: { off: ['seating' as const], grant: [] } };
    expect(effectiveFeatures(off).has('seating')).toBe(false);
  });

  it('300 guests and every design; a bigger plan keeps its own size, and nothing else changes', () => {
    expect(eventLimits(PLAN_LIMITS.free, true)).toEqual({
      ...PLAN_LIMITS.free,
      guestsPerInvitation: GIFT_GUESTS,
      premiumTemplates: true,
    });
    expect(eventLimits(PLAN_LIMITS.free, false)).toEqual(PLAN_LIMITS.free);
    expect(eventLimits(PLAN_LIMITS.pro, true)).toEqual(PLAN_LIMITS.pro);
    // a package bought for the event: Pro's for that event, and never less than the plan's own
    expect(eventLimits(PLAN_LIMITS.free, false, true)).toMatchObject({
      guestsPerInvitation: 1000,
      premiumTemplates: true,
      removeBranding: true,
      aiTools: true,
      activeInvitations: 1,
      monthlyCredits: 0,
    });
    expect(eventLimits(PLAN_LIMITS.business, true, true)).toEqual(PLAN_LIMITS.business);
    expect(limitsWithPasses(PLAN_LIMITS.free, 2).activeInvitations).toBe(3);
    expect(limitsWithPasses(PLAN_LIMITS.business, 2).activeInvitations).toBeNull();
  });
});
