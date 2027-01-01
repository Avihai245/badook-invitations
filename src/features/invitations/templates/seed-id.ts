import { createHash } from 'node:crypto';

/** Stable id per demo slug, so re-seeding updates rows in place. */
export function idFor(slug: string): string {
  const h = createHash('md5').update(`badook-invitations:${slug}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Whether a published invitation is one of the site's own demos (seed-data.ts), not a host's: a host may
 * choose an address that begins with "demo-", but never the row's id.
 */
export const isSeedInvitation = (invitation: { id: string; slug: string }): boolean =>
  invitation.id === idFor(invitation.slug);
