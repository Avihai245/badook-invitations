import 'server-only';
import { loadAccount } from '@/features/billing/server/account';
import { hostDb } from '@/features/invitations/server/host-db';
import { TEMPLATES } from '@/features/invitations/templates/registry';
import { isPremiumTemplate } from '@/features/invitations/templates/tier';
import { eventExtras } from '@/features/flags/server';
import { serverEnv } from '@/lib/env';
import { rateKey } from '@/lib/links/tokens';
import { getActingAs } from '@/lib/supabase/session';
import { serviceDb } from '@/lib/supabase/server';
import type { CatalogTemplate } from '../model/tidy';
import { askAgent, type AgentAiConfig } from './ai';
import { loadSnapshot } from './snapshot';
import type { AgentDeps } from './turn';

/** The model the agent runs on where none is set (INVITES_AGENT_AI_MODEL, INVITES_AI_MODEL). */
export const DEFAULT_AGENT_MODEL = 'claude-opus-5-5';

/**
 * The model the agent runs on here (null: there is no key, or the agent is switched off). Anthropic's
 * key first (the agent's prompts are written for it); without it OpenAI's, on INVITES_AGENT_AI_MODEL_OPENAI
 * or the site's OpenAI model (INVITES_AI_MODEL_OPENAI, which has a default of its own).
 */
export function agentAi(): AgentAiConfig | null {
  const env = serverEnv();
  if (!env.INVITES_AGENT) return null;
  if (env.ANTHROPIC_API_KEY)
    return {
      provider: 'anthropic',
      apiKey: env.ANTHROPIC_API_KEY,
      // on wherever the key is: a deployment that set no model gets the default one
      model: env.INVITES_AGENT_AI_MODEL || env.INVITES_AI_MODEL || DEFAULT_AGENT_MODEL,
      apiBase: env.INVITES_AI_API_BASE,
    };
  if (env.OPENAI_API_KEY)
    return {
      provider: 'openai',
      apiKey: env.OPENAI_API_KEY,
      model: env.INVITES_AGENT_AI_MODEL_OPENAI || env.INVITES_AI_MODEL_OPENAI,
      apiBase: env.INVITES_AI_API_BASE_OPENAI,
    };
  return null;
}

/** Whether this deployment offers the agent (its entries in the app show only then). */
export const agentAvailable = () => agentAi() !== null;

/** The designs a host may start from, in the gallery's order, named in the screen's language. */
export function agentCatalog(ui: 'he' | 'en'): CatalogTemplate[] {
  return [...TEMPLATES.values()]
    .filter(({ manifest }) => manifest.listed)
    .map(({ manifest }) => ({
      id: manifest.id,
      name: manifest.name[ui] ?? manifest.name.en ?? manifest.id,
      categories: manifest.categories,
      premium: isPremiumTemplate(manifest),
      animated: !!manifest.scene,
    }));
}

const hostsName = (hosts: {
  primary: Record<string, string | undefined>;
  secondary: Record<string, string | undefined> | null;
}) =>
  [Object.values(hosts.primary).find(Boolean), Object.values(hosts.secondary ?? {}).find(Boolean)]
    .filter(Boolean)
    .join(' & ');

/** The real dependencies of the agent's API (tests pass their own). */
export function agentDeps(ui: 'he' | 'en' = 'he'): AgentDeps {
  const env = serverEnv();
  const config = agentAi();
  // the event read once per request: the ownership check and the snapshot share it
  const events = new Map<string, ReturnType<typeof hostDb.get>>();
  const eventOf = (id: string, ownerId: string) => {
    const key = `${ownerId}:${id}`;
    let pending = events.get(key);
    if (!pending) events.set(key, (pending = hostDb.get(id, ownerId)));
    return pending;
  };
  // the account read once per request too (the day's limit and the start chat's plan)
  let account: ReturnType<typeof loadAccount> | null = null;
  const accountOf = (user: { id: string; email: string | null }) =>
    (account ??= loadAccount({ id: user.id, email: user.email ?? undefined }));
  return {
    ai: config ? (input) => askAgent(input, config) : null,
    brand: env.INVITES_BRAND_NAME,
    async event(id, ownerId) {
      const event = await eventOf(id, ownerId);
      return event ? { id: event.id, status: event.status, timezone: event.draft.timezone } : null;
    },
    async snapshot(id, ownerId) {
      const event = await eventOf(id, ownerId);
      if (!event) throw new Error('agent snapshot: no such event');
      return loadSnapshot(event, ownerId);
    },
    async start(user) {
      const [acc, list] = await Promise.all([accountOf(user), hostDb.list(user.id).catch(() => [])]);
      const room = acc.limits.activeInvitations;
      return {
        events: list
          .filter((e) => e.status !== 'archived')
          .map((e) => ({ name: hostsName(e.hosts) || e.eventType, date: e.date, status: e.status })),
        plan: {
          name: acc.effective,
          canCreate: room === null || acc.activeInvitations < room,
          publishesPremium: acc.limits.premiumTemplates,
        },
        catalog: agentCatalog(ui),
      };
    },
    paid: async (user, eventId) =>
      (await accountOf(user)).limits.aiTools || (!!eventId && (await eventExtras(eventId)).pass),
    actingStaff: async () => (await getActingAs())?.staff.id ?? null,
    async rateHit(key, limit, windowSeconds) {
      const { data, error } = await serviceDb().rpc('gallery_rate_hit', {
        p_key_hash: key,
        p_limit: limit,
        p_window_seconds: windowSeconds,
      });
      if (error) throw new Error(`gallery_rate_hit: ${error.message}`);
      return data === true;
    },
    rateKey: (scope, value) => rateKey('agent', scope, value),
    limits: {
      perMinute: 12,
      perDay: env.INVITES_AGENT_DAILY_LIMIT,
    },
  };
}
