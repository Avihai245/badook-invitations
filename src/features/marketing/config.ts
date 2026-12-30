import 'server-only';
import { serverEnv } from '@/lib/env';

/**
 * Marketing measurement on this deployment: the Google Tag Manager container the site reports to, and
 * the day the policies that disclose it take effect. Off (null) unless both are set — the policies
 * otherwise say the site has no advertising cookies (docs/marketing-tracking.md).
 */
export function marketingConfig(): { gtmId: string; effective: string } | null {
  const env = serverEnv();
  return env.INVITES_GTM_ID && env.INVITES_MARKETING_EFFECTIVE
    ? { gtmId: env.INVITES_GTM_ID, effective: env.INVITES_MARKETING_EFFECTIVE }
    : null;
}
