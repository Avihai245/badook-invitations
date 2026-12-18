import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENT } from '@/features/agent/model/protocol';
import { AGENT_EVENT_SCHEMA, AGENT_START_SCHEMA } from '@/features/agent/model/schema';
import { askAgent, resetAgentAiState, type AskAgentInput } from '@/features/agent/server/ai';

vi.mock('server-only', () => ({}));

/**
 * The agent's call to its model (features/agent/server/ai.ts), over a faked fetch: the request the
 * Messages API expects, how each kind of answer is read, when it tries again and when it does not,
 * and what it remembers about a model that refuses the structured format or the effort setting.
 */

const CONFIG = { apiKey: 'sk-test-key', model: 'claude-test-model', apiBase: 'https://api.model.example' };
const SECRET_SYSTEM = 'RULES-OF-THE-AGENT';
const SECRET_STATE = 'STATE-OF-THE-EVENT דנה כהן';
const SECRET_MESSAGE = 'MESSAGE-OF-THE-HOST תוסיפו את יוסי';

const input = (over: Partial<AskAgentInput> = {}): AskAgentInput => ({
  profile: 'event',
  system: SECRET_SYSTEM,
  state: SECRET_STATE,
  messages: [
    { role: 'user', content: 'הודעה ראשונה' },
    { role: 'assistant', content: 'תשובה' },
    { role: 'user', content: SECRET_MESSAGE },
  ],
  schema: AGENT_EVENT_SCHEMA,
  budgetMs: AGENT.budgetMs,
  ...over,
});

interface SentBody {
  model: string;
  max_tokens: number;
  system: { type: string; text: string; cache_control?: { type: string } }[];
  messages: {
    role: string;
    content: string | { type: string; text: string; cache_control?: { type: string } }[];
  }[];
  output_config?: { effort?: string; format?: { type: string; schema: unknown } };
  [key: string]: unknown;
}

const respond = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const message = (text: string, more: Record<string, unknown> = {}) => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  content: [{ type: 'text', text }],
  stop_reason: 'end_turn',
  usage: {
    input_tokens: 1200,
    output_tokens: 80,
    cache_read_input_tokens: 900,
    cache_creation_input_tokens: 300,
  },
  ...more,
});
const apiError = (status: number, text: string, type = 'invalid_request_error') =>
  respond(status, { type: 'error', error: { type, message: text } });

type Step = Response | Error | (() => Response | Promise<Response>);

/** A fetch that answers from a script, one step per call (the last step repeats), and keeps what it was sent. */
function fakeFetch(...steps: Step[]) {
  const calls: { url: string; init: RequestInit; body: SentBody }[] = [];
  const impl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init!, body: JSON.parse(String(init!.body)) as SentBody });
    const step = steps[Math.min(calls.length - 1, steps.length - 1)]!;
    if (step instanceof Error) throw step;
    // a Response can be read once: each call gets its own
    return step instanceof Response ? step.clone() : step();
  });
  return { fetch: impl as unknown as typeof fetch, calls, impl };
}

const named = (name: string) => Object.assign(new Error(name), { name });

/** Runs a call to its end with the waits between attempts skipped. */
async function run<T>(promise: Promise<T>): Promise<T> {
  // (a rejection is held until the timers have run, so it is never "unhandled" meanwhile)
  const settled = promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  await vi.runAllTimersAsync();
  const result = await settled;
  if (!result.ok) throw result.error;
  return result.value;
}

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  resetAgentAiState();
  vi.useFakeTimers({ now: new Date('2026-12-12T10:00:00Z') });
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetAgentAiState();
});

