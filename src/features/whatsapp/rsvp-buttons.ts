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
