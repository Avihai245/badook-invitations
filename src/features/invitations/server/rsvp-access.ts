import 'server-only';
import { whyOff, type FeatureInput } from '@/features/flags/features';
import { featuresFor } from '@/features/flags/server';
import type { InvitationDocument } from '../contracts/types';
import { withoutRsvp } from '../lib/rsvp-access';

/** For the host's screens: the replies are there, or only the plan keeps them off (null input: unknown). */
export const rsvpOffer = (input: FeatureInput | null): 'on' | 'plan' =>
  input && whyOff('rsvp', input) === 'plan' ? 'plan' : 'on';

/**
 * Whether the event takes replies. When its features can't be read (a database hiccup) it does: a paying
 * host's guest must never be turned away.
 */
export async function rsvpOpen(invitationId: string): Promise<boolean> {
  try {
    return (await featuresFor(invitationId)).has('rsvp');
  } catch (err) {
    console.error('rsvp: the event’s features are unavailable', err);
    return true;
  }
}

/** The document as the event's guests get it: without the RSVP form when the event doesn't take replies. */
export async function guestDocument(
  invitationId: string,
  doc: InvitationDocument,
): Promise<InvitationDocument> {
  const without = withoutRsvp(doc);
  return without === doc || (await rsvpOpen(invitationId)) ? doc : without;
}
