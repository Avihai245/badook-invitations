import { nudgeAfter } from '@/features/admin/server/nudge';
import { stripeWebhook } from '@/features/billing/server/billing';
import { readCappedText } from '@/lib/read-body';

const NO_STORE = { 'cache-control': 'no-store' };

/**
 * POST /api/billing/stripe/webhook — Stripe's notices: a paid (or expired) payment page, a plan's monthly
 * charge, a subscription that ended. Verified and handled in features/billing/server/billing.ts.
 */
export async function POST(request: Request) {
  const raw = await readCappedText(request, 512 * 1024);
  if (raw === null) return new Response('Too large', { status: 413, headers: NO_STORE });
  try {
    const { status, body } = await stripeWebhook(raw, request.headers.get('stripe-signature'));
    // the admin console's money and feed
    if (['paid', 'renewed', 'past due', 'ended'].includes(body)) nudgeAfter('payment');
    return new Response(body, { status, headers: NO_STORE });
  } catch (err) {
    // Stripe tries again later
    console.error('[stripe webhook]', err);
    return new Response('Error', { status: 500, headers: NO_STORE });
  }
}
