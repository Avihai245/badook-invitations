import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { actorOf, PartnerActorSchema, type PartnerActor } from './actor';
import type { ApiResult } from './api';
import { VenueIdSchema } from './venues';

/**
 * POST /api/partner/v1/gifts — a venue in Badook Events gives the "event management" gift to a customer
 * who closed an event with it: one personal link for each deal, the same link on every later call
 * (supabase/migrations/*_event_gifts.sql). The link opens no account: whoever opens it signs up or in
 * themselves and takes the gift, so the venue may hold it and send it. The request names no customer.
 *
 * Plain functions over injected dependencies; tested in tests/unit/partner-gifts.test.ts; the contract
 * for the partner is docs/partner-api.md.
 */
export const GiftSchema = z.strictObject({
  /** the deal's id in Badook Events: one gift for each */
  dealId: z.string().trim().min(1).max(200),
  /** the venue that gives it (PUT /venues/{venueId} first) */
  venueId: VenueIdSchema,
  /** the event's day, when known: the link stays open at least until then */
  eventDate: z.iso.date().nullish(),
  /** which of the partner's users gave it */
  createdBy: PartnerActorSchema.nullish(),
});

export interface GiftRecord {
  created: boolean;
  token: string;
  /** somebody took it */
  claimed: boolean;
  revoked: boolean;
}

export interface GiftDeps {
  site: string;
  /** false once the partner is over its hourly limit */
  rateHit(): Promise<boolean>;
  /** null: no such venue (or the deal is another venue's) */
  open(gift: {
    dealId: string;
    venueId: string;
    token: string;
    eventDate: string | null;
    by: PartnerActor | null;
  }): Promise<GiftRecord | null>;
}

const fail = (status: number, code: string, extra: Record<string, unknown> = {}): ApiResult => ({
  status,
  body: { ok: false, code, ...extra },
});

/** 192 random bits, safe in an address. */
const newToken = () => randomBytes(24).toString('base64url');

export async function openGift(raw: unknown, deps: GiftDeps): Promise<ApiResult> {
  if (!(await deps.rateHit())) return fail(429, 'rate_limited');
  const parsed = GiftSchema.safeParse(raw);
  if (!parsed.success)
    return fail(400, 'invalid', {
      fields: [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(body)'))],
    });
  const { dealId, venueId, eventDate, createdBy } = parsed.data;
  const gift = await deps.open({
    dealId,
    venueId,
    token: newToken(),
    eventDate: eventDate ?? null,
    by: actorOf(createdBy),
  });
  if (!gift) return fail(404, 'venue_not_found');
  if (gift.revoked) return fail(409, 'gift_revoked');
  return {
    status: gift.created ? 201 : 200,
    body: {
      ok: true,
      created: gift.created,
      gift: { url: `${deps.site}/gift/${gift.token}`, claimed: gift.claimed },
    },
  };
}
