import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FEATURES, NO_OVERRIDES, effectiveFeatures, type FeatureInput } from '@/features/flags/features';
import { journey, type HomeFacts } from '@/features/invitations/app/home/journey';
import { availability } from '@/features/invitations/app/messages/shared';
import { withoutRsvp } from '@/features/invitations/lib/rsvp-access';
import { FIXTURES } from '@/features/invitations/templates/demo';
import type { ToolKey } from '@/features/invitations/lib/tools';

// The guests' replies need Pro: without them an event is as if its RSVP section were turned off, and
// nothing the host wrote in it is lost.

vi.mock('server-only', () => ({}));
const featuresFor = vi.fn();
vi.mock('@/features/flags/server', () => ({ featuresFor: () => featuresFor(), featureInput: vi.fn() }));
const { guestDocument, rsvpOffer, rsvpOpen } = await import('@/features/invitations/server/rsvp-access');

const DOC = Object.values(FIXTURES).find((d) => d.sections.some((s) => s.type === 'rsvp' && s.enabled))!;
const input = (over: Partial<FeatureInput> = {}): FeatureInput => ({
  plan: 'free',
  admin: false,
  overrides: NO_OVERRIDES,
  available: new Set(FEATURES),
  ...over,
});

beforeEach(() => {
  featuresFor.mockReset();
});

describe('who has the replies', () => {
  it('Pro and Business, and a free event that was granted them', () => {
    expect(effectiveFeatures(input()).has('rsvp')).toBe(false);
    expect(effectiveFeatures(input({ plan: 'pro' })).has('rsvp')).toBe(true);
    expect(effectiveFeatures(input({ plan: 'business' })).has('rsvp')).toBe(true);
    const kept = input({ overrides: { ...NO_OVERRIDES, grant: ['rsvp'] } });
    expect(rsvpOffer(kept)).toBe('on');
    expect(rsvpOffer(input())).toBe('plan');
    expect(rsvpOffer(null)).toBe('on');
  });
});

describe('the invitation guests get', () => {
  it('comes without the form, with everything written in it kept in the document', async () => {
    featuresFor.mockResolvedValue(new Set());
    const seen = await guestDocument('id', DOC);
    expect(seen.sections.find((s) => s.type === 'rsvp')!.enabled).toBe(false);
    expect(seen.sections.map((s) => s.id)).toEqual(DOC.sections.map((s) => s.id));
    expect(DOC.sections.find((s) => s.type === 'rsvp')!.enabled).toBe(true);
    expect(withoutRsvp(seen)).toBe(seen);
  });
  it('is untouched with the replies, and when the features can’t be read', async () => {
    featuresFor.mockResolvedValue(new Set(['rsvp']));
    expect(await guestDocument('id', DOC)).toBe(DOC);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    featuresFor.mockRejectedValue(new Error('down'));
    expect(await guestDocument('id', DOC)).toBe(DOC);
    expect(await rsvpOpen('id')).toBe(true);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});

describe('the host’s screens', () => {
  const base: HomeFacts = {
    status: 'published',
    unpublishedChanges: false,
    daysLeft: 40,
    guests: 40,
    sent: 40,
    responses: 0,
    planning: null,
    rsvp: false,
  } as HomeFacts;
  const tools = new Set<ToolKey>(['invite']);
  it('the event’s path has no step of the replies, and never leads to them', () => {
    const path = journey('x', base, tools);
    expect(path.steps.map((s) => s.key)).not.toContain('rsvp');
    const over = journey(
      'x',
      { ...base, daysLeft: -1, insights: false },
      new Set<ToolKey>(['invite', 'day']),
    );
    expect(over.steps.map((s) => s.href).filter((h) => h.endsWith('/responses'))).toEqual([]);
  });
  it('the system’s messages that ask for an answer say they need the plan; the others go out', () => {
    const hub = {
      approved: ['invitation', 'reminder', 'thanks'],
      album: null,
      albumFeature: true,
      rsvp: 'plan',
    } as unknown as Parameters<typeof availability>[1];
    const at = (kind: Parameters<typeof availability>[0]) => availability(kind, hub);
    expect([at('invitation'), at('reminder')]).toEqual(['rsvpPlan', 'rsvpPlan']);
    expect(at('thanks')).toBe('approved');
  });
});
