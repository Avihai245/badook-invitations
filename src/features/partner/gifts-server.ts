import 'server-only';
import { serviceDb } from '@/lib/supabase/server';
import { PARTNER_SOURCE, type PartnerDeps } from './api';
import type { GiftDeps, GiftRecord } from './gifts';

/** The gift API's dependencies on Supabase (the service role); the rate limit is the partner API's. */
export function giftDeps(partner: Pick<PartnerDeps, 'rateHit' | 'site'>): GiftDeps {
  return {
    site: partner.site,
    rateHit: partner.rateHit,
    async open({ dealId, venueId, token, eventDate, by }) {
      const { data, error } = await serviceDb().rpc('event_gift_open', {
        p_source: PARTNER_SOURCE,
        p_external_id: dealId,
        p_venue: venueId,
        p_token: token,
        p_event_date: eventDate,
        p_by: by,
      });
      if (error) throw new Error(`event_gift_open: ${error.message}`);
      return data as GiftRecord | null;
    },
  };
}
