import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The studio round (docs/chat-agent/ANALYSIS-3.md): the bubble only asks and hands a request on to the
 * studio; the designs come as pictures to tap; motion by named styles that the schema takes; a value the
 * draft doesn't take comes back with what it does; a stronger model on OpenAI with the site's own as
 * the fallback.
 */

vi.mock('server-only', () => ({}));
vi.mock('@/lib/env', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/env')>();
  return {
    ...real,
    serverEnv: () => ({
      NEXT_PUBLIC_SUPABASE_URL: 'https://sb.example',
      NEXT_PUBLIC_TEMPLATE_MEDIA_BASE_URL: '',
    }),
  };
});
const saved: { draft: unknown }[] = [];
vi.mock('@/features/invitations/server/host-api', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/features/invitations/server/host-api')>();
  return {
    ...real,
    saveDraft: vi.fn(async (_u: string, _id: string, body: { draft: unknown }) => {
      saved.push({ draft: body.draft });
      return { status: 200, body: { ok: true, updatedAt: '2027-01-01T00:00:00Z' } };
    }),
  };
});

const { z } = await import('zod');
const { allTools } = await import('@/features/agent-exec/tools');
const { shapeIssues } = await import('@/features/agent-exec/tools/invitation');
const { MOTION_STYLES } = await import('@/features/agent-exec/tools/design');
const { studioHref } = await import('@/features/agent-exec/tools/chat');
const { contextLine } = await import('@/features/agent-exec/server/prompt');
const { defineTool } = await import('@/features/agent-exec/server/registry');
const { memoryStore } = await import('@/features/agent-exec/server/store');
const { runTurn } = await import('@/features/agent-exec/server/turn');
const { openAiModel, resetOpenAiLearned } = await import('@/features/agent-exec/server/openai-model');
const { SectionAnimationSchema } = await import('@/features/invitations/contracts/schemas');
const { TEMPLATES } = await import('@/features/invitations/templates/registry');
const { seedDocument } = await import('@/features/invitations/templates/seed-document');
type Doc = import('@/features/invitations/contracts/types').InvitationDocument;
type Outcome = import('@/features/agent-exec/server/registry').ToolOutcome;
type AgentEvent = import('@/features/agent-exec/types').AgentEvent;
type ModelResponse = import('@/features/agent-exec/server/model').ModelResponse;

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER_EVENT = '33333333-3333-4333-8333-333333333333';
const entry = [...TEMPLATES.values()].find((t) => t.manifest.categories.includes('wedding'))!;
const seed = seedDocument(entry.manifest, entry.defaults, {
  eventType: 'wedding',
  locales: ['he'],
  defaultLocale: 'he',
  hosts: { primary: { he: 'דנה' }, secondary: { he: 'יואב' }, parents: null },
  date: '2027-06-01',
  startTime: '19:30',
  endTime: null,
  timezone: 'Asia/Jerusalem',
});

let current: Doc;
const ctx = () =>
  ({
    userId: 'u',
    email: null,
    actingAs: false,
    deps: {
      db: {
        get: async (id: string) =>
          id === ID
            ? { id: ID, draft: current, updatedAt: 'x', status: 'draft', templateId: entry.manifest.id }
            : null,
      },
    },
    base: '',
    invitationId: ID,
    now: () => 0,
    upload: async () => null,
  }) as unknown as Parameters<(typeof allTools)[number]['run']>[0];
const run = (name: string, input: unknown) => allTools.find((t) => t.name === name)!.run(ctx(), input);
const ok = (o: Outcome) => {
  if (!o.ok) throw new Error(`${o.error}: ${o.message ?? ''}`);
  return o;
};
const last = () => saved.at(-1)!.draft as Doc;

beforeEach(() => {
  current = structuredClone(seed);
  saved.length = 0;
  resetOpenAiLearned();
});

