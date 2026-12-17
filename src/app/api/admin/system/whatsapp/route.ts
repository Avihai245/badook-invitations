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
      } catch {
        return { http: 0, json: null };
      }
    };
    const waba = new URL(request.url).searchParams.get('waba') ?? '';
    const [debug, phone, account, apps] = await Promise.all([
      ask(`debug_token?input_token=${encodeURIComponent(token)}`),
      ask(
        `${env.INVITES_WHATSAPP_PHONE_NUMBER_ID}?fields=display_phone_number,verified_name,name_status,quality_rating,code_verification_status,platform_type,status,account_mode,throughput`,
      ),
      /^\d{5,25}$/.test(waba)
        ? ask(
            `${waba}?fields=id,name,account_review_status,business_verification_status,ownership_type,on_behalf_of_business_info,primary_funding_id,purchase_order_number,health_status`,
          )
        : null,
      /^\d{5,25}$/.test(waba) ? ask(`${waba}/subscribed_apps`) : null,
    ]);
    return {
      status: 200,
      body: {
        ok: true,
        tokenLength: token.length,
        tokenHadSpaces: token !== env.INVITES_WHATSAPP_TOKEN,
        phoneNumberId: env.INVITES_WHATSAPP_PHONE_NUMBER_ID,
        apiVersion: env.INVITES_WHATSAPP_API_VERSION,
        debug,
        phone,
        account,
        apps,
      },
    };
  });
}
