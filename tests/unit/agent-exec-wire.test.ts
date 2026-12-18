import { afterAll, describe, expect, it, vi } from 'vitest';

/**
 * The model call on the wire: the real Anthropic SDK builds the request (no network: fetch is
 * stubbed), with the real tool list and system prompt, and parses an API-shaped answer. Catches
 * what the fake model in the turn tests cannot: a tool name or schema the API refuses, a beta
 * header or field that is missing, a reply shape the SDK does not hand back as we read it.
 */

vi.mock('server-only', () => ({}));
vi.mock('@/lib/env', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/env')>();
  return {
    ...real,
    serverEnv: () => ({
      ...real.serverEnv(),
      ANTHROPIC_API_KEY: 'sk-ant-test',
      INVITES_AI_API_BASE: undefined,
      INVITES_AGENT_EXEC_MODEL: '',
      INVITES_AGENT_EXEC_EFFORT: 'medium',
    }),
  };
});

const { anthropicModel, DEFAULT_AGENT_MODEL } = await import('@/features/agent-exec/server/model');
const { allTools } = await import('@/features/agent-exec/tools');
const { inputSchemaOf } = await import('@/features/agent-exec/server/registry');
const { modelTools, agentSystemPrompt } = await import('@/features/agent-exec/server/prompt');

const NAME = /^[a-zA-Z0-9_-]{1,64}$/;

/** A reply as the Messages API sends it: a thinking block, text, and a tool call. */
const reply = {
  id: 'msg_01',
  type: 'message',
  role: 'assistant',
  model: DEFAULT_AGENT_MODEL,
  content: [
    { type: 'thinking', thinking: '', signature: 'sig' },
    { type: 'text', text: 'בודק את האירועים שלך.' },
    { type: 'tool_use', id: 'toolu_01', name: 'list_events', input: {} },
  ],
  stop_reason: 'tool_use',
  stop_sequence: null,
  usage: {
    input_tokens: 1200,
    output_tokens: 40,
    cache_creation_input_tokens: 1100,
    cache_read_input_tokens: 0,
  },
};

// The SDK client is made once and keeps the fetch it found then: one stub for the file, whose
// answer each test sets.
const seen: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
let answer: { body: unknown; status: number } = { body: reply, status: 200 };
vi.stubGlobal(
  'fetch',
  vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({
      url: String(url),
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    return new Response(JSON.stringify(answer.body), {
      status: answer.status,
      headers: { 'content-type': 'application/json', 'request-id': 'req_1' },
    });
  }),
);
function stubFetch(body: unknown = reply, status = 200) {
  seen.length = 0;
  answer = { body, status };
  return seen;
}

afterAll(() => vi.unstubAllGlobals());

describe('the model request on the wire', () => {
  const tools = modelTools(allTools, inputSchemaOf);

  it('every tool is one the Messages API takes', () => {
    expect(tools.length).toBe(allTools.filter((t) => !t.hidden).length);
    expect(tools.length).toBeGreaterThan(40);
    const names = tools.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of tools) {
      expect(t.name).toMatch(NAME);
      expect(t.description.length).toBeGreaterThan(10);
      expect(t.input_schema.type).toBe('object');
      expect(t.input_schema).not.toHaveProperty('$schema');
      // a schema must survive JSON: no functions, no undefined left by the converter
      expect(JSON.parse(JSON.stringify(t.input_schema))).toEqual(t.input_schema);
    }
  });

  it('sends the model, beta, fallbacks, effort and caching the agent relies on', async () => {
    const seen = stubFetch();
    await anthropicModel({
      system: agentSystemPrompt('Badook'),
      tools,
      messages: [{ role: 'user', content: 'מה האירועים שלי?' }],
      timeoutMs: 30_000,
    });
    expect(seen).toHaveLength(1);
    const req = seen[0]!;
    expect(new URL(req.url).pathname).toBe('/v1/messages');
    // the SDK carries the key (x-api-key or a bearer header, by SDK version)
    expect([req.headers.get('x-api-key'), req.headers.get('authorization')]).toContainEqual(
      expect.stringContaining('sk-ant-test'),
    );
    expect(req.headers.get('anthropic-version')).toBeTruthy();
    expect(req.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(req.body).toMatchObject({
      model: DEFAULT_AGENT_MODEL,
      fallbacks: 'default',
      output_config: { effort: 'medium' },
      messages: [{ role: 'user', content: 'מה האירועים שלי?' }],
    });
    // betas go in the header, never the body
    expect(req.body).not.toHaveProperty('betas');
    // thinking can't be turned off on this model: the request must not try
    expect(req.body).not.toHaveProperty('thinking');
    expect(req.body).not.toHaveProperty('temperature');
    expect(req.body).not.toHaveProperty('tool_choice');
    const system = req.body.system as { text: string; cache_control?: unknown }[];
    expect(system[0]!.cache_control).toEqual({ type: 'ephemeral' });
    const sent = req.body.tools as { name: string; cache_control?: unknown }[];
    expect(sent).toHaveLength(tools.length);
    expect(sent.filter((t) => t.cache_control)).toHaveLength(1);
    expect(sent.at(-1)!.cache_control).toEqual({ type: 'ephemeral' });
  });

  it('hands the reply back as the turn loop reads it', async () => {
    stubFetch();
    const res = await anthropicModel({
      system: 's',
      tools,
      messages: [{ role: 'user', content: 'x' }],
      timeoutMs: 1,
    });
    expect(res.stop_reason).toBe('tool_use');
    expect(res.content.map((b) => b.type)).toEqual(['thinking', 'text', 'tool_use']);
    const call = res.content[2] as { name: string; id: string };
    expect(call).toMatchObject({ name: 'list_events', id: 'toolu_01' });
    expect(res.usage.input_tokens).toBe(1200);
  });

  it('an API error reaches the turn loop as a thrown error, not as a reply', async () => {
    stubFetch({ type: 'error', error: { type: 'invalid_request_error', message: 'bad tool' } }, 400);
    await expect(
      anthropicModel({ system: 's', tools, messages: [{ role: 'user', content: 'x' }], timeoutMs: 1 }),
    ).rejects.toThrow(/bad tool/);
  });
});