describe('askAgent: the request', () => {
  it('is one POST to the Messages API, with the key and the version in its headers', async () => {
    const f = fakeFetch(respond(200, message('{"reply":"שלום"}')));
    await run(askAgent(input(), CONFIG, f.fetch));
    expect(f.calls).toHaveLength(1);
    const { url, init } = f.calls[0]!;
    expect(url).toBe('https://api.model.example/v1/messages');
    expect(init.method).toBe('POST');
    const headers = new Headers(init.headers);
    expect(headers.get('x-api-key')).toBe('sk-test-key');
    expect(headers.get('anthropic-version')).toBe('2023-06-01');
    expect(headers.get('content-type')).toBe('application/json');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    // the key travels in its header only
    expect(String(init.body)).not.toContain('sk-test-key');
    expect(url).not.toContain('sk-test-key');
  });

  it('carries the model, the token cap, and the rules as a cached system block', async () => {
    const f = fakeFetch(respond(200, message('{"reply":"שלום"}')));
    await run(askAgent(input(), CONFIG, f.fetch));
    const body = f.calls[0]!.body;
    expect(body.model).toBe('claude-test-model');
    expect(body.max_tokens).toBe(AGENT.maxTokens);
    expect(Array.isArray(body.system)).toBe(true);
    expect(body.system).toEqual([
      { type: 'text', text: SECRET_SYSTEM, cache_control: { type: 'ephemeral' } },
    ]);
  });

  it('opens the conversation with the state, cached apart, and then the messages as they are', async () => {
    const f = fakeFetch(respond(200, message('{"reply":"שלום"}')));
    await run(askAgent(input(), CONFIG, f.fetch));
    const { messages } = f.calls[0]!.body;
    expect(messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: SECRET_STATE, cache_control: { type: 'ephemeral' } },
          { type: 'text', text: 'הודעה ראשונה' },
        ],
      },
      { role: 'assistant', content: 'תשובה' },
      { role: 'user', content: SECRET_MESSAGE },
    ]);
  });

  it('asks for one structured JSON answer at low effort', async () => {
    const f = fakeFetch(respond(200, message('{"reply":"שלום"}')));
    await run(askAgent(input({ profile: 'start', schema: AGENT_START_SCHEMA }), CONFIG, f.fetch));
    expect(f.calls[0]!.body.output_config).toEqual({
      effort: 'low',
      format: { type: 'json_schema', schema: JSON.parse(JSON.stringify(AGENT_START_SCHEMA)) },
    });
  });

  it('sends nothing the API refuses on current models: no sampling, no thinking budget, no prefill, no old format key', async () => {
    const f = fakeFetch(respond(200, message('{"reply":"שלום"}')));
    await run(askAgent(input(), CONFIG, f.fetch));
    const body = f.calls[0]!.body;
    expect(Object.keys(body).sort()).toEqual(['max_tokens', 'messages', 'model', 'output_config', 'system']);
    // the last message is the host's: an answer is never started for the model
    expect(body.messages.at(-1)!.role).toBe('user');
    expect(body.messages[0]!.role).toBe('user');
    // at most four cache breakpoints are allowed in a request
    expect(String(f.calls[0]!.init.body).split('"cache_control"').length - 1).toBe(2);
  });

  it('a conversation of one message is the state and that message', async () => {
    const f = fakeFetch(respond(200, message('{"reply":"שלום"}')));
    await run(askAgent(input({ messages: [{ role: 'user', content: 'שלום' }] }), CONFIG, f.fetch));
    expect(f.calls[0]!.body.messages).toHaveLength(1);
    expect((f.calls[0]!.body.messages[0]!.content as { text: string }[]).map((b) => b.text)).toEqual([
      SECRET_STATE,
      'שלום',
    ]);
  });

  it.each([
    ['no message at all', []],
    [
      'a conversation that opens with the assistant',
      [
        { role: 'assistant' as const, content: 'שלום' },
        { role: 'user' as const, content: 'היי' },
      ],
    ],
  ])('%s is not sent', async (_what, messages) => {
    const f = fakeFetch(respond(200, message('{"reply":"שלום"}')));
    expect(await run(askAgent(input({ messages }), CONFIG, f.fetch))).toEqual({
      status: 'error',
      error: 'failed',
    });
    expect(f.impl).not.toHaveBeenCalled();
  });
});

