import { adminRoute } from '@/features/admin/server/gate';
import { serverEnv } from '@/lib/env';

/**
 * GET /api/admin/system/whatsapp — what Meta says about the system's WhatsApp access (owners): which
 * app the token belongs to, its permissions and the assets they cover, and the sending number's
 * state. Read-only; the token itself never leaves the server.
 */
export async function GET(request: Request) {
  return adminRoute(request, 'staff.owners', async () => {
    const env = serverEnv();
    const token = env.INVITES_WHATSAPP_TOKEN.trim();
    const base = `${env.INVITES_WHATSAPP_API_BASE}/${env.INVITES_WHATSAPP_API_VERSION}`;
    const ask = async (path: string) => {
      try {
        const res = await fetch(`${base}/${path}`, {
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(15_000),
          cache: 'no-store',
        });
        return { http: res.status, json: (await res.json().catch(() => null)) as unknown };
      } catch (err) {
        return { http: 0, json: { thrown: err instanceof Error ? err.message : 'error' } as unknown };
      }
    };
    const query = new URL(request.url).searchParams;
    const waba = query.get('waba') ?? '';
    const hasWaba = /^\d{5,25}$/.test(waba);
    const [debug, phone, account, apps, numbers, templates] = await Promise.all([
      ask(`debug_token?input_token=${encodeURIComponent(token)}`),
      ask(
        `${env.INVITES_WHATSAPP_PHONE_NUMBER_ID}?fields=display_phone_number,verified_name,name_status,quality_rating,platform_type,status,account_mode,messaging_limit_tier,health_status`,
      ),
      hasWaba
        ? ask(
            `${waba}?fields=id,name,currency,account_review_status,business_verification_status,ownership_type,health_status`,
          )
        : null,
      hasWaba ? ask(`${waba}/subscribed_apps`) : null,
      hasWaba ? ask(`${waba}/phone_numbers?fields=id,display_phone_number,status`) : null,
      hasWaba ? ask(`${waba}/message_templates?fields=name,language,status&limit=3`) : null,
    ]);
    return {
      status: 200,
      body: {
        ok: true,
        tokenLength: token.length,
        phoneNumberId: env.INVITES_WHATSAPP_PHONE_NUMBER_ID,
        apiVersion: env.INVITES_WHATSAPP_API_VERSION,
        debug,
        phone,
        account,
        apps,
        numbers,
        templates,
      },
    };
  });
}

const ID = /^\d{5,25}$/;

/**
 * POST /api/admin/system/whatsapp (owners) — setting up a Messaging account of the system's own on its
 * number: `{ action: 'copy_templates', from, to }` submits to `to` every template of `from` it doesn't
 * hold yet (Meta reviews them again); `{ action: 'subscribe', account }` has the app hear that
 * account's webhooks.
 */
export async function POST(request: Request) {
  return adminRoute(request, 'staff.owners', async (_staff, body) => {
    const env = serverEnv();
    const token = env.INVITES_WHATSAPP_TOKEN.trim();
    const base = `${env.INVITES_WHATSAPP_API_BASE}/${env.INVITES_WHATSAPP_API_VERSION}`;
    const call = async (path: string, init?: { method: 'POST' | 'DELETE'; json?: unknown }) => {
      try {
        const res = await fetch(`${base}/${path}`, {
          method: init?.method ?? 'GET',
          headers: {
            authorization: `Bearer ${token}`,
            ...(init?.json !== undefined ? { 'content-type': 'application/json' } : {}),
          },
          body: init?.json !== undefined ? JSON.stringify(init.json) : undefined,
          signal: AbortSignal.timeout(20_000),
          cache: 'no-store',
        });
        return { http: res.status, json: (await res.json().catch(() => null)) as unknown };
      } catch (err) {
        return { http: 0, json: { thrown: err instanceof Error ? err.message : 'error' } as unknown };
      }
    };
    // changes only ever touch the system's own Messaging account
    const own = env.INVITES_WHATSAPP_MESSAGING_ACCOUNT_ID;
    const b = (body ?? {}) as {
      action?: unknown;
      from?: unknown;
      to?: unknown;
      account?: unknown;
      names?: unknown;
    };
    // templates that reached the account by mistake (never the system's own: badook_*)
    if (
      b.action === 'delete_templates' &&
      !!own &&
      b.account === own &&
      Array.isArray(b.names) &&
      b.names.length <= 30 &&
      b.names.every((n) => typeof n === 'string' && /^[a-z0-9_]{1,100}$/.test(n) && !n.startsWith('badook_'))
    ) {
      const results: { template: string; http: number; json: unknown }[] = [];
      for (const name of b.names as string[])
        results.push({
          template: name,
          ...(await call(`${b.account}/message_templates?name=${name}`, { method: 'DELETE' })),
        });
      return { status: 200, body: { ok: true, results } };
    }
    if (b.action === 'subscribe' && !!own && b.account === own)
      return {
        status: 200,
        body: { ok: true, ...(await call(`${b.account}/subscribed_apps`, { method: 'POST', json: {} })) },
      };
    if (
      b.action === 'copy_templates' &&
      typeof b.from === 'string' &&
      typeof b.to === 'string' &&
      ID.test(b.from) &&
      !!own &&
      b.to === own
    ) {
      type Template = { name: string; language: string; category: string; components: unknown };
      const list = async (account: string) =>
        (
          (await call(`${account}/message_templates?fields=name,language,category,components&limit=200`))
            .json as { data?: Template[] } | null
        )?.data ?? [];
      const [source, held] = await Promise.all([list(b.from), list(b.to)]);
      const has = new Set(held.map((t) => `${t.name}/${t.language}`));
      const results: { template: string; http: number; json: unknown }[] = [];
      for (const t of source) {
        if (!t.name.startsWith('badook_')) continue;
        if (has.has(`${t.name}/${t.language}`)) continue;
        const r = await call(`${b.to}/message_templates`, {
          method: 'POST',
          json: { name: t.name, language: t.language, category: t.category, components: t.components },
        });
        results.push({ template: `${t.name}/${t.language}`, ...r });
      }
      return { status: 200, body: { ok: true, source: source.length, held: held.length, results } };
    }
    return { status: 400, body: { ok: false, code: 'invalid' } };
  });
}
