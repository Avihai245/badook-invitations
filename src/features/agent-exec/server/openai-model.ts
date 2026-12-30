import { randomUUID } from 'node:crypto';
import type { ModelCall, ModelMessage, ModelRequest, ModelResponse, ModelTool } from './model';

/**
 * The agent on OpenAI's Chat Completions API, for a deployment with OPENAI_API_KEY and no Anthropic
 * key. The turn loop, the tools, the levels and the stored conversation stay as they are: this
 * translates one step's request from the Messages shape the loop speaks, and the answer back to it.
 * The conversation is stored in that shape too, so a deployment can change provider between turns.
 */

export interface OpenAiConfig {
  apiKey: string;
  model: string;
  /** the API's origin, without /v1 (INVITES_AI_API_BASE_OPENAI) */
  apiBase: string;
  /** OpenAI's reasoning effort (INVITES_AGENT_EXEC_EFFORT_OPENAI, low by default: a step has ~24 s) */
  effort: 'low' | 'medium' | 'high';
  /** the model to use instead when the account refuses `model` (not found, no access) */
  fallbackModel?: string;
}

/** A description longer than this goes in full into the system message (a cap some deployments have). */
export const OPENAI_DESCRIPTION_MAX = 1000;
const MAX_COMPLETION_TOKENS = 16000;

type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | {
      role: 'assistant';
      content: string | null;
      tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
    }
  | { role: 'tool'; tool_call_id: string; content: string };

interface ChatResponse {
  choices?: {
    finish_reason?: string | null;
    message?: {
      content?: string | null;
      refusal?: string | null;
      tool_calls?: { id?: string; type?: string; function?: { name?: string; arguments?: string } }[];
    };
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { type?: string; code?: string; message?: string };
}

type Block = { type: string; [k: string]: unknown };
const blocksOf = (content: unknown): Block[] =>
  Array.isArray(content) ? (content as Block[]) : [{ type: 'text', text: String(content ?? '') }];

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : blocksOf(content)
        .map((b) => (b.type === 'text' && typeof b.text === 'string' ? b.text : ''))
        .filter(Boolean)
        .join('\n');

/**
 * The tools as functions. A long description keeps its first sentences here; the whole text goes into
 * the system message (toolNotes), so nothing the model is told is lost.
 */
export function openAiTools(tools: readonly ModelTool[]) {
  return tools.map((t) => ({
    type: 'function' as const,
    function: {
      name: t.name,
      description: t.description.length > OPENAI_DESCRIPTION_MAX ? short(t.description) : t.description,
      parameters: t.input_schema,
    },
  }));
}

/** A long description's first sentences, a pointer to the whole, and its risk tag ("[risk …]") kept. */
function short(description: string): string {
  const tag = /\s(\[risk [^\]]*\])$/.exec(description)?.[1] ?? '';
  const pointer = ' (The full description is under "Tool notes" in the system message.)';
  const room = OPENAI_DESCRIPTION_MAX - pointer.length - tag.length - 2;
  return `${shorten(description.slice(0, description.length - tag.length), room)}${pointer}${tag ? ` ${tag}` : ''}`;
}

function shorten(text: string, max: number): string {
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'));
  return (end > max / 2 ? cut.slice(0, end + 1) : cut).trim();
}

/** The full text of each description that openAiTools shortened. */
export function toolNotes(tools: readonly ModelTool[]): string {
  const long = tools.filter((t) => t.description.length > OPENAI_DESCRIPTION_MAX);
  return long.length ? `\n\nTool notes:\n${long.map((t) => `- ${t.name}: ${t.description}`).join('\n')}` : '';
}

/**
 * The conversation in Chat Completions' shape: tool_use blocks become an assistant's tool_calls, and
 * each call's result goes in a tool message right after that assistant message, wherever the stored
 * result sits: a card's button can add the app's note between a step's calls and their results, and
 * the API refuses anything between them. Thinking blocks are left out. A call without its result, or
 * a result without its call (the edge of the stored window), is dropped: the API refuses either.
 */
