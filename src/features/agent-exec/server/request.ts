import 'server-only';
import { createHash } from 'node:crypto';
import { hostDepsFor } from '@/features/invitations/server/host-route';
import { serverEnv } from '@/lib/env';
import { requestBaseUrl } from '@/lib/request-url';
import { serviceDb } from '@/lib/supabase/server';
import { getActingAs, getSessionUser } from '@/lib/supabase/session';
import { allTools } from '../tools';
import type { ActionDeps } from './actions';
import { agentAccess } from './access';
import { inputSchemaOf } from './registry';
import { agentSystemPrompt, modelTools } from './prompt';
import { dbStore } from './store';

let toolsCache: ReturnType<typeof modelTools> | null = null;
export const agentModelTools = () => (toolsCache ??= modelTools(allTools, inputSchemaOf));

export interface AgentRequest {
  userId: string;
  deps: ActionDeps;
}

/** The request's user and dependencies, or the HTTP status to answer with. */
export async function agentRequest(): Promise<AgentRequest | { status: number; code: string }> {
  const user = await getSessionUser();
  if (!user) return { status: 401, code: 'unauthorized' };
  const acting = await getActingAs();
  const real = acting?.staff ?? user;
  const access = await agentAccess(real);
  if (access === 'plan') return { status: 402, code: 'plan' };
  if (access !== 'on') return { status: 404, code: 'not_found' };
  return {
    userId: user.id,
    deps: {
      store: await dbStore(),
      tools: allTools,
      actorId: real.id,
      ctx: {
        userId: user.id,
        email: user.email ?? null,
        actingAs: !!acting,
        deps: hostDepsFor(user),
        base: await requestBaseUrl(),
        now: () => Date.now(),
      },
    },
  };
}

export const agentSystem = () => agentSystemPrompt('Badook');

/** The per-host hourly cap and the site's daily one (support_rate_hit, the support chat's counter). */
export async function agentRateOk(userId: string): Promise<boolean> {
  const env = serverEnv();
  const key = (who: string) =>
    createHash('sha256').update(`${env.INVITES_IP_HASH_SALT}:agent:${who}`).digest('hex');
  const hit = async (k: string, limit: number, window: number) => {
    const { data, error } = await serviceDb().rpc('support_rate_hit', {
      p_key_hash: k,
      p_limit: limit,
      p_window_seconds: window,
    });
    if (error) throw new Error(`support_rate_hit: ${error.message}`);
    return data === true;
  };
  return (
    (await hit(key(userId), env.INVITES_AGENT_EXEC_HOURLY_LIMIT, 3600)) &&
    (await hit(key('global'), env.INVITES_AGENT_EXEC_DAILY_LIMIT, 24 * 3600))
  );
}
