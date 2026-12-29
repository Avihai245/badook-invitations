import { afterEach, describe, expect, it, vi } from 'vitest';

// The OpenAI text models the site runs on (lib/env): the ones OpenAI shut down are never asked for.
vi.mock('server-only', () => ({}));

const NAMES = [
  'INVITES_AI_MODEL_OPENAI',
  'INVITES_SUPPORT_CHAT_MODEL_OPENAI',
  'INVITES_AI_IMAGE_MAINLINE_MODEL',
] as const;

const envWith = async (model: string) => {
  for (const name of [...NAMES, 'INVITES_AGENT_EXEC_MODEL_OPENAI', 'INVITES_AGENT_AI_MODEL_OPENAI'])
    vi.stubEnv(name, model);
  vi.resetModules(); // serverEnv() reads the environment once
  return (await import('@/lib/env')).serverEnv();
};

describe('OpenAI’s text models', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['', 'gpt-5', 'gpt-5-mini', 'gpt-5-nano', 'gpt-5-mini-2025-08-07'])(
    '"%s" runs on the current default',
    async (model) => {
      const env = await envWith(model);
      for (const name of NAMES) expect(env[name]).toBe('gpt-6-luna');
      // empty: the agents' own defaults
      expect(env.INVITES_AGENT_EXEC_MODEL_OPENAI).toBe('');
      expect(env.INVITES_AGENT_AI_MODEL_OPENAI).toBe('');
    },
  );

  it('a model that still runs is used as set', async () => {
    const env = await envWith('gpt-6.1-terra');
    for (const name of NAMES) expect(env[name]).toBe('gpt-6.1-terra');
    expect(env.INVITES_AGENT_EXEC_MODEL_OPENAI).toBe('gpt-6.1-terra');
  });
});