export function toOpenAiMessages(system: string, messages: readonly ModelMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [{ role: 'system', content: system }];
  const results = new Map<string, string>();
  for (const m of messages)
    if (m.role === 'user')
      for (const b of blocksOf(m.content))
        if (b.type === 'tool_result' && typeof b.tool_use_id === 'string' && !results.has(b.tool_use_id))
          results.set(b.tool_use_id, textOf(b.content) || '{}');
  const sent = new Set<string>();
  for (const m of messages) {
    const blocks = blocksOf(m.content);
    const text = blocks
      .filter((b) => b.type === 'text' && typeof b.text === 'string' && b.text.trim())
      .map((b) => b.text as string)
      .join('\n');
    if (m.role === 'assistant') {
      const calls = blocks
        .filter(
          (b) => b.type === 'tool_use' && typeof b.id === 'string' && results.has(b.id) && !sent.has(b.id),
        )
        .map((b) => {
          sent.add(b.id as string);
          return {
            id: b.id as string,
            type: 'function' as const,
            function: { name: String(b.name), arguments: JSON.stringify(b.input ?? {}) },
          };
        });
      if (!text && !calls.length) continue;
      out.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
      for (const c of calls) out.push({ role: 'tool', tool_call_id: c.id, content: results.get(c.id)! });
      continue;
    }
    if (text) out.push({ role: 'user', content: text });
  }
  return out;
}

const STOP: Record<string, ModelResponse['stop_reason']> = {
  stop: 'end_turn',
  tool_calls: 'tool_use',
  function_call: 'tool_use',
  length: 'max_tokens',
  content_filter: 'refusal',
};

/**
 * An answer back in the Messages shape. Arguments that are not a JSON object become an input no tool
 * accepts (every tool's input is a strict object), so the call fails its check instead of running on
 * a guess.
 */
export function fromOpenAi(body: ChatResponse): ModelResponse {
  const choice = body.choices?.[0];
  const message = choice?.message ?? {};
  const usage = {
    input_tokens: body.usage?.prompt_tokens ?? 0,
    output_tokens: body.usage?.completion_tokens ?? 0,
  } as unknown as ModelResponse['usage'];
  const content: Block[] = [];
  if (message.refusal || choice?.finish_reason === 'content_filter')
    return {
      content: [
        { type: 'text', text: message.refusal?.trim() || 'refused', citations: null },
      ] as unknown as ModelResponse['content'],
      stop_reason: 'refusal',
      usage,
    };
  if (typeof message.content === 'string' && message.content.trim())
    content.push({ type: 'text', text: message.content, citations: null });
  const ids = new Set<string>();
  for (const call of message.tool_calls ?? []) {
    if (call.type && call.type !== 'function') continue;
    let input: unknown;
    try {
      input = JSON.parse(call.function?.arguments || '{}');
    } catch {
      input = null;
    }
    content.push({
      type: 'tool_use',
      // the id is the action's key in the thread: one the API left out, or repeated, is made unique here
      id: uniqueId(call.id, ids),
      name: call.function?.name ?? '',
      input:
        input && typeof input === 'object' && !Array.isArray(input) ? input : { unreadable_arguments: true },
    });
  }
  // nothing to say and nothing to do (an empty answer, or every token spent on reasoning): an error
  // for the turn to report, never a silent, empty message in the thread
  if (!content.length)
    throw new OpenAiError(502, `openai: empty answer (${choice?.finish_reason ?? 'no choice'})`);
  const calls = content.some((b) => b.type === 'tool_use');
  return {
    content: content as unknown as ModelResponse['content'],
    // an answer cut off at the cap stops the turn (as on Anthropic), even with calls in it
    stop_reason:
      choice?.finish_reason === 'length'
        ? 'max_tokens'
        : calls
          ? 'tool_use'
          : (STOP[choice?.finish_reason ?? 'stop'] ?? 'end_turn'),
    usage,
  };
}

