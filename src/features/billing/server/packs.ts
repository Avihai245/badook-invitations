import 'server-only';
import { featureInput } from '@/features/flags/server';
import { hostDb } from '@/features/invitations/server/host-db';
import { rsvpOffer } from '@/features/invitations/server/rsvp-access';
import { serverEnv } from '@/lib/env';
import type { AccountView } from './account';

/**
 * Whether a message pack is of use to the account now. Invitations and reminders from the official
 * number need an event that takes replies: any event on Pro and Business; on Free, only one that has
 * them beyond the plan (a venue's gift, or replies it had before they moved to Pro) — or any, where the
 * free plan has the replies too (INVITES_FREE_RSVP). Without one, a
 * pack is not sold: the messages couldn't be sent. When the events can't be read, it is (a database
 * hiccup never turns a buyer away).
 */
export async function packsUsable(
  account: Pick<AccountView, 'userId' | 'effective' | 'admin'>,
): Promise<boolean> {
  if (account.effective !== 'free' || account.admin || serverEnv().INVITES_FREE_RSVP) return true;
  try {
    const events = (await hostDb.list(account.userId)).filter((i) => i.status !== 'archived');
    const inputs = await Promise.all(events.map((i) => featureInput(i.id)));
    return inputs.some((input) => input !== null && rsvpOffer(input) === 'on');
  } catch (err) {
    console.error('[billing] can the account use a message pack', err);
    return true;
  }
}
