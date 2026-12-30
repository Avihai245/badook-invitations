import 'server-only';
import { cache } from 'react';
import { hostDb, isUuid, type OwnerInvitation } from '@/features/invitations/server/host-db';
import { can, type Permission } from '../permissions';
import { coreDb } from './core-db';
import { adminDb } from './db';
import { getStaff } from './gate';

/**
 * A customer's invitation that isn't live, seen by the team as the customer last saved it (read only:
 * the page only renders it). For the roles that see customers' contact details, since a draft wasn't
 * shown to anyone yet; every view is on the record of actions.
 */
export const DRAFT_VIEW_PERMISSION: Permission = 'users.pii';

/** The invitation for the signed-in staff member; null: not staff, not their role, or not there. */
export const draftForStaff = cache(async (id: string): Promise<OwnerInvitation | null> => {
  const staff = await getStaff();
  if (!staff || !can(staff.role, DRAFT_VIEW_PERMISSION) || !isUuid(id)) return null;
  // the console's own read: the database checks the role again, and names the owner
  const found = await coreDb.invitation(staff.userId, id);
  return found ? hostDb.get(id, found.owner.id) : null;
});

/** Records the view (no view without a record: a failure is thrown on). */
export async function recordDraftView(id: string): Promise<void> {
  const staff = await getStaff();
  if (!staff) throw new Error('recordDraftView: not staff');
  await adminDb.auditAdd(staff.userId, 'invitations.view_draft', 'invitation', id);
}
