import 'server-only';
import { AGENT } from '../model/protocol';
import type { ChatMessage } from '../model/digest';

/**
 * The agent's model: one call per host message to the configured model (the Anthropic Messages API,
 * over fetch like the site's other AI features). The request is laid out for the API's prompt cache:
 * the rules (constant) first, then the event's state (changes only when something was written), then
 * the conversation. One structured JSON answer; a model that doesn't take the structured format or the
 * effort setting is asked without it (remembered per server, per schema). Never logs what the host or
 * the model wrote — only what went wrong and how long it took.
 */

export interface AgentAiConfig {
  /** whose API answers: Anthropic's Messages API (the default) or OpenAI's Chat Completions */
  provider?: 'anthropic' | 'openai';
  apiKey: string;
  model: string;
  apiBase: string;
}

export interface AskAgentInput {
  /** which profile (the log's word, and the key the format fallback is remembered under) */
  profile: 'start' | 'event';
  system: string;
  /** the state block: the first thing in the conversation, cached apart from the rules */
  state: string;
  messages: readonly ChatMessage[];
  schema: object;
  /** how long this call may take in all (the request's time, less what was already spent) */
  budgetMs: number;
}

export type AskAgentResult =
  | { status: 'ok'; json: unknown; usage: Usage | null }
  | { status: 'refused' }
  | { status: 'error'; error: 'timeout' | 'cut_short' | 'not_json' | 'failed' };

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

interface MessagesResponse {
  content?: { type?: string; text?: string }[];
  stop_reason?: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
  error?: { type?: string; message?: string };
  request_id?: string;
}

const state = {
  noFormat: new Set<string>(),
  noEffort: false,
  // OpenAI's own: what its models refused, apart from Anthropic's (a deployment may hold both keys)
  openai: {
    noFormat: new Set<string>(),
    noEffort: false,
    tokenParam: null as 'max_tokens' | 'max_completion_tokens' | null,
  },
};
export const resetAgentAiState = () => {
  state.noFormat.clear();
  state.noEffort = false;
  state.openai.noFormat.clear();
  state.openai.noEffort = false;
  state.openai.tokenParam = null;
};

function parseJson(text: string): unknown {
  const candidates = [text.trim()];
  const brace = /\{[\s\S]*\}/.exec(text);
  if (brace) candidates.push(brace[0]);
  for (const c of candidates) {
    try {
      const v: unknown = JSON.parse(c);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    } catch {
      // not JSON: the next
    }
  }
  return undefined;
}

