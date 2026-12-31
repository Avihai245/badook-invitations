import { openGift } from '@/features/partner/gifts';
import { giftDeps } from '@/features/partner/gifts-server';
import { partnerRoute } from '@/features/partner/http';
import { readCappedJson } from '@/lib/read-body';

/** POST /api/partner/v1/gifts — a venue's gift to a customer who closed an event (docs/partner-api.md). */
export async function POST(request: Request) {
  const body = (await readCappedJson(request, 16 * 1024)) as unknown;
  return partnerRoute(request, '/gifts', (deps) => openGift(body, giftDeps(deps)));
}
