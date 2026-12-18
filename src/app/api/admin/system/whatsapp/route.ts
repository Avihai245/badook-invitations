import { adminRoute } from '@/features/admin/server/gate';
import { serverEnv } from '@/lib/env';
import { COPIED, newTemplates, withFooter } from '@/features/whatsapp/meta-templates';
import { askCount } from '@/features/whatsapp/replies';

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
      hasWaba
        ? ask(`${waba}/message_templates?fields=name,language,status,category,rejected_reason&limit=200`)
        : null,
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

/** The system's own templates: never deleted from here. */
const SYSTEM = new Set(
  [
    'invitation',
    'invitation_link',
    'rsvp_reminder',
    'rsvp_reminder_link',
    'event_reminder',
    'event_update',
    'thanks',
    'album',
    'table',
    'gallery',
    'host_alert',
    'delivery_report',
  ].flatMap((n) => [`badook_${n}`, `badook_${n}_v2`]),
);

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
      only?: unknown;
      guests?: unknown;
    };
    // temporary: guests who tapped "yes" on the old invitation with buttons, invited with more than
    // one person, asked in WhatsApp how many are coming (features/whatsapp/replies.ts askCount)
    if (
      b.action === 'ask_count' &&
      Array.isArray(b.guests) &&
      b.guests.length > 0 &&
      b.guests.length <= 20 &&
      b.guests.every((g) => typeof g === 'string' && /^[0-9a-f-]{36}$/.test(g))
    )
      return { status: 200, body: { ok: true, results: await askCount(b.guests as string[]) } };
    // templates that reached the account by mistake (never the system's own)
    if (
      b.action === 'delete_templates' &&
      !!own &&
      b.account === own &&
      Array.isArray(b.names) &&
      b.names.length <= 30 &&
      b.names.every((n) => typeof n === 'string' && /^[a-z0-9_]{1,100}$/.test(n) && !SYSTEM.has(n))
    ) {
      const results: { template: string; http: number; json: unknown }[] = [];
      for (const name of b.names as string[])
        results.push({
          template: name,
          ...(await call(`${b.account}/message_templates?name=${name}`, { method: 'DELETE' })),
        });
      return { status: 200, body: { ok: true, results } };
    }
    // the second generation of the system's templates (features/whatsapp/meta-templates.ts): the new ones
    // built from the code — the invitation's picture uploaded as Meta's example — and the approved
    // ones copied with the new footer. What the account holds already is left alone.
    if (b.action === 'submit_templates' && !!own) {
      type Template = { name: string; language: string; category: string; components: unknown[] };
      const held =
        (
          (await call(`${own}/message_templates?fields=name,language,category,components&limit=200`))
            .json as {
            data?: Template[];
          } | null
        )?.data ?? [];
      const has = new Set(held.map((t) => `${t.name}/${t.language}`));
      // a part at a time (one call stays well within the request's time): only these names
      const only = Array.isArray(b.only)
        ? new Set(b.only.filter((n: unknown): n is string => typeof n === 'string'))
        : null;
      const wanted = (name: string) => !only || only.has(name);
      const results: { template: string; http: number; json: unknown }[] = [];
      // the picture's example: an invitation's own picture, uploaded to the app (Resumable Upload API)
      let handle: string | null = null;
      if (
        wanted('badook_invitation_v2') &&
        (!has.has('badook_invitation_v2/he') || !has.has('badook_invitation_v2/en'))
      ) {
        const slug = typeof b.from === 'string' && /^[a-z0-9-]{3,60}$/.test(b.from) ? b.from : 'romi-romi';
        const image = await fetch(`${env.INVITES_PUBLIC_BASE_URL}/i/${slug}/opengraph-image`, {
          cache: 'no-store',
        })
          .then(async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : null))
          .catch(() => null);
        const debug = (await call(`debug_token?input_token=${encodeURIComponent(token)}`)).json as {
          data?: { app_id?: string };
        } | null;
        const appId = debug?.data?.app_id;
        if (image && appId) {
          const start = await call(
            `${appId}/uploads?file_name=invitation.png&file_length=${image.byteLength}&file_type=image/png`,
            { method: 'POST', json: {} },
          );
          const session = (start.json as { id?: string } | null)?.id;
          if (session) {
            const up = await fetch(`${base}/${session}`, {
              method: 'POST',
              headers: { authorization: `OAuth ${token}`, file_offset: '0' },
              body: image,
              signal: AbortSignal.timeout(30_000),
            })
              .then((r) => r.json() as Promise<{ h?: string }>)
              .catch(() => null);
            handle = up?.h ?? null;
          }
          results.push({
            template: 'upload',
            http: handle ? 200 : 0,
            json: { session: !!session, handle: !!handle },
          });
        }
      }
      for (const t of newTemplates(handle)) {
        if (has.has(`${t.name}/${t.language}`) || !wanted(t.name)) continue;
        if (t.name === 'badook_invitation_v2' && !handle) {
          results.push({
            template: `${t.name}/${t.language}`,
            http: 0,
            json: { skipped: 'no picture example' },
          });
          continue;
        }
        results.push({
          template: `${t.name}/${t.language}`,
          ...(await call(`${own}/message_templates`, { method: 'POST', json: t })),
        });
      }
      for (const c of COPIED)
        for (const lang of ['he', 'en'] as const) {
          if (has.has(`${c.to}/${lang}`) || !wanted(c.to)) continue;
          const src = held.find((t) => t.name === c.from && t.language === lang);
          if (!src) {
            results.push({ template: `${c.to}/${lang}`, http: 0, json: { skipped: `no ${c.from}` } });
            continue;
          }
          results.push({
            template: `${c.to}/${lang}`,
            ...(await call(`${own}/message_templates`, {
              method: 'POST',
              json: {
                name: c.to,
                language: lang,
                category: src.category,
                components: withFooter(src.components, c.footer[lang]),
              },
            })),
          });
        }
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
