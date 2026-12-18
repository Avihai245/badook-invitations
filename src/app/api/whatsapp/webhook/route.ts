import { after } from 'next/server';
import { nudgeAfter } from '@/features/admin/server/nudge';
import { tick } from '@/features/jobs/jobs';
import { inboundOf, statusesOf, validSignature } from '@/features/whatsapp/cloud-api';
import { handleInbound } from '@/features/whatsapp/replies';
import { whatsappDb } from '@/features/whatsapp/sender';
import { applyStatus, keepOrphan } from '@/features/whatsapp/statuses';
import { serverEnv } from '@/lib/env';
import { sameSecret } from '@/lib/secrets';
import { readCappedText } from '@/lib/read-body';

const NO_STORE = { 'cache-control': 'no-store' };

/**
 * Meta's webhook for the WhatsApp Business Account (App Dashboard → WhatsApp → Configuration):
 * GET = the subscription handshake (hub.verify_token must equal INVITES_WHATSAPP_VERIFY_TOKEN);
 * POST = message statuses (sent / delivered / read / failed) and guests' messages to the system's
 * number — a tap on an answer button, "STOP" / "הסר" / "טעות" (never sent to again), anything else they
 * write (kept for the host) — signed with the app secret.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const token = serverEnv().INVITES_WHATSAPP_VERIFY_TOKEN;
  if (
    params.get('hub.mode') === 'subscribe' &&
    !!token &&
    sameSecret((params.get('hub.verify_token') ?? '').trim(), token)
  ) {
    return new Response(params.get('hub.challenge') ?? '', {
      headers: { ...NO_STORE, 'content-type': 'text/plain' },
    });
  }
  return new Response('Forbidden', { status: 403, headers: NO_STORE });
}

export async function POST(request: Request) {
  // Meta's notices are a few KB (a batch of statuses at most): anything far bigger isn't one
  const raw = await readCappedText(request, 2 * 1024 * 1024);
  if (raw === null) return new Response('Too large', { status: 413 });
  if (
    !validSignature(raw, request.headers.get('x-hub-signature-256'), serverEnv().INVITES_WHATSAPP_APP_SECRET)
  )
    return new Response('Invalid signature', { status: 401, headers: NO_STORE });
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response('Bad request', { status: 400, headers: NO_STORE });
  }
  // a guest asked to stop (a new one on the list): the console's "asked to stop" follows
  let optedOut = false;
  try {
    for (const s of statusesOf(payload))
      // none of ours (yet): kept, and applied once our record of the message is written
      if (!(await applyStatus(s.id, s.status, s.error))) await keepOrphan(s.id, s.status, s.error);
    // guests' answers from the buttons, stop words, and what they write (features/whatsapp/replies) —
    // throws when one couldn't be handled: Meta delivers it again
    await handleInbound(inboundOf(payload), async (phone) => {
      if (await whatsappDb.optOut(phone, 'reply')) optedOut = true;
    });
  } catch (err) {
    // Meta retries a failed delivery for days: answer 500 so it comes back
    console.error('[whatsapp webhook]', err);
    return new Response('Error', { status: 500, headers: NO_STORE });
  }
  // WhatsApp's notices come while messages go out: a good moment for the queue's retries (features/jobs)
  after(() => tick());
  // the admin console's delivery numbers and its opt-outs: one hint per notice, however many statuses
  // it carried
  if (statusesOf(payload).length || optedOut) nudgeAfter('message');
  return new Response('OK', { headers: NO_STORE });
}