const uniqueId = (id: string | undefined, seen: Set<string>): string => {
  const out =
    id && /^[A-Za-z0-9_-]{1,64}$/.test(id) && !seen.has(id)
      ? id
      : `call_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
  seen.add(out);
  return out;
};

/** gpt-4* and gpt-3.5* take max_tokens; the reasoning families take max_completion_tokens. */
const tokenParamFor = (model: string): 'max_tokens' | 'max_completion_tokens' =>
  /^(gpt-4|gpt-3\.5)/i.test(model) ? 'max_tokens' : 'max_completion_tokens';
const reasons = (model: string) => /^(gpt-[5-9]|o\d)/i.test(model);

/** The GPT-6 models take tools on Chat Completions only with no reasoning (they refuse any other effort). */
const toolsWithoutEffort = (model: string) => /^gpt-6/i.test(model);

/** What this server learned the model refuses (the token parameter's name, the reasoning effort). */
const learned = {
  tokenParam: null as 'max_tokens' | 'max_completion_tokens' | null,
  noEffort: false,
  /** models the account refused (not found, no access) and when: the fallback runs instead for an hour */
  refused: new Map<string, number>(),
};

/** How long a refused model is left alone before it is asked for again (access may be granted since). */
const REFUSED_FOR_MS = 60 * 60_000;

/** The account can't use this model: it doesn't exist for it, or it has no access. */
const modelRefused = (status: number, code: string, message: string) =>
  code === 'model_not_found' ||
  (status === 404 && /model/i.test(message)) ||
  /model .*(does not exist|not found|do not have access|not available)/i.test(message);

export class OpenAiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** One step on OpenAI: a refused setting is asked again without it, a busy API once more. */
export function openAiModel(config: OpenAiConfig, fetchImpl: typeof fetch = fetch): ModelCall {
  return async ({ system, tools, messages, timeoutMs }: ModelRequest) => {
    const deadline = Date.now() + Math.max(5_000, timeoutMs);
    const chat = toOpenAiMessages(system + toolNotes(tools), messages);
    const functions = openAiTools(tools);
    let retried = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      const model =
        config.fallbackModel && Date.now() - (learned.refused.get(config.model) ?? -Infinity) < REFUSED_FOR_MS
          ? config.fallbackModel
          : config.model;
      const tokenParam = learned.tokenParam ?? tokenParamFor(model);
      const effort = reasons(model) && !learned.noEffort;
      const res = await fetchImpl(`${config.apiBase}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({
          model,
          [tokenParam]: MAX_COMPLETION_TOKENS,
          messages: chat,
          ...(functions.length ? { tools: functions } : {}),
          ...(effort
            ? { reasoning_effort: functions.length && toolsWithoutEffort(model) ? 'none' : config.effort }
            : {}),
        }),
        signal: AbortSignal.timeout(Math.max(1_000, deadline - Date.now())),
      });
      const body = (await res.json().catch(() => null)) as ChatResponse | null;
      if (res.ok && body) return fromOpenAi(body);
      const message = body?.error?.message ?? '';
      if (
        config.fallbackModel &&
        config.fallbackModel !== config.model &&
        model === config.model &&
        res.status !== 401 &&
        modelRefused(res.status, String((body?.error as { code?: unknown } | undefined)?.code ?? ''), message)
      ) {
        learned.refused.set(config.model, Date.now());
        console.warn(`[agent] the account can't use ${config.model}: using ${config.fallbackModel}`);
        continue;
      }
      if (res.status === 400) {
        const other = tokenParam === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens';
        if (message.includes(tokenParam) && message.includes(other) && learned.tokenParam !== other) {
          learned.tokenParam = other;
          continue;
        }
        if (effort && /reasoning_effort|reasoning\.effort/i.test(message)) {
          learned.noEffort = true;
          continue;
        }
      }
      if ((res.status === 429 || res.status >= 500) && !retried && deadline - Date.now() > 10_000) {
        retried = true;
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      // the API's words, for the server's log; not on an auth error (they quote part of the key)
      const said = res.status === 401 || res.status === 403 ? '' : `: ${message.slice(0, 240)}`;
      throw new OpenAiError(res.status, `openai ${res.status} ${body?.error?.type ?? ''}${said}`);
    }
    throw new OpenAiError(400, 'openai: settings refused');
  };
}

/** For tests: forget what the model refused. */
export function resetOpenAiLearned() {
  learned.tokenParam = null;
  learned.noEffort = false;
  learned.refused.clear();
}
