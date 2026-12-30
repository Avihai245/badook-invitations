/**
 * send-auth-email — Supabase Auth's "Send Email" hook: our own Hebrew emails, through Resend.
 * What they say and where their button goes: email.ts.
 * Security: Standard Webhooks signature (HOOK_SECRET = "v1,whsec_..." from Auth → Hooks).
 * Deployed with verify_jwt off — Supabase Auth calls this, not a user (docs/auth-emails.md).
 */
import { emailsFor, type Email, type HookPayload } from './email.ts';

const HOOK_SECRET = Deno.env.get('HOOK_SECRET') ?? '';
const RESEND_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const FROM = 'Badook Invitations <leads@badooks.com>';

function safeEqual(a: string, b: string): boolean {
  const ab = new TextEncoder().encode(a);
  const bb = new TextEncoder().encode(b);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < Math.max(ab.length, bb.length); i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function verifySignature(req: Request, body: string): Promise<boolean> {
  if (!HOOK_SECRET) return false;
  const id = req.headers.get('webhook-id');
  const ts = req.headers.get('webhook-timestamp');
  const sig = req.headers.get('webhook-signature');
  if (!id || !ts || !sig) return false;
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const raw = HOOK_SECRET.replace(/^v1,/, '').replace(/^whsec_/, '');
  const key = await crypto.subtle.importKey(
    'raw',
    b64ToBytes(raw),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${body}`));
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return sig.split(' ').some((p) => {
    const [v, s] = p.split(',');
    return v === 'v1' && !!s && safeEqual(s, expected);
  });
}

const json = (status: number, obj: object) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

async function send(email: Email): Promise<void> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...email, from: FROM, to: [email.to] }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

Deno.serve(async (req) => {
  const body = await req.text().catch(() => '');
  if (!(await verifySignature(req, body))) {
    console.warn('[send-auth-email] rejected: invalid or missing signature');
    return json(401, { error: { http_code: 401, message: 'unauthorized' } });
  }
  if (!RESEND_KEY) {
    console.error('[send-auth-email] RESEND_API_KEY not set');
    return json(500, { error: { http_code: 500, message: 'email not configured' } });
  }
  try {
    const payload = JSON.parse(body || '{}') as HookPayload;
    const emails = emailsFor(payload);
    await Promise.all(emails.map(send));
    console.log(`[send-auth-email] ${payload.email_data?.email_action_type}: ${emails.length} sent`);
    return json(200, {});
  } catch (err) {
    console.error('[send-auth-email] error:', err);
    return json(500, { error: { http_code: 500, message: 'failed to send email' } });
  }
});
