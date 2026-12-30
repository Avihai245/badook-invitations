import { nudgeIfOk } from '@/features/admin/server/nudge';
import { cancelMemories } from '@/features/billing/server/memories';
import { userRoute } from '@/features/billing/server/route';

/** POST /api/billing/memories/cancel — stops the monthly charge; open until what was paid for ends. */
export async function POST(request: Request) {
  const res = await userRoute(request, (user) => cancelMemories(user), { ownerOnly: true });
  return nudgeIfOk(res, 'payment');
}
