import { nudgeIfOk } from '@/features/admin/server/nudge';
import { hostRoute } from '@/features/invitations/server/host-route';
import { cancelScheduledSend, sendMessages } from '@/features/whatsapp/hub';

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/invitations/:id/whatsapp/messages — { kind, guestIds, consent: true, resend?, at? }: send a
 * message now, or (`at`) set it for later.
 */
export async function POST(request: Request, { params }: Params) {
  const { id } = await params;
  const res = await hostRoute(request, (userId, body) => sendMessages(userId, id, body));
  // the admin console's numbers, queues and feed
  return nudgeIfOk(res, 'message');
}

/** DELETE /api/invitations/:id/whatsapp/messages — { sendId }: cancel a send set for later. */
export async function DELETE(request: Request, { params }: Params) {
  const { id } = await params;
  return hostRoute(request, (userId, body) => cancelScheduledSend(userId, id, body));
}
