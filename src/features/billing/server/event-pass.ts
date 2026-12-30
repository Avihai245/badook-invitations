import 'server-only';
import type { InvitationDocument, Locale } from '@/features/invitations/contracts/types';
import { hostsLine } from '@/features/invitations/lib/text';
import { revalidateInvitationPageById } from '@/features/invitations/server/revalidate';
import { serverEnv } from '@/lib/env';
import { serviceDb } from '@/lib/supabase/server';
import type { AccountView } from './account';
import { alertSupport } from './alert';

/**
 * The package for one event (../plans.ts EVENT_PASS; the data: supabase/migrations/*_event_passes.sql):
 * paid once, everything Pro has for that event until 30 days after it, and a one-time number of messages.
 * The account stays on its plan. Sold only to whom INVITES_EVENT_PASS says (nobody by default); a package
 * already bought works whatever it says. A refund is made by hand in the payment company's own screen, and
 * event_pass_revoke then ends the package (docs/stripe-setup.md).
 */

export interface PassEvent {
  id: string;
  /** the hosts' names ('': none yet) */
  title: string;
  /** YYYY-MM-DD */
  date: string | null;
}

export interface EventPassView {
  /** what it costs, when it is sold to this account now; null: not offered */
  price: number | null;
  /** the events it can be bought for */
  events: PassEvent[];
  /** the events that have one in force, and the moment it ends */
  passes: (PassEvent & { until: string })[];
}

type Row = {
  id: string;
  hosts: InvitationDocument['hosts'] | null;
  locale: Locale | null;
  date: string | null;
};

const MISSING_FUNCTION = 'PGRST202';

async function passesOf(userId: string): Promise<Pick<EventPassView, 'events' | 'passes'>> {
  const { data, error } = await serviceDb().rpc('event_passes_of', { p_user_id: userId });
  // before its migration: nothing is offered
  if (error?.code === MISSING_FUNCTION) return { events: [], passes: [] };
  if (error) throw new Error(`event_passes_of: ${error.message}`);
  const { events, passes } = data as { events: Row[]; passes: (Row & { until: string })[] };
  const event = ({ id, hosts, locale, date }: Row): PassEvent => ({
    id,
    title: hosts ? hostsLine(hosts, locale ?? 'he') : '',
    date,
  });
  return { events: events.map(event), passes: passes.map((p) => ({ ...event(p), until: p.until })) };
}

/** Its price on the public pages; null while it isn't sold to everyone. */
export function publicPassPrice(): number | null {
  const env = serverEnv();
  return env.INVITES_EVENT_PASS === 'all' && env.INVITES_PRICE_EVENT > 0 ? env.INVITES_PRICE_EVENT : null;
}

/**
 * Its price for this account. `staff`: a platform admin, who may try it before the rest. Not for an account
 * whose monthly plan goes on: the plan has it all already.
 */
export function passPriceFor(
  account: Pick<AccountView, 'effective' | 'planStatus' | 'admin'>,
  staff: boolean,
): number | null {
  const env = serverEnv();
  const open = env.INVITES_EVENT_PASS === 'all' || (env.INVITES_EVENT_PASS === 'admins' && staff);
  if (!open || !(env.INVITES_PRICE_EVENT > 0)) return null;
  const covered = account.effective !== 'free' && account.planStatus !== 'canceled';
  return covered && !staff ? null : env.INVITES_PRICE_EVENT;
}

/** The billing screen's part. Never throws: without it the screen still works. */
export async function eventPassView(
  account: Pick<AccountView, 'userId' | 'effective' | 'planStatus' | 'admin'>,
  staff: boolean,
): Promise<EventPassView> {
  try {
    return { price: passPriceFor(account, staff), ...(await passesOf(account.userId)) };
  } catch (err) {
    console.error('[billing] event packages', err);
    return { price: null, events: [], passes: [] };
  }
}

/** Whether one can be bought for this event of theirs now. */
export const passEventOk = async (userId: string, invitationId: string): Promise<boolean> =>
  (await passesOf(userId)).events.some((e) => e.id === invitationId);

/** The purchase's record, with its event; null: not an event of theirs. */
export async function createPassCheckout(
  userId: string,
  invitationId: string,
  amount: number,
  provider: string,
): Promise<string | null> {
  const { data, error } = await serviceDb().rpc('event_pass_checkout', {
    p_user_id: userId,
    p_invitation: invitationId,
    p_amount: amount,
    p_provider: provider,
  });
  if (error) throw new Error(`event_pass_checkout: ${error.message}`);
  return data as string | null;
}

/** Paid and recorded: the event's page shows what it now has, and a payment to look at reaches support. */
export async function passBought(p: {
  checkoutId: string;
  userId: string;
  invitationId: string | null;
  duplicate: boolean;
}): Promise<void> {
  if (!p.invitationId || p.duplicate)
    await alertSupport(
      p.invitationId
        ? 'A package was paid for twice for the same event: refund one?'
        : 'A package was paid for, and its event was deleted meanwhile: refund it?',
      { checkout: p.checkoutId, userId: p.userId, invitation: p.invitationId },
    );
  if (p.invitationId)
    await revalidateInvitationPageById(p.invitationId).catch((err) =>
      console.error('[billing] event package page', err),
    );
}
