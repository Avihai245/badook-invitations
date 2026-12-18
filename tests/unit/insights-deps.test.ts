import { beforeEach, describe, expect, it, vi } from 'vitest';

// "Switch off the measuring": nothing is counted from that moment, and switching it back on counts
// again at once. The beacon read the event's feature from a minute-long memory per server, so visits
// were still counted for up to a minute after the switch — or turned away after it was back on.

vi.mock('server-only', () => ({}));
const features = vi.fn<(id: string) => Promise<Set<string>>>();
vi.mock('@/features/flags/server', () => ({ featuresFor: (id: string) => features(id) }));
vi.mock('@/lib/links/tokens', () => ({ rateKey: (...parts: string[]) => parts.join(':') }));
vi.mock('@/features/insights/server/db', () => ({
  insightsDb: { invitation: vi.fn(async () => ({ id: 'inv-1', timezone: 'Asia/Jerusalem' })), hit: vi.fn() },
}));

const { beaconDeps } = await import('@/features/insights/server/deps');

beforeEach(() => features.mockReset());

describe('the beacon’s feature check', () => {
  it('follows the host’s switch at once, both ways', async () => {
    const deps = beaconDeps();
    features.mockResolvedValue(new Set(['analytics']));
    expect(await deps.analytics('inv-1')).toBe(true);
    // switched off a moment later
    features.mockResolvedValue(new Set());
    expect(await deps.analytics('inv-1')).toBe(false);
    // and back on
    features.mockResolvedValue(new Set(['analytics']));
    expect(await beaconDeps().analytics('inv-1')).toBe(true);
    expect(features).toHaveBeenCalledTimes(3);
  });
});