describe('askAgent: reading the answer', () => {
  it('the JSON of the text block, and what it cost', async () => {
    const f = fakeFetch(respond(200, message('{"reply":"שלום","publish":true}')));
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toEqual({
      status: 'ok',
      json: { reply: 'שלום', publish: true },
      usage: { input: 1200, output: 80, cacheRead: 900, cacheWrite: 300 },
    });
    expect(f.calls).toHaveLength(1);
    expect(errors).not.toHaveBeenCalled();
  });

  it('usage that is not there is null, and counts that are missing are zero', async () => {
    const none = fakeFetch(respond(200, message('{"a":1}', { usage: undefined })));
    expect(await run(askAgent(input(), CONFIG, none.fetch))).toEqual({
      status: 'ok',
      json: { a: 1 },
      usage: null,
    });
    const some = fakeFetch(respond(200, message('{"a":1}', { usage: { input_tokens: 7 } })));
    expect(await run(askAgent(input(), CONFIG, some.fetch))).toMatchObject({
      usage: { input: 7, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
  });

  it('only text blocks are the answer (thinking comes first and is not it), joined in order', async () => {
    const body = message('', {
      content: [
        { type: 'thinking', thinking: '{"reply":"not this"}', signature: 'x' },
        { type: 'text', text: '{"reply":' },
        { type: 'tool_use', id: 't', name: 'n', input: { reply: 'nor this' } },
        { type: 'text', text: '"שלום"}' },
      ],
    });
    const f = fakeFetch(respond(200, body));
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toMatchObject({
      status: 'ok',
      json: { reply: 'שלום' },
    });
  });

  it.each([
    ['spaces around it', '  \n{"reply":"שלום"}\n '],
    ['a code fence around it', '```json\n{"reply":"שלום"}\n```'],
    ['words around it', 'Here is the answer: {"reply":"שלום"} Hope it helps'],
  ])('JSON with %s is still read (a model asked without the structured format)', async (_what, text) => {
    const f = fakeFetch(respond(200, message(text)));
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toMatchObject({
      status: 'ok',
      json: { reply: 'שלום' },
    });
    expect(f.calls).toHaveLength(1);
  });

  it.each([
    ['words', 'I cannot answer in JSON, sorry.'],
    ['nothing', ''],
    ['a list of numbers', '[1, 2, 3]'],
    ['a list of objects', '[{"reply":"שלום"},{"reply":"היי"}]'],
    ['a bare text', '"שלום"'],
    ['a number', '42'],
    ['null', 'null'],
    ['half an object', '{"reply":"של'],
  ])('%s is not an answer: asked once more, then "not_json"', async (_what, text) => {
    const f = fakeFetch(respond(200, message(text)));
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toEqual({ status: 'error', error: 'not_json' });
    expect(f.calls).toHaveLength(2);
  });

  it('an answer that is not JSON the first time and is the second time is read', async () => {
    const f = fakeFetch(respond(200, message('hmm')), respond(200, message('{"reply":"שלום"}')));
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toMatchObject({
      status: 'ok',
      json: { reply: 'שלום' },
    });
    expect(f.calls).toHaveLength(2);
  });

  it('an answer cut at the token cap is "cut_short", and is not asked for again (it would run out again)', async () => {
    const f = fakeFetch(
      respond(200, message('{"reply":"של', { stop_reason: 'max_tokens' })),
      respond(200, message('{"reply":"שלום"}')),
    );
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toEqual({ status: 'error', error: 'cut_short' });
    expect(f.calls).toHaveLength(1);
  });

  it('…also when it is the second try that is cut', async () => {
    const f = fakeFetch(
      respond(200, message('hmm')),
      respond(200, message('{"reply":"של', { stop_reason: 'max_tokens' })),
      respond(200, message('{"reply":"שלום"}')),
    );
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toEqual({ status: 'error', error: 'cut_short' });
    expect(f.calls).toHaveLength(2);
  });

  it('…but one that reached the cap whole is an answer', async () => {
    const f = fakeFetch(respond(200, message('{"reply":"שלום"}', { stop_reason: 'max_tokens' })));
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toMatchObject({
      status: 'ok',
      json: { reply: 'שלום' },
    });
  });

  it('a refusal is "refused", at once and whatever text came with it', async () => {
    for (const content of [
      [],
      [{ type: 'text', text: '{"reply":"שלום"}' }],
      [{ type: 'text', text: 'I can’t help with that.' }],
    ]) {
      const f = fakeFetch(respond(200, message('', { stop_reason: 'refusal', content })));
      expect(await run(askAgent(input(), CONFIG, f.fetch))).toEqual({ status: 'refused' });
      expect(f.calls).toHaveLength(1);
    }
  });

  it('a body that is not JSON at all is not an answer', async () => {
    const f = fakeFetch(respond(200, '<html>gateway</html>'));
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toEqual({ status: 'error', error: 'not_json' });
  });

  it('a body of an unexpected shape is not an answer', async () => {
    for (const body of [
      null,
      [],
      'x',
      7,
      {},
      { content: null },
      { content: [] },
      { content: [{ type: 'text' }, { type: 'text', text: 9 }, {}] },
    ]) {
      const f = fakeFetch(respond(200, JSON.stringify(body)));
      expect(await run(askAgent(input(), CONFIG, f.fetch)), JSON.stringify(body)).toEqual({
        status: 'error',
        error: 'not_json',
      });
    }
  });

  // a 200 from a gateway in front of the API may carry anything as `content`: what is not a list of
  // text blocks is read as no text (never thrown on), and what is one among other things is still read
  it.each([
    ['a text', { content: '{"reply":"שלום"}' }],
    ['an object', { content: { type: 'text', text: '{"reply":"שלום"}' } }],
    ['a number', { content: 7 }],
    ['a list of nulls and texts', { content: [null, '{"reply":"שלום"}', 7, [], undefined] }],
  ])('a 200 whose content is %s is "not_json", not an exception', async (_what, body) => {
    const f = fakeFetch(respond(200, JSON.stringify(body)));
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toEqual({ status: 'error', error: 'not_json' });
  });

  it('a 200 whose content is a list with a null in it: the text blocks beside it are read', async () => {
    const body = { content: [null, { type: 'text', text: '{"reply":"שלום"}' }, 'x', { type: 'image' }] };
    const f = fakeFetch(respond(200, JSON.stringify(body)));
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toEqual({
      status: 'ok',
      json: { reply: 'שלום' },
      usage: null,
    });
    expect(f.calls).toHaveLength(1);
  });
});

describe('askAgent: failures and second tries', () => {
  it.each([500, 502, 503, 529, 429])(
    'HTTP %i: tried once more after a short wait, then "failed"',
    async (status) => {
      const f = fakeFetch(apiError(status, 'Overloaded', 'overloaded_error'));
      expect(await run(askAgent(input(), CONFIG, f.fetch))).toEqual({ status: 'error', error: 'failed' });
      expect(f.calls).toHaveLength(2);
    },
  );

  it('a failure and then an answer is an answer', async () => {
    const f = fakeFetch(
      apiError(529, 'Overloaded', 'overloaded_error'),
      respond(200, message('{"reply":"שלום"}')),
    );
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toMatchObject({
      status: 'ok',
      json: { reply: 'שלום' },
    });
    expect(f.calls).toHaveLength(2);
    // the second try is the same request
    expect(f.calls[1]!.body).toEqual(f.calls[0]!.body);
  });

  it('waits before the second try, so a busy API is not hit twice in a row', async () => {
    const f = fakeFetch(apiError(503, 'Unavailable'), respond(200, message('{"a":1}')));
    const pending = askAgent(input(), CONFIG, f.fetch);
    await vi.advanceTimersByTimeAsync(300);
    expect(f.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.calls).toHaveLength(2);
    expect(await pending).toMatchObject({ status: 'ok' });
  });

  it.each([
    [401, 'invalid x-api-key', 'authentication_error'],
    [403, 'forbidden', 'permission_error'],
    [404, 'model: not found', 'not_found_error'],
    [413, 'request too large', 'request_too_large'],
    [400, 'prompt is too long: 250000 tokens', 'invalid_request_error'],
    [400, 'messages: roles must alternate', 'invalid_request_error'],
  ])('HTTP %i "%s" will not change by asking again: "failed" after one call', async (status, text, type) => {
    const f = fakeFetch(apiError(status, text, type));
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toEqual({ status: 'error', error: 'failed' });
    expect(f.calls).toHaveLength(1);
  });

  it('an error body that is not JSON is still "failed"', async () => {
    const f = fakeFetch(respond(502, '<html>bad gateway</html>'));
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toEqual({ status: 'error', error: 'failed' });
    expect(f.calls).toHaveLength(2);
  });

  it.each(['TimeoutError', 'AbortError'])(
    'a request cut by its clock (%s) is "timeout", and is not tried again',
    async (name) => {
      const f = fakeFetch(named(name), respond(200, message('{"a":1}')));
      expect(await run(askAgent(input(), CONFIG, f.fetch))).toEqual({ status: 'error', error: 'timeout' });
      expect(f.calls).toHaveLength(1);
    },
  );

  it('a connection that failed is tried once more, then "failed"', async () => {
    const twice = fakeFetch(new TypeError('fetch failed'));
    expect(await run(askAgent(input(), CONFIG, twice.fetch))).toEqual({ status: 'error', error: 'failed' });
    expect(twice.calls).toHaveLength(2);
    const once = fakeFetch(new TypeError('fetch failed'), respond(200, message('{"a":1}')));
    expect(await run(askAgent(input(), CONFIG, once.fetch))).toMatchObject({ status: 'ok', json: { a: 1 } });
  });

  it('something thrown that is no Error is "failed" too', async () => {
    const f = fakeFetch((() => {
      throw 'boom';
    }) as unknown as Step);
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toEqual({ status: 'error', error: 'failed' });
  });

  it('logs what went wrong in the provider’s words — never the rules, the state or the conversation', async () => {
    const f = fakeFetch(apiError(500, 'Internal server error', 'api_error'));
    await run(askAgent(input(), CONFIG, f.fetch));
    expect(errors).toHaveBeenCalled();
    const logged = errors.mock.calls.flat().join('\n');
    expect(logged).toContain('[agent] model 500 api_error (event): Internal server error');
    for (const secret of [SECRET_SYSTEM, SECRET_STATE, SECRET_MESSAGE, 'דנה', 'יוסי', 'sk-test-key'])
      expect(logged).not.toContain(secret);
  });

  it('a long error message is cut in the log', async () => {
    const f = fakeFetch(apiError(401, 'x'.repeat(5000)));
    await run(askAgent(input(), CONFIG, f.fetch));
    expect(errors.mock.calls.flat().join('\n').length).toBeLessThan(400);
  });
});

describe('askAgent: the request’s time', () => {
  it('no attempt starts with less than the minimum left: "timeout", and the model is not called', async () => {
    for (const budgetMs of [AGENT.minAttemptMs - 1, 1000, 0, -5000]) {
      const f = fakeFetch(respond(200, message('{"a":1}')));
      expect(await run(askAgent(input({ budgetMs }), CONFIG, f.fetch))).toEqual({
        status: 'error',
        error: 'timeout',
      });
      expect(f.impl).not.toHaveBeenCalled();
    }
  });

  it('exactly the minimum is enough for one attempt', async () => {
    const f = fakeFetch(respond(200, message('{"a":1}')));
    expect(await run(askAgent(input({ budgetMs: AGENT.minAttemptMs }), CONFIG, f.fetch))).toMatchObject({
      status: 'ok',
    });
    expect(f.calls).toHaveLength(1);
  });

  it('a second attempt starts only with the minimum still left: else the first failure stands', async () => {
    // after the first failure and the wait, less than the minimum is left
    const f = fakeFetch(apiError(500, 'Internal server error'), respond(200, message('{"a":1}')));
    expect(await run(askAgent(input({ budgetMs: AGENT.minAttemptMs + 500 }), CONFIG, f.fetch))).toEqual({
      status: 'error',
      error: 'failed',
    });
    expect(f.calls).toHaveLength(1);
  });

  it('…and what the first attempt found is what is reported (not "timeout")', async () => {
    const slow = (res: Response) => async () => {
      await new Promise((r) => setTimeout(r, AGENT.minAttemptMs));
      return res;
    };
    const notJson = fakeFetch(slow(respond(200, message('hmm'))));
    expect(
      await run(askAgent(input({ budgetMs: AGENT.minAttemptMs + 3000 }), CONFIG, notJson.fetch)),
    ).toEqual({
      status: 'error',
      error: 'not_json',
    });
    expect(notJson.calls).toHaveLength(1);
    const cut = fakeFetch(slow(respond(200, message('{"a', { stop_reason: 'max_tokens' }))));
    expect(await run(askAgent(input({ budgetMs: AGENT.minAttemptMs + 3000 }), CONFIG, cut.fetch))).toEqual({
      status: 'error',
      error: 'cut_short',
    });
  });

  it('never more than two attempts, however much time there is', async () => {
    const f = fakeFetch(apiError(500, 'Internal server error'));
    await run(askAgent(input({ budgetMs: 10 * 60_000 }), CONFIG, f.fetch));
    expect(f.calls).toHaveLength(2);
  });
});

describe('askAgent: a model that does not take the structured format or the effort setting', () => {
  const EFFORT_400 = () => apiError(400, 'output_config.effort: Extra inputs are not permitted');
  const FORMAT_400 = () =>
    apiError(400, 'output_config.format: structured outputs are not supported for this model');
  const OK = () => respond(200, message('{"reply":"שלום"}'));

  it('refused effort: asked again at once without it, the structured format kept', async () => {
    const f = fakeFetch(EFFORT_400(), OK());
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toMatchObject({
      status: 'ok',
      json: { reply: 'שלום' },
    });
    expect(f.calls).toHaveLength(2);
    expect(f.calls[0]!.body.output_config).toHaveProperty('effort', 'low');
    expect(f.calls[1]!.body.output_config).toEqual({
      format: { type: 'json_schema', schema: JSON.parse(JSON.stringify(AGENT_EVENT_SCHEMA)) },
    });
    expect(f.calls[1]!.body.system).toHaveLength(1);
  });

  it('refused format: asked again without it, with the shape spelled out after the cached rules', async () => {
    const f = fakeFetch(FORMAT_400(), OK());
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toMatchObject({
      status: 'ok',
      json: { reply: 'שלום' },
    });
    expect(f.calls).toHaveLength(2);
    const second = f.calls[1]!.body;
    expect(second.output_config).toEqual({ effort: 'low' });
    expect(second.system).toHaveLength(2);
    // the rules stay first and cached, byte for byte: the cache still serves them
    expect(second.system[0]).toEqual(f.calls[0]!.body.system[0]);
    expect(second.system[1]!.cache_control).toBeUndefined();
    expect(second.system[1]!.text).toContain('one JSON object only');
    expect(second.system[1]!.text).toContain(JSON.stringify(AGENT_EVENT_SCHEMA));
    expect(second.messages).toEqual(f.calls[0]!.body.messages);
  });

  it.each([
    'output_config.format.schema: Schema is too complex to compile',
    'json_schema: unsupported keyword',
    'Structured outputs are not available for this organization',
    'output_config: Extra inputs are not permitted',
  ])('reads "%s" as a refused format', async (text) => {
    const f = fakeFetch(apiError(400, text), OK());
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toMatchObject({ status: 'ok' });
    expect(f.calls[1]!.body.output_config?.format).toBeUndefined();
  });

  it('both refused, one after the other: a third request with neither, and no output_config at all', async () => {
    const f = fakeFetch(EFFORT_400(), FORMAT_400(), OK());
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toMatchObject({
      status: 'ok',
      json: { reply: 'שלום' },
    });
    expect(f.calls).toHaveLength(3);
    expect(f.calls[2]!.body).not.toHaveProperty('output_config');
    expect(f.calls[2]!.body.system).toHaveLength(2);
  });

  it('the fallbacks do not use up the two attempts: a failure after them is still tried again', async () => {
    const f = fakeFetch(EFFORT_400(), FORMAT_400(), apiError(529, 'Overloaded'), OK());
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toMatchObject({ status: 'ok' });
    expect(f.calls).toHaveLength(4);
  });

  it('a model that refuses whatever it is sent is not asked without end', async () => {
    for (const text of [
      'output_config.effort: not permitted',
      'output_config.format: schema not supported',
      'effort and schema and format',
    ]) {
      resetAgentAiState();
      const f = fakeFetch(apiError(400, text));
      expect(await run(askAgent(input(), CONFIG, f.fetch))).toEqual({ status: 'error', error: 'failed' });
      expect(f.calls.length).toBeLessThanOrEqual(3);
    }
  });

  it('remembers: the next call starts without what was refused', async () => {
    await run(askAgent(input(), CONFIG, fakeFetch(EFFORT_400(), FORMAT_400(), OK()).fetch));
    const next = fakeFetch(OK());
    await run(askAgent(input(), CONFIG, next.fetch));
    expect(next.calls).toHaveLength(1);
    expect(next.calls[0]!.body).not.toHaveProperty('output_config');
    expect(next.calls[0]!.body.system).toHaveLength(2);
  });

  it('the format is remembered per profile; the effort for the model', async () => {
    await run(
      askAgent(
        input({ profile: 'start', schema: AGENT_START_SCHEMA }),
        CONFIG,
        fakeFetch(FORMAT_400(), OK()).fetch,
      ),
    );
    const event = fakeFetch(OK());
    await run(askAgent(input({ profile: 'event' }), CONFIG, event.fetch));
    expect(event.calls[0]!.body.output_config).toEqual({
      effort: 'low',
      format: { type: 'json_schema', schema: JSON.parse(JSON.stringify(AGENT_EVENT_SCHEMA)) },
    });
    const start = fakeFetch(OK());
    await run(askAgent(input({ profile: 'start', schema: AGENT_START_SCHEMA }), CONFIG, start.fetch));
    expect(start.calls[0]!.body.output_config).toEqual({ effort: 'low' });
    expect(start.calls[0]!.body.system[1]!.text).toContain(JSON.stringify(AGENT_START_SCHEMA));

    resetAgentAiState();
    await run(
      askAgent(
        input({ profile: 'start', schema: AGENT_START_SCHEMA }),
        CONFIG,
        fakeFetch(EFFORT_400(), OK()).fetch,
      ),
    );
    const other = fakeFetch(OK());
    await run(askAgent(input({ profile: 'event' }), CONFIG, other.fetch));
    expect(other.calls[0]!.body.output_config).not.toHaveProperty('effort');
    expect(other.calls[0]!.body.output_config).toHaveProperty('format');
  });

  it('resetAgentAiState forgets both', async () => {
    await run(askAgent(input(), CONFIG, fakeFetch(EFFORT_400(), FORMAT_400(), OK()).fetch));
    resetAgentAiState();
    const fresh = fakeFetch(OK());
    await run(askAgent(input(), CONFIG, fresh.fetch));
    expect(fresh.calls[0]!.body.output_config).toEqual({
      effort: 'low',
      format: { type: 'json_schema', schema: JSON.parse(JSON.stringify(AGENT_EVENT_SCHEMA)) },
    });
    expect(fresh.calls[0]!.body.system).toHaveLength(1);
  });

  it('only a 400 teaches it anything: an outage that mentions the schema changes nothing', async () => {
    await run(
      askAgent(input(), CONFIG, fakeFetch(apiError(500, 'failed to compile schema; effort'), OK()).fetch),
    );
    const next = fakeFetch(OK());
    await run(askAgent(input(), CONFIG, next.fetch));
    expect(next.calls[0]!.body.output_config).toHaveProperty('effort', 'low');
    expect(next.calls[0]!.body.output_config).toHaveProperty('format');
  });

  // a 400 that speaks of a message of the conversation is about that one request: it is "failed" after
  // one call, and the structured format stays on for every later host
  it.each([
    'messages.2.content: text is not in a valid format (invalid unicode)',
    'messages[0].content[1].text: does not match the expected schema',
    'message 3: invalid format',
  ])('a 400 about the conversation itself ("%s") does not switch the structured format off', async (text) => {
    const f = fakeFetch(apiError(400, text), OK());
    expect(await run(askAgent(input(), CONFIG, f.fetch))).toEqual({ status: 'error', error: 'failed' });
    expect(f.calls).toHaveLength(1);
    const next = fakeFetch(OK());
    await run(askAgent(input(), CONFIG, next.fetch));
    expect(next.calls).toHaveLength(1);
    expect(next.calls[0]!.body.output_config).toHaveProperty('format');
    expect(next.calls[0]!.body.system).toHaveLength(1);
  });
});

/** OpenAI's Chat Completions API: the same call over the other provider's key. */
describe('askAgent on OpenAI', () => {
  const OA = {
    provider: 'openai' as const,
    apiKey: 'sk-oa-test',
    model: 'gpt-5-mini',
    apiBase: 'https://oa.test',
  };
  const completion = (content: string | null, more: Record<string, unknown> = {}, finish = 'stop') => ({
    id: 'chatcmpl_1',
    object: 'chat.completion',
    choices: [
      { index: 0, message: { role: 'assistant', content, refusal: null, ...more }, finish_reason: finish },
    ],
    usage: { prompt_tokens: 1500, completion_tokens: 90, prompt_tokens_details: { cached_tokens: 1024 } },
  });
  const ANSWER = { reply: 'שלום' };
  const OAOK = () => respond(200, completion(JSON.stringify(ANSWER)));
  const oaError = (status: number, text: string, type = 'invalid_request_error') =>
    respond(status, { error: { message: text, type, param: null, code: null } });
  type OaBody = Record<string, unknown> & {
    messages: { role: string; content: string }[];
    response_format: { type: string; json_schema?: { name: string; strict: boolean; schema: unknown } };
  };
  const bodyOf = (f: ReturnType<typeof fakeFetch>, i = 0) => f.calls[i]!.body as unknown as OaBody;

  it('is one POST to Chat Completions with the key as a bearer token', async () => {
    const f = fakeFetch(OAOK());
    const out = await run(askAgent(input(), OA, f.fetch));
    expect(out).toEqual({
      status: 'ok',
      json: ANSWER,
      usage: { input: 1500, output: 90, cacheRead: 1024, cacheWrite: 0 },
    });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.url).toBe('https://oa.test/v1/chat/completions');
    expect(f.calls[0]!.init.method).toBe('POST');
    expect(new Headers(f.calls[0]!.init.headers).get('authorization')).toBe('Bearer sk-oa-test');
    expect(new Headers(f.calls[0]!.init.headers).get('x-api-key')).toBeNull();
  });

  it('the rules, then the state with the first message, then the conversation; strict JSON schema; low effort', async () => {
    const f = fakeFetch(OAOK());
    await run(askAgent(input(), OA, f.fetch));
    const body = bodyOf(f);
    expect(body.model).toBe('gpt-5-mini');
    expect(body.max_completion_tokens).toBe(AGENT.maxTokens * 2);
    expect(body).not.toHaveProperty('max_tokens');
    expect(body.messages).toEqual([
      { role: 'system', content: SECRET_SYSTEM },
      { role: 'user', content: `${SECRET_STATE}\n\nהודעה ראשונה` },
      { role: 'assistant', content: 'תשובה' },
      { role: 'user', content: SECRET_MESSAGE },
    ]);
    expect(body.response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'agent_event', strict: true, schema: AGENT_EVENT_SCHEMA },
    });
    expect(body.reasoning_effort).toBe('low');
    for (const key of ['system', 'output_config', 'temperature', 'stream'])
      expect(body).not.toHaveProperty(key);
  });

  it('a gpt-4 model: max_tokens and no reasoning effort', async () => {
    const f = fakeFetch(OAOK());
    await run(
      askAgent(input({ profile: 'start', schema: AGENT_START_SCHEMA }), { ...OA, model: 'gpt-4o' }, f.fetch),
    );
    const body = bodyOf(f);
    expect(body.max_tokens).toBe(AGENT.maxTokens * 2);
    expect(body).not.toHaveProperty('reasoning_effort');
    expect(body.response_format.json_schema?.name).toBe('agent_start');
  });

  it('a refusal is "refused"', async () => {
    const f = fakeFetch(respond(200, completion(null, { refusal: 'I can’t help with that.' })));
    expect(await run(askAgent(input(), OA, f.fetch))).toEqual({ status: 'refused' });
  });

  it('an answer cut at the cap is "cut_short", once', async () => {
    const f = fakeFetch(respond(200, completion('{"reply": "של', {}, 'length')));
    expect(await run(askAgent(input(), OA, f.fetch))).toEqual({ status: 'error', error: 'cut_short' });
    expect(f.calls).toHaveLength(1);
  });

  it('text that is not JSON is asked again; then "not_json"', async () => {
    const f = fakeFetch(respond(200, completion('שלום')));
    expect(await run(askAgent(input(), OA, f.fetch))).toEqual({ status: 'error', error: 'not_json' });
    expect(f.calls).toHaveLength(2);
  });

  it.each([429, 500, 503])('a %i is tried once more', async (status) => {
    const f = fakeFetch(oaError(status, 'busy', 'server_error'), OAOK());
    expect((await run(askAgent(input(), OA, f.fetch))).status).toBe('ok');
    expect(f.calls).toHaveLength(2);
  });

  it('a 401 is "failed" at once, logged in the provider’s words and never the conversation', async () => {
    const f = fakeFetch(oaError(401, 'Incorrect API key provided'));
    expect(await run(askAgent(input(), OA, f.fetch))).toEqual({ status: 'error', error: 'failed' });
    expect(f.calls).toHaveLength(1);
    const logged = errors.mock.calls.flat().join(' ');
    expect(logged).toContain('Incorrect API key provided');
    for (const secret of [SECRET_SYSTEM, SECRET_STATE, SECRET_MESSAGE, 'sk-oa-test'])
      expect(logged).not.toContain(secret);
  });

  it('the wrong token parameter: asked again with the other one, and remembered', async () => {
    const f = fakeFetch(
      oaError(
        400,
        "Unsupported parameter: 'max_completion_tokens' is not supported with this model. Use 'max_tokens' instead.",
      ),
      OAOK(),
    );
    expect((await run(askAgent(input(), { ...OA, model: 'custom-model' }, f.fetch))).status).toBe('ok');
    expect(bodyOf(f, 1).max_tokens).toBe(AGENT.maxTokens * 2);
    expect(bodyOf(f, 1)).not.toHaveProperty('max_completion_tokens');
    const next = fakeFetch(OAOK());
    await run(askAgent(input(), { ...OA, model: 'custom-model' }, next.fetch));
    expect(next.calls).toHaveLength(1);
    expect(bodyOf(next)).toHaveProperty('max_tokens');
  });

  it('refused reasoning effort: asked again without it, remembered', async () => {
    const f = fakeFetch(
      oaError(400, "Unsupported parameter: 'reasoning_effort' is not supported with this model."),
      OAOK(),
    );
    expect((await run(askAgent(input(), OA, f.fetch))).status).toBe('ok');
    expect(bodyOf(f, 1)).not.toHaveProperty('reasoning_effort');
    expect(bodyOf(f, 1).response_format.type).toBe('json_schema');
    const next = fakeFetch(OAOK());
    await run(askAgent(input(), OA, next.fetch));
    expect(bodyOf(next)).not.toHaveProperty('reasoning_effort');
  });

  it('refused schema: JSON mode with the shape spelled out, remembered per profile', async () => {
    const f = fakeFetch(
      oaError(400, "Invalid schema for response_format 'agent_event': not supported."),
      OAOK(),
    );
    expect((await run(askAgent(input(), OA, f.fetch))).status).toBe('ok');
    const body = bodyOf(f, 1);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[1]!.role).toBe('system');
    expect(body.messages[1]!.content).toContain('JSON Schema');
    expect(body.messages[1]!.content).toContain(JSON.stringify(AGENT_EVENT_SCHEMA));
    const start = fakeFetch(OAOK());
    await run(askAgent(input({ profile: 'start', schema: AGENT_START_SCHEMA }), OA, start.fetch));
    expect(bodyOf(start).response_format.type).toBe('json_schema');
  });

  it('a model that refuses whatever it is sent is not asked without end', async () => {
    const f = fakeFetch(
      oaError(
        400,
        "Invalid schema for response_format: reasoning_effort and max_completion_tokens use 'max_tokens'",
      ),
    );
    expect(await run(askAgent(input(), OA, f.fetch))).toEqual({ status: 'error', error: 'failed' });
    expect(f.calls.length).toBeLessThanOrEqual(4);
  });

  it('what OpenAI refused is not what Anthropic refused: each keeps its own', async () => {
    const f = fakeFetch(oaError(400, "Unsupported parameter: 'reasoning_effort'"), OAOK());
    await run(askAgent(input(), OA, f.fetch));
    const anthropic = fakeFetch(respond(200, message('{"reply":"שלום"}')));
    await run(askAgent(input(), CONFIG, anthropic.fetch));
    expect(anthropic.calls[0]!.url).toBe('https://api.model.example/v1/messages');
    expect(anthropic.calls[0]!.body.output_config).toHaveProperty('effort', 'low');
  });

  it('no time for an attempt: "timeout", and nothing is sent', async () => {
    const f = fakeFetch(OAOK());
    expect(await run(askAgent(input({ budgetMs: AGENT.minAttemptMs - 1 }), OA, f.fetch))).toEqual({
      status: 'error',
      error: 'timeout',
    });
    expect(f.calls).toHaveLength(0);
  });
});
