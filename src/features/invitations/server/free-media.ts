import 'server-only';
import { isAdminEmail } from '@/features/billing/server/account';
import { serviceDb } from '@/lib/supabase/server';
import { revalidateInvitationPageById } from './revalidate';

/**
 * The free plan's storage: what a host uploaded to an invitation (photos, videos, music) is deleted two
 * months after the event. The database picks the files (free_media_due: the free plan, the event and
 * the upload both long enough ago, not in use by a later event) and the invitation shows its design's
 * own art in their place; the invitation, the guests and the replies stay.
 */
export const FREE_MEDIA_MONTHS = 2;
const BATCH = 300;

export interface FreeMediaDeps {
  /** null: the migration isn't applied yet — nothing is deleted */
  due(): Promise<{ invitationId: string; ownerEmail: string | null; path: string }[] | null>;
  /** the files, from storage */
  remove(paths: string[]): Promise<void>;
  /** the invitations stop pointing at them */
  forget(invitationId: string, paths: string[]): Promise<void>;
  refresh(invitationId: string): Promise<unknown>;
  isAdmin(email: string | null): boolean;
}

const MISSING_FUNCTION = 'PGRST202';

const freeMediaDeps: FreeMediaDeps = {
  async due() {
    const { data, error } = await serviceDb().rpc('free_media_due', {
      p_months: FREE_MEDIA_MONTHS,
      // more than a batch: those whose memories are kept are left out below
      p_limit: BATCH * 10,
    });
    if (error?.code === MISSING_FUNCTION) return null;
    if (error) throw new Error(`free_media_due: ${error.message}`);
    const rows = data as { invitation_id: string; owner_email: string | null; path: string }[];
    if (!rows.length) return [];
    // an event whose memories the host pays to keep (billing/server/memories.ts) keeps its files
    const kept = await serviceDb().rpc('memories_kept', {
      p_ids: [...new Set(rows.map((r) => r.invitation_id))],
    });
    if (kept.error && kept.error.code !== MISSING_FUNCTION)
      throw new Error(`memories_kept: ${kept.error.message}`);
    const keep = new Set((kept.data as string[] | null) ?? []);
    return rows
      .filter((r) => !keep.has(r.invitation_id))
      .slice(0, BATCH)
      .map((r) => ({ invitationId: r.invitation_id, ownerEmail: r.owner_email, path: r.path }));
  },
  async remove(paths) {
    const { error } = await serviceDb().storage.from('invitation-media').remove(paths);
    if (error) throw new Error(`storage remove: ${error.message}`);
  },
  async forget(invitationId, paths) {
    const { error } = await serviceDb().rpc('free_media_forget', {
      p_invitation: invitationId,
      p_paths: paths,
    });
    if (error) throw new Error(`free_media_forget: ${error.message}`);
  },
  refresh: revalidateInvitationPageById,
  isAdmin: isAdminEmail,
};

/** One batch a day: how many files went. What is left, or failed, goes the next day. */
export async function freeMediaHousekeeping(deps: FreeMediaDeps = freeMediaDeps): Promise<number | null> {
  const due = await deps.due();
  if (!due) return null;
  const byInvitation = new Map<string, string[]>();
  for (const f of due) {
    // the platform's owners have the top plan (the database's own list of them may be behind)
    if (deps.isAdmin(f.ownerEmail)) continue;
    byInvitation.set(f.invitationId, [...(byInvitation.get(f.invitationId) ?? []), f.path]);
  }
  let removed = 0;
  for (const [id, paths] of byInvitation) {
    try {
      // the page first: a file that then fails to go is only found again tomorrow
      await deps.forget(id, paths);
      await deps.remove(paths);
      removed += paths.length;
      await deps.refresh(id);
    } catch (err) {
      console.error('[free media] an invitation’s files stay until tomorrow', id, err);
    }
  }
  return removed;
}
