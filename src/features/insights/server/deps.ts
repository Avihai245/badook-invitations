import 'server-only';
import { featureInput, featuresFor } from '@/features/flags/server';
import { rateKey } from '@/lib/links/tokens';
import { INSIGHTS } from '../config';
import { memo, type BeaconDeps, type ReportDeps } from './api';
import { insightsDb } from './db';

/** The real dependencies of the insights' API (tests pass their own). */

// an invitation's slug, remembered for a minute per server. Its feature is not: the host switches the
// measuring off and on with immediate effect ("nothing is measured while it's off"), and a remembered
// answer — on every server that has one — would keep counting visits for up to a minute after the
// switch, or turn them away after it is back on.
const invitationOf = memo(INSIGHTS.cacheMs, (slug: string) => insightsDb.invitation(slug));

export function beaconDeps(): BeaconDeps {
  return {
    db: { invitation: (slug) => invitationOf(slug), hit: insightsDb.hit },
    analytics: async (id) => (await featuresFor(id)).has('analytics'),
    rateKey: (ip) => rateKey('insights', 'ip', ip ?? 'unknown'),
    now: () => Date.now(),
  };
}

export function reportDeps(): ReportDeps {
  return { db: insightsDb, featureInput };
}

/** The daily run: page loads older than the policy says go (the daily numbers stay). */
export async function insightsHousekeeping() {
  return insightsDb.maintenance(INSIGHTS.rawDays);
}