export async function askAgent(
  input: AskAgentInput,
  config: AgentAiConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<AskAgentResult> {
  if (config.provider === 'openai') return askOpenAi(input, config, fetchImpl);
  const deadline = Date.now() + input.budgetMs;
  const [first, ...rest] = input.messages;
  if (!first || first.role !== 'user') return { status: 'error', error: 'failed' };
  let last: AskAgentResult = { status: 'error', error: 'failed' };
  for (let attempt = 0; attempt < 2; attempt++) {
    const left = deadline - Date.now();
    // an attempt that cannot finish only keeps the host waiting for an error
    if (left < AGENT.minAttemptMs) {
      if (attempt === 0) last = { status: 'error', error: 'timeout' };
      break;
    }
    const structured = !state.noFormat.has(input.profile);
    const effort = !state.noEffort;
    const outputConfig = {
      ...(effort ? { effort: 'low' } : {}),
      ...(structured ? { format: { type: 'json_schema', schema: input.schema } } : {}),
    };
    let res: Response;
    try {
      res = await fetchImpl(`${config.apiBase}/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': config.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: config.model,
          max_tokens: AGENT.maxTokens,
          system: [
            { type: 'text', text: input.system, cache_control: { type: 'ephemeral' } },
            // without the structured format the shape has to be spelled out
            ...(structured
              ? []
              : [
                  {
                    type: 'text',
                    text: `Answer with one JSON object only, no other text, exactly in this JSON Schema:\n${JSON.stringify(input.schema)}`,
                  },
                ]),
          ],
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: input.state, cache_control: { type: 'ephemeral' } },
                { type: 'text', text: first.content },
              ],
            },
            ...rest,
          ],
          ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
        }),
        signal: AbortSignal.timeout(left),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      last = {
        status: 'error',
        error: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'failed',
      };
      if (last.error === 'timeout') break;
      continue;
    }
    const body = (await res.json().catch(() => null)) as MessagesResponse | null;
    if (!res.ok) {
      const message = body?.error?.message ?? '';
      // the provider's own words about a request it turned down (never the host's): without them a
      // rejected schema or setting could not be told from an outage
      console.error(
        `[agent] model ${res.status} ${body?.error?.type ?? ''} (${input.profile}): ${message.slice(0, 240)}`,
      );
      last = { status: 'error', error: 'failed' };
      if (res.status === 400 && effort && /effort/i.test(message)) {
        state.noEffort = true;
        attempt--;
        continue;
      }
      if (
        res.status === 400 &&
        structured &&
        // the provider's words about the format itself, never about a message of the conversation
        // (a refused message must not switch the format off for every later host)
        !/\bmessages?[.[ :]/i.test(message) &&
        /output_config|output_format|json_schema|structured output|schema|grammar|compil/i.test(message)
      ) {
        state.noFormat.add(input.profile);
        attempt--;
        continue;
      }
      if (res.status === 429 || res.status === 529 || res.status >= 500) {
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      break;
    }
    if (body?.stop_reason === 'refusal') return { status: 'refused' };
    const text = (Array.isArray(body?.content) ? body.content : [])
      .filter((b) => !!b && typeof b === 'object' && b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('');
    const json = parseJson(text);
    if (json !== undefined) {
      const u = body?.usage;
      return {
        status: 'ok',
        json,
        usage: u
          ? {
              input: u.input_tokens ?? 0,
              output: u.output_tokens ?? 0,
              cacheRead: u.cache_read_input_tokens ?? 0,
              cacheWrite: u.cache_creation_input_tokens ?? 0,
            }
          : null,
      };
    }
    last = { status: 'error', error: body?.stop_reason === 'max_tokens' ? 'cut_short' : 'not_json' };
    // an answer that ran out of room would run out again
    if (last.error === 'cut_short') break;
  }
  return last;
}

interface ChatCompletionResponse {
  choices?: {
    message?: { content?: string | null; refusal?: string | null };
    finish_reason?: string;
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
  error?: { type?: string; code?: string; message?: string };
}

/**
 * OpenAI's room for an answer: on its reasoning models (gpt-5 and the o-series) the cap counts the
 * reasoning too, so it is wider than Anthropic's, where thinking is not asked for.
 */
const OPENAI_MAX_TOKENS = AGENT.maxTokens * 2;

/** The token cap's name: gpt-4* and gpt-3.5* take max_tokens, the reasoning families the other (as support/chat.ts guesses). */
const openAiTokenParam = (model: string): 'max_tokens' | 'max_completion_tokens' =>
  /^(gpt-4|gpt-3\.5)/i.test(model) ? 'max_tokens' : 'max_completion_tokens';

/**
 * The same call over OpenAI's Chat Completions API: the rules as the system message, the state and the
 * first message as the first user message (OpenAI caches a long shared prefix on its own), one JSON
 * answer in the schema (strict structured output; the schema is written for it). Same budget, same two
 * attempts, same results; what a model refused (the format, the reasoning effort, the token parameter's
 * name) is remembered per server, apart from Anthropic's.
 */
async function askOpenAi(
  input: AskAgentInput,
  config: AgentAiConfig,
  fetchImpl: typeof fetch,
): Promise<AskAgentResult> {
  const deadline = Date.now() + input.budgetMs;
  const [first, ...rest] = input.messages;
  if (!first || first.role !== 'user') return { status: 'error', error: 'failed' };
  const known = state.openai;
  let last: AskAgentResult = { status: 'error', error: 'failed' };
  let fallbacks = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const left = deadline - Date.now();
    if (left < AGENT.minAttemptMs) {
      if (attempt === 0) last = { status: 'error', error: 'timeout' };
      break;
    }
    const structured = !known.noFormat.has(input.profile);
    // only the reasoning families take the setting; another model is told once and remembered
    const effort = !known.noEffort && /^(gpt-[5-9]|o\d)/i.test(config.model);
    const tokenParam = known.tokenParam ?? openAiTokenParam(config.model);
    let res: Response;
    try {
      res = await fetchImpl(`${config.apiBase}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({
          model: config.model,
          [tokenParam]: OPENAI_MAX_TOKENS,
          messages: [
            { role: 'system', content: input.system },
            // without the structured format the shape has to be spelled out (and json_object mode
            // wants the word JSON in the conversation)
            ...(structured
              ? []
              : [
                  {
                    role: 'system',
                    content: `Answer with one JSON object only, no other text, exactly in this JSON Schema:\n${JSON.stringify(input.schema)}`,
                  },
                ]),
            { role: 'user', content: `${input.state}\n\n${first.content}` },
            ...rest.map((m) => ({ role: m.role, content: m.content })),
          ],
          response_format: structured
            ? {
                type: 'json_schema',
                json_schema: { name: `agent_${input.profile}`, strict: true, schema: input.schema },
              }
            : { type: 'json_object' },
          ...(effort ? { reasoning_effort: 'low' } : {}),
        }),
        signal: AbortSignal.timeout(left),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      last = {
        status: 'error',
        error: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'failed',
      };
      if (last.error === 'timeout') break;
      continue;
    }
    const body = (await res.json().catch(() => null)) as ChatCompletionResponse | null;
    if (!res.ok) {
      const message = body?.error?.message ?? '';
      console.error(
        `[agent] model ${res.status} ${body?.error?.type ?? body?.error?.code ?? ''} (${input.profile}, openai): ${message.slice(0, 240)}`,
      );
      last = { status: 'error', error: 'failed' };
      // a refused setting is asked again without it, a few times at most (never without end)
      if (res.status === 400 && fallbacks < 3) {
        const other = tokenParam === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens';
        if (message.includes(tokenParam) && message.includes(other)) {
          known.tokenParam = other;
          fallbacks++;
          attempt--;
          continue;
        }
        if (effort && /reasoning_effort|reasoning\.effort/i.test(message)) {
          known.noEffort = true;
          fallbacks++;
          attempt--;
          continue;
        }
        if (
          structured &&
          !/\bmessages?[.[ :]/i.test(message) &&
          /response_format|json_schema|structured output|schema/i.test(message)
        ) {
          known.noFormat.add(input.profile);
          fallbacks++;
          attempt--;
          continue;
        }
      }
      if (res.status === 429 || res.status >= 500) {
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      break;
    }
    const choice = Array.isArray(body?.choices) ? body.choices[0] : undefined;
    if (choice?.message?.refusal) return { status: 'refused' };
    const text = typeof choice?.message?.content === 'string' ? choice.message.content : '';
    const json = parseJson(text);
    if (json !== undefined) {
      const u = body?.usage;
      return {
        status: 'ok',
        json,
        usage: u
          ? {
              input: u.prompt_tokens ?? 0,
              output: u.completion_tokens ?? 0,
              cacheRead: u.prompt_tokens_details?.cached_tokens ?? 0,
              cacheWrite: 0,
            }
          : null,
      };
    }
    last = { status: 'error', error: choice?.finish_reason === 'length' ? 'cut_short' : 'not_json' };
    if (last.error === 'cut_short') break;
  }
  return last;
}
