import 'server-only';
import { serverEnv } from '@/lib/env';
import { serviceDb } from '@/lib/supabase/server';
import { newTemplates } from './meta-templates';

type Rpc = <T>(fn: string, args: Record<string, unknown>) => Promise<T>;
type Call = (
  path: string,
  init?: { method: 'POST'; json?: unknown },
) => Promise<{ http: number; json: unknown }>;

const rpc: Rpc = async <T>(fn: string, args: Record<string, unknown>) => {
  const { data, error } = await serviceDb().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
};

const graph: Call = async (path, init) => {
  const env = serverEnv();
  try {
    const res = await fetch(`${env.INVITES_WHATSAPP_API_BASE}/${env.INVITES_WHATSAPP_API_VERSION}/${path}`, {
      method: init?.method ?? 'GET',
      headers: {
        authorization: `Bearer ${env.INVITES_WHATSAPP_TOKEN.trim()}`,
        ...(init?.json !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: init?.json !== undefined ? JSON.stringify(init.json) : undefined,
      signal: AbortSignal.timeout(20_000),
      cache: 'no-store',
    });
    return { http: res.status, json: (await res.json().catch(() => null)) as unknown };
  } catch (err) {
    return { http: 0, json: { thrown: err instanceof Error ? err.message : 'error' } };
  }
};

/**
 * The templates queued by hand (whatsapp_template_submit_queue) submitted to Meta on the system's own
 * Messaging account, each name once, in every language the code builds it in; what the account
 * already holds is left alone, and Meta's answers are kept on the row. Only templates built without a
 * picture example. Never throws.
 */
export async function runTemplateSubmits(
  deps: { rpc: Rpc; call: Call; account: () => string } = {
    rpc,
    call: graph,
    account: () => serverEnv().INVITES_WHATSAPP_MESSAGING_ACCOUNT_ID,
  },
): Promise<{ submitted: number }> {
  let submitted = 0;
  try {
    const names = (await deps.rpc<string[] | null>('whatsapp_template_submit_claim', {})) ?? [];
    if (!names.length) return { submitted };
    const own = deps.account();
    // a template whose picture needs an example upload is left to the console
    const pictured = new Set(
      newTemplates('example')
        .filter((t) => (t.components as { format?: string }[]).some((c) => c.format === 'IMAGE'))
        .map((t) => t.name),
    );
    const built = newTemplates(null).filter((t) => !pictured.has(t.name));
    const held = own
      ? ((
          (await deps.call(`${own}/message_templates?fields=name,language&limit=200`)).json as {
            data?: { name: string; language: string }[];
          } | null
        )?.data ?? null)
      : null;
    for (const name of names) {
      const results: { language: string; http: number; json: unknown }[] = [];
      if (!own || !held) {
        await deps.rpc('whatsapp_template_submit_result', {
          p_name: name,
          p_result: { error: own ? 'templates could not be read' : 'no messaging account' },
        });
        continue;
      }
      const has = new Set(held.map((t) => `${t.name}/${t.language}`));
      const ours = built.filter((t) => t.name === name);
      for (const t of ours) {
        if (has.has(`${t.name}/${t.language}`)) {
          results.push({ language: t.language, http: 0, json: { skipped: 'already held' } });
          continue;
        }
        const r = await deps.call(`${own}/message_templates`, { method: 'POST', json: t });
        if (r.http >= 200 && r.http < 300) submitted++;
        results.push({ language: t.language, ...r });
      }
      await deps.rpc('whatsapp_template_submit_result', {
        p_name: name,
        p_result: ours.length ? { results } : { error: 'not a template the code builds without a picture' },
      });
    }
  } catch (err) {
    console.error('[whatsapp] template submits failed', err);
  }
  return { submitted };
}
