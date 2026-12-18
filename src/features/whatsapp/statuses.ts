import 'server-only';
import { albumNoticesDb } from '@/features/album/server/notices-db';
import { eventDayDb } from '@/features/event-day/server/db';
import { galleryNoticesDb } from '@/features/live-gallery/server/notices-db';
import { serviceDb } from '@/lib/supabase/server';
import { noticesDb } from './notices';
import { whatsappDb } from './sender';

/**
 * A status Meta reports (sent / delivered / read / failed) applied to the message it's about, whichever
 * queue sent it: an invitation, a table number (features/event-day), a gallery link, an album's
 * thank-you (features/album), or a follow-up / reminder / thank-you (notices). False: none of ours.
 */
export async function applyStatus(waId: string, status: string, error: string | null): Promise<boolean> {
  return (
    (await whatsappDb.status(waId, status, error)) ||
    (await eventDayDb.noticeStatus(waId, status, error)) ||
    (await galleryNoticesDb.status(waId, status, error)) ||
    (await albumNoticesDb.status(waId, status, error)) ||
    (await noticesDb.status(waId, status, error))
  );
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await serviceDb().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

/**
 * A status that matched none of ours: kept a while (supabase whatsapp_status_orphans) — Meta can report
 * on a message a moment before our own record of it is written (a fast failure: not on WhatsApp, held
 * back). Only failures are kept; statuses of messages that aren't in our tables (a guest's confirmation,
 * the host's alerts) simply expire, each tried once a minute for 15 minutes.
 */
export const keepOrphan = async (waId: string, status: string, error: string | null) => {
  // only a failure matters later (the message is marked, refunded or retried); a "sent", "delivered"
  // or "read" that changed nothing (the usual case for a message already further along) is let go
  if (status !== 'failed') return;
  await rpc<void>('whatsapp_status_orphan_add', { p_wa_id: waId, p_status: status, p_error: error });
};

/** The statuses kept for later, applied now that their messages may be recorded (from the cron). */
export async function applyOrphanStatuses(limit = 50): Promise<{ applied: number }> {
  let applied = 0;
  try {
    const list = await rpc<{ id: number; waId: string; status: string; error: string | null }[]>(
      'whatsapp_status_orphans_take',
      { p_limit: limit },
    );
    for (const o of list) {
      try {
        if (await applyStatus(o.waId, o.status, o.error)) {
          applied++;
          await rpc<void>('whatsapp_status_orphan_done', { p_id: o.id });
        }
      } catch (err) {
        console.error('[whatsapp] kept status failed to apply', o.waId, err);
      }
    }
  } catch (err) {
    console.error('[whatsapp] kept statuses failed', err);
  }
  return { applied };
}
