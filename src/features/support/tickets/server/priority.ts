import 'server-only';
import { accountDb } from '@/features/billing/server/account';
import { PLAN_LIMITS, effectivePlan } from '@/features/billing/plans';
import { serviceDb } from '@/lib/supabase/server';

/**
 * Priority support (Business): a new ticket of a customer whose plan in force includes it is marked
 * urgent, so the team sees it first; the team can change it like any other. Never throws: the ticket is
 * already open, and stays a normal one.
 */
export async function prioritize(userId: string | null, ticketId: string): Promise<void> {
  if (!userId) return;
  try {
    const account = await accountDb.get(userId);
    if (!account || !PLAN_LIMITS[effectivePlan(account, Date.now())].prioritySupport) return;
    const { error } = await serviceDb()
      .from('support_tickets')
      .update({ priority: 'high' })
      .eq('id', ticketId);
    if (error) throw new Error(`support_tickets: ${error.message}`);
  } catch (err) {
    console.error('[support] the ticket’s priority failed', err);
  }
}
