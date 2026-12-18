import type { InvitationDocument } from '@/features/invitations/contracts/types';

/**
 * The quick-reply buttons of the invitation and the RSVP follow-up (docs/whatsapp-setup.md §19): each
 * carries the guest's personal token and the answer, set when the message is sent — so a tap, even on
 * an old message, names its guest and their answer without asking anything else.
 */

export const RSVP_ANSWERS = ['yes', 'no', 'maybe'] as const;
export type RsvpAnswer = (typeof RSVP_ANSWERS)[number];

/** The three buttons' payloads, in their order on the message (coming · not coming · not sure yet). */
export const replyPayloads = (token: string): string[] => RSVP_ANSWERS.map((a) => `rsvp:${a}:${token}`);

/** A tapped button's answer and guest token, or null when it isn't one of these buttons. */
export function parseReplyPayload(
  payload: string | null | undefined,
): { answer: RsvpAnswer; token: string } | null {
  const m = /^rsvp:(yes|no|maybe):([A-Za-z0-9_-]{16,64})$/.exec(payload ?? '');
  return m ? { answer: m[1] as RsvpAnswer, token: m[2]! } : null;
}

/**
 * The answer buttons are for a guest invited alone: their "yes" means exactly one person. A guest
 * invited with more than one person (adults or children), or any guest when the hosts let a guest
 * confirm more people than invited (rsvp.allowMoreGuests), gets the same message without them
 * (badook_invitation_link, badook_rsvp_reminder_link) and gives the count, adults and children, on
 * their personal link. So does a guest whose party size was never set: they may well be more than
 * one, so the buttons go only to a party size of exactly 1 (Avihai, Dec 18 2026).
 */
export function withAnswerButtons(
  partySize: number | null | undefined,
  doc?: Pick<InvitationDocument, 'sections'> | null,
): boolean {
  if (partySize !== 1) return false;
  const rsvp = doc?.sections.find((s) => s.type === 'rsvp');
  return !(rsvp?.type === 'rsvp' && rsvp.data.allowMoreGuests);
}
