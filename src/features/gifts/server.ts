import 'server-only';
import { serviceDb } from '@/lib/supabase/server';

/** A venue's gift as its link's page sees it (supabase/migrations/*_event_gifts.sql event_gift_view). */
export interface GiftView {
  venue: string;
  /** open: can be taken; mine: this user took it; taken: someone else did; ended: too late, or taken back */
  status: 'open' | 'mine' | 'taken' | 'ended';
  /** the event it is on (this user's only) */
  invitationId: string | null;
}

export type GiftClaim =
  | { ok: true; invitationId: string | null }
  | { ok: false; code: 'not_found' | 'ended' | 'taken' | 'bad_event' | 'has_gift' };

const TOKEN = /^[A-Za-z0-9_-]{24,64}$/;

export async function viewGift(token: string, userId: string | null): Promise<GiftView | null> {
  if (!TOKEN.test(token)) return null;
  const { data, error } = await serviceDb().rpc('event_gift_view', { p_token: token, p_user: userId });
  if (error) throw new Error(`event_gift_view: ${error.message}`);
  return data as GiftView | null;
}

/** `invitationId` null: the gift waits for the next event the user creates. */
export async function claimGift(
  token: string,
  userId: string,
  invitationId: string | null,
): Promise<GiftClaim> {
  if (!TOKEN.test(token)) return { ok: false, code: 'not_found' };
  const { data, error } = await serviceDb().rpc('event_gift_claim', {
    p_token: token,
    p_user: userId,
    p_invitation: invitationId,
  });
  if (error) throw new Error(`event_gift_claim: ${error.message}`);
  return data as GiftClaim;
}
