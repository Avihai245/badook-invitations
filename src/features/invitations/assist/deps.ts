import 'server-only';
import { aiToolsAllowed } from '@/features/billing/server/account';
import { featuresFor } from '@/features/flags/server';
import { ask, wordsAiConfig } from '@/features/planning/server/ai';
import { serverEnv } from '@/lib/env';
import { rateKey } from '@/lib/links/tokens';
import { serviceDb } from '@/lib/supabase/server';
import type { HostDeps } from '../server/host-api';
import { hostDb } from '../server/host-db';
import { getTemplate } from '../templates/registry';
import { EDIT_PROMPT, EDIT_SCHEMA } from './edits';
import { assistAi, type AssistDeps } from './server';

/** The real dependencies of "change the invitation in words" (tests pass their own). */
export function assistDeps(
  host: Pick<HostDeps, 'features'>,
  user: { id: string; email: string | null },
): AssistDeps {
  const env = serverEnv();
  return {
    draft: async (id, ownerId) => (await hostDb.get(id, ownerId))?.draft ?? null,
    template: getTemplate,
    allowed: () => aiToolsAllowed({ id: user.id, email: user.email ?? undefined }),
    features: async (id) => {
      const has = await (host.features ? host.features(id) : featuresFor(id));
      return { liveGallery: has.has('live_gallery'), cinematic: has.has('cinematic') };
    },
    // Anthropic's model when it is set up, else OpenAI's (the smart agent's edits come here too)
    ai: assistAi(wordsAiConfig(env), ask, EDIT_PROMPT, EDIT_SCHEMA),
    async rateHit(key, limit, windowSeconds) {
      const { data, error } = await serviceDb().rpc('gallery_rate_hit', {
        p_key_hash: key,
        p_limit: limit,
        p_window_seconds: windowSeconds,
      });
      if (error) throw new Error(`gallery_rate_hit: ${error.message}`);
      return data === true;
    },
    rateKey: (scope, value) => rateKey('invitation-assist', scope, value),
    limits: { perAccount: env.INVITES_EDIT_AI_DAILY_LIMIT, site: env.INVITES_AI_DAILY_LIMIT },
  };
}

/** Whether this deployment has the model (the editor offers "change it in words" only then). */
export const assistAvailable = () => wordsAiConfig(serverEnv()) !== null;
