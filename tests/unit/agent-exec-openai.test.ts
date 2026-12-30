import { beforeEach, describe, expect, it } from 'vitest';
import type { ModelMessage, ModelTool } from '@/features/agent-exec/server/model';
import {
  fromOpenAi,
  OPENAI_DESCRIPTION_MAX,
  openAiModel,
  openAiTools,
  resetOpenAiLearned,
  toolNotes,
  toOpenAiMessages,
} from '@/features/agent-exec/server/openai-model';

const tool = (name: string, description = 'd'): ModelTool => ({
  name,
  description,
  input_schema: { type: 'object', properties: { invitationId: { type: 'string' } } },
});

const config = {
  apiKey: 'k',
  model: 'gpt-5-mini',
  apiBase: 'https://api.example',
  effort: 'low' as const,
};

/** A fetch that answers with the given bodies in order and keeps every request body. */
function fakeFetch(...answers: Array<{ status?: number; body: unknown }>) {
  const sent: Array<Record<string, unknown>> = [];
  const fn = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    const a = answers.shift();
    if (!a) throw new Error('fetch called too often');
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fn, sent };
}

beforeEach(() => resetOpenAiLearned());

describe('agent chat on OpenAI', () => {
  it('turns the stored conversation into Chat Completions messages', () => {
    const history: ModelMessage[] = [
      { role: 'user', content: [{ type: 'text', text: '[today: x]\nצבע את הלו״ז בוורוד' }] },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: '', signature: 's' } as never,
          { type: 'text', text: 'רגע' },
          { type: 'tool_use', id: 'call_1', name: 'get_colors', input: { invitationId: 'i' } },
        ],
      },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: '{"palette":{}}' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'צבעתי.' }] },
    ];
    expect(toOpenAiMessages('sys', history)).toEqual([
      { role: 'system', content: 'sys' },
      { role: 'user', content: '[today: x]\nצבע את הלו״ז בוורוד' },
      {
        role: 'assistant',
        content: 'רגע',
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'get_colors', arguments: '{"invitationId":"i"}' },
          },
        ],
      },
      { role: 'tool', tool_call_id: 'call_1', content: '{"palette":{}}' },
      { role: 'assistant', content: 'צבעתי.' },
    ]);
  });

  it('drops a result whose call fell out of the window, and a call with no result', () => {
    const history: ModelMessage[] = [
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'gone', content: '{}' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'open', name: 'x', input: {} }] },
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
    ];
    expect(toOpenAiMessages('s', history)).toEqual([
      { role: 'system', content: 's' },
      { role: 'user', content: 'hi' },
    ]);
  });

  it('reads an answer back: words, calls, and the reason it stopped', () => {
    const r = fromOpenAi({
      choices: [
        {
          finish_reason: 'tool_calls',
          message: {
            content: 'בודק',
            tool_calls: [
              {
                id: 'c1',
                type: 'function',
                function: { name: 'get_colors', arguments: '{"invitationId":"i"}' },
              },
              { id: 'c2', type: 'function', function: { name: 'x', arguments: 'not json' } },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 5, completion_tokens: 2 },
    });
    expect(r.stop_reason).toBe('tool_use');
    expect(r.content).toEqual([
      { type: 'text', text: 'בודק', citations: null },
      { type: 'tool_use', id: 'c1', name: 'get_colors', input: { invitationId: 'i' } },
      // arguments that are not an object fail the tool's strict input check, never run on a guess
      { type: 'tool_use', id: 'c2', name: 'x', input: { unreadable_arguments: true } },
    ]);
    expect(
      fromOpenAi({ choices: [{ finish_reason: 'stop', message: { content: 'done' } }] }).stop_reason,
    ).toBe('end_turn');
    expect(
      fromOpenAi({ choices: [{ finish_reason: 'length', message: { content: 'x' } }] }).stop_reason,
    ).toBe('max_tokens');
    const refused = fromOpenAi({ choices: [{ message: { refusal: 'no' } }] });
    expect(refused.stop_reason).toBe('refusal');
  });

  it('a tool result goes right after its call, even when the app wrote a note between them', () => {
    const history: ModelMessage[] = [
      { role: 'user', content: [{ type: 'text', text: '[today: x]\nשלח' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'call_a', name: 'send', input: {} }] },
      { role: 'user', content: [{ type: 'text', text: '[note from the app] The host confirmed.' }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_a', content: '{"ok":true}' }] },
    ];
    expect(toOpenAiMessages('s', history).map((m) => m.role)).toEqual([
      'system',
      'user',
      'assistant',
      'tool',
      'user',
    ]);
  });

  it('call ids are unique: a missing or repeated one gets its own', () => {
    const r = fromOpenAi({
      choices: [
        {
          finish_reason: 'tool_calls',
          message: {
            tool_calls: [
              { id: 'dup', type: 'function', function: { name: 'a', arguments: '{}' } },
              { id: 'dup', type: 'function', function: { name: 'b', arguments: '{}' } },
              { type: 'function', function: { name: 'c', arguments: '{}' } },
            ],
          },
        },
      ],
    });
    const ids = (r.content as unknown as { id: string }[]).map((b) => b.id);
    expect(ids[0]).toBe('dup');
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  });

  it('an empty answer is an error, and one cut off at the cap stops even with calls in it', () => {
    expect(() => fromOpenAi({ choices: [{ finish_reason: 'stop', message: { content: '  ' } }] })).toThrow(
      /empty answer/,
    );
    expect(() => fromOpenAi({})).toThrow(/empty answer/);
    expect(() => fromOpenAi({ choices: [{ finish_reason: 'length', message: { content: '' } }] })).toThrow();
    const cut = fromOpenAi({
      choices: [
        {
          finish_reason: 'length',
          message: {
            tool_calls: [{ id: 'c', type: 'function', function: { name: 'a', arguments: '{"x":' } }],
          },
        },
      ],
    });
    expect(cut.stop_reason).toBe('max_tokens');
    expect(fromOpenAi({ choices: [{ finish_reason: 'content_filter', message: {} }] }).stop_reason).toBe(
      'refusal',
    );
  });

  it('a long tool description keeps its start on the tool and goes whole into the system message', () => {
    const long = `${'First sentence. '.repeat(80)}The end.`;
    const [fn] = openAiTools([tool('edit_invitation', `${long} [risk R1]`)]);
    expect(fn!.function.description.length).toBeLessThanOrEqual(OPENAI_DESCRIPTION_MAX);
    // the level stays on the tool itself
    expect(fn!.function.description.endsWith(' [risk R1]')).toBe(true);
    expect(fn!.function.description).toContain('Tool notes');
    expect(toolNotes([tool('edit_invitation', long), tool('short')])).toContain(`- edit_invitation: ${long}`);
    expect(toolNotes([tool('short')])).toBe('');
  });

  it('sends the tools as functions with the reasoning effort, and asks again without a refused setting', async () => {
    const { fn, sent } = fakeFetch(
      { status: 400, body: { error: { message: "Unsupported parameter: 'reasoning_effort'" } } },
      { body: { choices: [{ finish_reason: 'stop', message: { content: 'שלום' } }] } },
    );
    const r = await openAiModel(
      config,
      fn,
    )({
      system: 'sys',
      tools: [tool('get_colors')],
      messages: [{ role: 'user', content: 'hi' }],
      timeoutMs: 30_000,
    });
    expect(r.content).toEqual([{ type: 'text', text: 'שלום', citations: null }]);
    expect(sent[0]).toMatchObject({
      model: 'gpt-5-mini',
      reasoning_effort: 'low',
      max_completion_tokens: 16000,
      tools: [{ type: 'function', function: { name: 'get_colors' } }],
    });
    expect(sent[1]!.reasoning_effort).toBeUndefined();
  });

  it('a GPT-6 model gets its tools with no reasoning (it refuses any other effort beside them)', async () => {
    const answer = { body: { choices: [{ finish_reason: 'stop', message: { content: 'x' } }] } };
    const { fn, sent } = fakeFetch(answer, answer);
    const call = openAiModel({ ...config, model: 'gpt-6-luna' }, fn);
    const messages = [{ role: 'user' as const, content: 'hi' }];
    await call({ system: 's', tools: [tool('get_colors')], messages, timeoutMs: 30_000 });
    await call({ system: 's', tools: [], messages, timeoutMs: 30_000 });
    expect(sent.map((b) => b.reasoning_effort)).toEqual(['none', 'low']);
  });

  it('an auth error is thrown without the API’s words (they quote part of the key)', async () => {
    const { fn } = fakeFetch({
      status: 401,
      body: { error: { type: 'invalid_api_key', message: 'key sk-...abcd' } },
    });
    await expect(
      openAiModel(
        config,
        fn,
      )({ system: 's', tools: [], messages: [{ role: 'user', content: 'hi' }], timeoutMs: 30_000 }),
    ).rejects.toThrow(/^openai 401 invalid_api_key$/);
  });

  it('no tools: the request leaves the list out (the API refuses an empty one)', async () => {
    const { fn, sent } = fakeFetch({
      body: { choices: [{ finish_reason: 'stop', message: { content: 'x' } }] },
    });
    await openAiModel(
      config,
      fn,
    )({ system: 's', tools: [], messages: [{ role: 'user', content: 'hi' }], timeoutMs: 30_000 });
    expect('tools' in sent[0]!).toBe(false);
  });

  it('an error the API keeps giving is thrown, for the turn to report', async () => {
    const { fn } = fakeFetch({
      status: 401,
      body: { error: { type: 'invalid_api_key', message: 'bad key' } },
    });
    await expect(
      openAiModel(
        config,
        fn,
      )({ system: 's', tools: [], messages: [{ role: 'user', content: 'hi' }], timeoutMs: 30_000 }),
    ).rejects.toThrow(/openai 401/);
  });
});
