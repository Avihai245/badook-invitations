import type { InvitationStatus } from '../../lists';
import type { Permission } from '../../permissions';

export interface ViewLink {
  href: string;
  /** the guests' page, or the customer's saved draft */
  kind: 'public' | 'draft';
}

/**
 * Where the team sees a customer's invitation: the guests' page when it's live, otherwise the saved
 * draft — for the roles that may (server/draft-view.ts decides); null: nothing to open.
 */
export function viewLink(
  invitation: { id: string; slug: string; status: InvitationStatus },
  can: (perm: Permission) => boolean,
): ViewLink | null {
  if (invitation.status === 'published') return { href: `/i/${invitation.slug}`, kind: 'public' };
  return can('users.pii') ? { href: `/app/admin/invitations/${invitation.id}/preview`, kind: 'draft' } : null;
}
