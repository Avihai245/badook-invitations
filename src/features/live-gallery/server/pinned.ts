import 'server-only';
import { serviceDb } from '@/lib/supabase/server';
import { PINNED_MAX, isDriveId, type PinnedVideo } from '../pinned';

/** The hosts' videos from Google Drive at the top of an event's gallery (usually none). */
export async function pinnedVideos(invitationId: string): Promise<PinnedVideo[]> {
  const { data, error } = await serviceDb()
    .from('gallery_pinned_videos')
    .select('id, drive_file_id, title')
    .eq('invitation_id', invitationId)
    .order('position')
    .order('created_at')
    .limit(PINNED_MAX);
  if (error) throw new Error(`gallery_pinned_videos: ${error.message}`);
  return ((data ?? []) as { id: string; drive_file_id: string; title: string }[])
    .filter((v) => isDriveId(v.drive_file_id))
    .map((v) => ({ id: v.id, file: v.drive_file_id, title: v.title }));
}
