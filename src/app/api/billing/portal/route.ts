import { openPortal } from '@/features/billing/server/billing';
import { userRoute } from '@/features/billing/server/route';

/** POST /api/billing/portal — { url } of Stripe's page for the card and the invoices. */
export const POST = (request: Request) => userRoute(request, (user) => openPortal(user), { ownerOnly: true });
