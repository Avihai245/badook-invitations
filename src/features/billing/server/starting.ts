import 'server-only';
import { cache } from 'react';
import type { User } from '@supabase/supabase-js';
import { whyOff, type FeatureInput } from '@/features/flags/features';
import { ownerInvitations } from '@/features/invitations/app/workspace/data';
import { loadAccount } from './account';

/**
 * A host on the free plan who has never published an invitation: still finding their way in. Until the
 * first one is out, nothing on the way there is shown locked or offered as an upgrade; what the plan
 * keeps off is simply not on the screen. A publish that needs a paid plan (a premium design) still says
 * so before the host starts filling it in. Not known (a database hiccup): no, the screens as usual.
 */
const startingFor = cache(async (id: string, email: string | undefined): Promise<boolean> => {
  try {
    const [account, invitations] = await Promise.all([loadAccount({ id, email }), ownerInvitations(id)]);
    if (account.admin || account.effective !== 'free') return false;
    return !invitations.some((i) => i.publishedAt);
  } catch (err) {
    console.error('[billing] starting', err);
    return false;
  }
});
export const isStarting = (user: Pick<User, 'id' | 'email'>) => startingFor(user.id, user.email);

/**
 * The event's features as a starting host's screens see them: one only a higher plan opens isn't offered
 * at all. The replies stay as they are ('plan'): the guests' page and the editor leave the form out by it.
 */
export function withoutLocked<T extends FeatureInput>(input: T): T {
  return {
    ...input,
    available: new Set([...input.available].filter((f) => f === 'rsvp' || whyOff(f, input) !== 'plan')),
  };
}