describe('set_motion: named styles the draft takes', () => {
  it('every style is a valid section animation', () => {
    for (const [name, animation] of Object.entries(MOTION_STYLES))
      expect(SectionAnimationSchema.safeParse(animation).success, name).toBe(true);
  });

  it('sets the style on every section, saves a valid draft, and offers undo', async () => {
    const out = ok(await run('set_motion', { invitationId: ID, style: 'gentle' }));
    expect(
      last().sections.every((s) => JSON.stringify(s.animation) === JSON.stringify(MOTION_STYLES.gentle)),
    ).toBe(true);
    expect(shapeIssues(last())).toEqual([]);
    expect(out.undo?.tool).toBe('restore_draft');
    expect(out.changed).toEqual(['draft']);
  });

  it('one section only, and back to the design’s own motion', async () => {
    const [a, b] = seed.sections;
    ok(await run('set_motion', { invitationId: ID, style: 'dramatic', sections: [a!.id] }));
    expect(last().sections.find((s) => s.id === a!.id)!.animation).toEqual(MOTION_STYLES.dramatic);
    expect(last().sections.find((s) => s.id === b!.id)!.animation).toEqual(b!.animation);
    current = last();
    ok(await run('set_motion', { invitationId: ID, style: 'design', sections: [a!.id] }));
    expect(last().sections.find((s) => s.id === a!.id)!.animation ?? null).toBeNull();
  });

  it('an unknown section saves nothing and lists the ones there are', async () => {
    const out = await run('set_motion', { invitationId: ID, style: 'lively', sections: ['nope'] });
    expect(out.ok).toBe(false);
    expect(saved).toEqual([]);
    expect(JSON.stringify(out)).toContain(seed.sections[0]!.id);
  });
});

describe('edit_invitation: a value the draft does not take', () => {
  it('comes back with what the field takes, and nothing is saved', async () => {
    const out = await run('edit_invitation', {
      invitationId: ID,
      ops: [
        {
          op: 'set',
          path: 'sections.0.animation',
          value: { enter: { preset: 'fade' }, scroll: 'slow_zoom', text: 'fade' },
        },
      ],
      summary: 'אנימציה',
    });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error).toBe('invalid');
    expect(saved).toEqual([]);
    const text = JSON.stringify(out);
    expect(text).toContain('ken_burns');
    expect(text).toContain('letters');
  });

  it('shapeIssues: none for a seeded draft', () => {
    expect(shapeIssues(seed)).toEqual([]);
  });
});

describe('list_templates: pictures to tap', () => {
  it('each design is a choice with its poster, the current one left out', async () => {
    const out = ok(await run('list_templates', { invitationId: ID, limit: 63 }));
    const choices = out.card!.choices!;
    expect(choices.length).toBeGreaterThan(1);
    expect(choices.some((c) => c.reply.includes(`(${entry.manifest.id})`))).toBe(false);
    for (const c of choices) expect(c.reply).toMatch(/^העיצוב ".+" \([a-z0-9-]+\)$/);
    // every design is drawn as its poster; those with a preview picture carry it too
    expect(choices.every((c) => c.template && TEMPLATES.has(c.template))).toBe(true);
    expect(choices.some((c) => typeof c.image === 'string')).toBe(true);
    const data = out.data as { current: string; templates: Array<Record<string, unknown>> };
    expect(data.current).toBe(entry.manifest.id);
    // the model gets no picture addresses
    expect(data.templates.every((t) => !('poster' in t))).toBe(true);
    // the event's own type: only wedding designs
    expect(data.templates.every((t) => (t.eventTypes as string[]).includes('wedding'))).toBe(true);
  });
});

describe('open_studio: the bubble hands a request on', () => {
  it('an own event opens its studio with the request', async () => {
    const out = ok(await run('open_studio', { request: 'תחליף לי עיצוב', invitationId: ID }));
    expect(out.open).toEqual({ href: `/app/invitations/${ID}/agent`, request: 'תחליף לי עיצוב' });
  });

  it('no event: the studio before there is one; another account’s event is not found', async () => {
    expect(ok(await run('open_studio', { request: 'הזמנה חדשה' })).open!.href).toBe('/app/agent');
    expect((await run('open_studio', { request: 'x', invitationId: OTHER_EVENT })).ok).toBe(false);
    expect(studioHref(null)).toBe('/app/agent');
  });

  it('the context line says which chat it is', () => {
    const line = contextLine({ today: 't', invitationId: null, page: null, surface: 'bubble', upload: null });
    expect(line).toContain('chat: bubble');
  });
});

