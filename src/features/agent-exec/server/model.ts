import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { serverEnv } from '@/lib/env';
import { openAiModel } from './openai-model';

/**
 * The model behind the agent: Anthropic's Messages API with tools (or OpenAI's, openai-model.ts, which
 * speaks this same shape to the turn loop) (no streaming — each step is one
 * request, the turn loop streams its own events). Prompt caching on the tools and the system prompt,
 * which never change between steps; the conversation is append-only (thinking blocks go back as they
 * came). A refusal falls back server-side to another model ("default").
 */

export type ModelMessage = Anthropic.Beta.BetaMessageParam;
export type ModelResponse = Pick<Anthropic.Beta.BetaMessage, 'content' | 'stop_reason' | 'usage'>;
export interface ModelTool {
  name: string;
  description: string;
  input_schema: { type: 'object'; [k: string]: unknown };
}

export interface ModelRequest {
  system: string;
  tools: ModelTool[];
  messages: ModelMessage[];
  /** how long this step may take (ms) */
  timeoutMs: number;
}

export type ModelCall = (req: ModelRequest) => Promise<ModelResponse>;

/** The model id: INVITES_AGENT_EXEC_MODEL, else the current Opus. */
export const DEFAULT_AGENT_MODEL = 'claude-opus-5-5';
/** The agent's model on OpenAI's key when INVITES_AGENT_EXEC_MODEL_OPENAI isn't set. */
export const DEFAULT_AGENT_MODEL_OPENAI = 'gpt-6-luna';

let client: Anthropic | null = null;

/**
 * The model this deployment runs the agent on: Anthropic's when its key is set (the prompts are written
 * for it), else OpenAI's on OPENAI_API_KEY (INVITES_AGENT_EXEC_MODEL_OPENAI, else the site's OpenAI
 * model), else none and the chat stays off.
 */
export function agentModel(): ModelCall | null {
  const env = serverEnv();
  if (env.ANTHROPIC_API_KEY) return anthropicModel;
  if (env.OPENAI_API_KEY)
    return openAiModel({
      apiKey: env.OPENAI_API_KEY,
      // the cheapest supported model by default (the owner, 2026-12-29: gpt-5 was shut down); the
      // site's own model if the account can't use it
      // (a model set on purpose is used as it is: a mistake there shows as an error, not a quiet downgrade)
      model: env.INVITES_AGENT_EXEC_MODEL_OPENAI || DEFAULT_AGENT_MODEL_OPENAI,
      ...(env.INVITES_AGENT_EXEC_MODEL_OPENAI
        ? {}
        : { fallbackModel: env.INVITES_AGENT_AI_MODEL_OPENAI || env.INVITES_AI_MODEL_OPENAI }),
      apiBase: env.INVITES_AI_API_BASE_OPENAI,
      effort: env.INVITES_AGENT_EXEC_EFFORT_OPENAI,
    });
  return null;
}

export function agentModelConfigured(): boolean {
  const env = serverEnv();
  return !!(env.ANTHROPIC_API_KEY || env.OPENAI_API_KEY);
}

export const anthropicModel: ModelCall = async ({ system, tools, messages, timeoutMs }) => {
  const env = serverEnv();
  client ??= new Anthropic({
    apiKey: env.ANTHROPIC_API_KEY,
    baseURL: env.INVITES_AI_API_BASE,
    maxRetries: 1,
  });
  const last = tools.length - 1;
  const response = await client.beta.messages.create(
    {
      model: env.INVITES_AGENT_EXEC_MODEL || DEFAULT_AGENT_MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: env.INVITES_AGENT_EXEC_EFFORT },
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      tools: tools.map((t, i) => (i === last ? { ...t, cache_control: { type: 'ephemeral' as const } } : t)),
      messages,
    },
    { timeout: Math.max(5_000, timeoutMs) },
  );
  return { content: response.content, stop_reason: response.stop_reason, usage: response.usage };
};
