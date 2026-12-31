import { nudgeIfOk } from '@/features/admin/server/nudge';
import { withCheckoutAcceptance } from '@/features/billing/server/legal-acceptance';
import { keepMemories } from '@/features/billing/server/memories';
import { userRoute } from '@/features/billing/server/route';
import { getUiLocale } from '@/lib/i18n/server';

/**
 * POST /api/billing/memories — keeps the event's gallery open after canceling a plan: the plan's monthly
 * charge becomes the memories' one from its next date. With version 2 of the legal documents in force the
 * request carries `accepted: true`, as a purchase does.
 */
export async function POST(request: Request) {
  const locale = await getUiLocale();
  const res = await userRoute(
    request,
    (user, body) =>
      withCheckoutAcceptance(
        user,
        { ...(body && typeof body === 'object' ? body : {}), product: 'memories' },
        () => keepMemories(user, locale),
      ),
    { ownerOnly: true },
  );
  return nudgeIfOk(res, 'payment');
}
