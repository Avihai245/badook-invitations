import 'server-only';
import { serverEnv } from '@/lib/env';

/**
 * Marketing measurement on this deployment: the Google Tag Manager container the site reports to, the
 * Google Analytics stream beside it (if any), and the day the policies that disclose them take effect.
 * Off (null) unless the container and the day are set — the policies otherwise say the site has no
 * advertising cookies (docs/marketing-tracking.md).
 */
export function marketingConfig(): { gtmId: string; gaId: string | null; effective: string } | null {
  const env = serverEnv();
  return env.INVITES_GTM_ID && env.INVITES_MARKETING_EFFECTIVE
    ? {
        gtmId: env.INVITES_GTM_ID,
        gaId: env.INVITES_GA_ID || null,
        effective: env.INVITES_MARKETING_EFFECTIVE,
      }
    : null;
}