describe('the bubble turn: reads and hand-off only', () => {
  const usage = { input_tokens: 1, output_tokens: 1 } as ModelResponse['usage'];
  const toolUse = (id: string, name: string, input: unknown): ModelResponse => ({
    content: [{ type: 'tool_use', id, name, input }] as never,
    stop_reason: 'tool_use',
    usage,
  });
  const say = (text: string): ModelResponse => ({
    content: [{ type: 'text', text, citations: null }] as never,
    stop_reason: 'end_turn',
    usage,
  });
  const ev = z.strictObject({ invitationId: z.uuid() });
  const ran: string[] = [];
  const tools = [
    defineTool({
      name: 'edit_it',
      group: 'invitation',
      label: 'e',
      description: 'd',
      risk: 'R1',
      event: true,
      input: ev,
      run: async () => {
        ran.push('edit_it');
        return { ok: true, data: {} };
      },
    }),
    defineTool({
      name: 'open_studio',
      group: 'core',
      label: 'o',
      description: 'd',
      risk: 'R0',
      input: z.strictObject({ request: z.string() }),
      run: async (_c, { request }) => ({
        ok: true,
        data: {},
        open: { href: `/app/invitations/${ID}/agent`, request },
      }),
    }),
  ];
  async function turn(surface: 'bubble' | 'studio', ...responses: ModelResponse[]) {
    const seen: unknown[] = [];
    const events: AgentEvent[] = [];
    await runTurn(
      { threadId: null, invitationId: ID, text: 'go', surface },
      {
        store: memoryStore(),
        model: async (req) => {
          seen.push(structuredClone(req.messages));
          return responses.shift()!;
        },
        system: 'sys',
        tools,
        modelTools: [],
        ctx: {
          userId: 'u',
          email: null,
          actingAs: false,
          deps: { db: { get: async () => ({ id: ID }) } } as never,
          base: '',
          now: () => Date.now(),
        },
        actorId: 'u',
        budgetMs: 60_000,
      },
      (e) => events.push(e),
    );
    return { events, seen };
  }

  beforeEach(() => {
    ran.length = 0;
  });

  it('a change from the bubble is refused with open_studio_first; the studio runs it', async () => {
    const bubble = await turn('bubble', toolUse('t1', 'edit_it', { invitationId: ID }), say('פותח'));
    expect(ran).toEqual([]);
    expect(JSON.stringify(bubble.seen[1])).toContain('open_studio_first');
    expect(JSON.stringify(bubble.seen[0])).toContain('chat: bubble');
    await turn('studio', toolUse('t1', 'edit_it', { invitationId: ID }), say('done'));
    expect(ran).toEqual(['edit_it']);
  });

  it('open_studio streams an open event with the request', async () => {
    const { events } = await turn(
      'bubble',
      toolUse('t1', 'open_studio', { request: 'עיצוב חדש' }),
      say('פותח'),
    );
    expect(events).toContainEqual({
      type: 'open',
      href: `/app/invitations/${ID}/agent`,
      request: 'עיצוב חדש',
    });
  });
});

describe('the model on OpenAI', () => {
  const answer = { choices: [{ finish_reason: 'stop', message: { content: 'שלום' } }] };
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
  const config = {
    apiKey: 'k',
    model: 'gpt-5',
    fallbackModel: 'gpt-5-mini',
    apiBase: 'https://api.example',
    effort: 'low' as const,
  };
  const ask = (fn: typeof fetch) =>
    openAiModel(
      config,
      fn,
    )({ system: 's', tools: [], messages: [{ role: 'user', content: 'hi' }], timeoutMs: 30_000 });

  it('an account without the strong model falls back to the site’s model, and remembers it', async () => {
    const { fn, sent } = fakeFetch(
      {
        status: 404,
        body: {
          error: {
            code: 'model_not_found',
            message: 'The model `gpt-5` does not exist or you do not have access to it.',
          },
        },
      },
      { body: answer },
      { body: answer },
    );
    await ask(fn);
    await ask(fn);
    expect(sent.map((s) => s.model)).toEqual(['gpt-5', 'gpt-5-mini', 'gpt-5-mini']);
  });

  it('other errors don’t switch the model', async () => {
    const { fn, sent } = fakeFetch({
      status: 401,
      body: { error: { type: 'invalid_api_key', message: 'model x' } },
    });
    await expect(ask(fn)).rejects.toThrow(/openai 401/);
    expect(sent.map((s) => s.model)).toEqual(['gpt-5']);
  });
});
