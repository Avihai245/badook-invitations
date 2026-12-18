import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

/**
 * The agent's store against a real Postgres with every migration applied
 * (supabase/migrations/*, 20261218000300_agent_exec.sql among them): the same calls dbStore() makes
 * through Supabase's RPC, sent here with psql. Runs only when AGENT_EXEC_TEST_PSQL holds psql's
 * connection arguments, e.g. "-h /var/tmp/agentpg -p 54329 -U postgres -d t" — a throwaway database,
 * never a real one (it inserts users and invitations).
 */
const PSQL = process.env.AGENT_EXEC_TEST_PSQL?.trim();

const psql = (sql: string): string =>
  execFileSync('psql', [...PSQL!.split(/\s+/), '-v', 'ON_ERROR_STOP=1', '-tA', '-q', '-c', sql], {
    encoding: 'utf8',
  }).trim();

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** Each function's argument names and types, and whether it returns void (from pg_proc). */
let signatures: Map<string, { args: Map<string, string>; isVoid: boolean }>;

function literal(value: unknown, type: string): string {
  if (value === null || value === undefined) return `null::${type}`;
  if (type === 'jsonb' || type === 'json') return `${quote(JSON.stringify(value))}::${type}`;
  if (type.endsWith('[]'))
    return `array[${(value as unknown[]).map((v) => quote(String(v))).join(',')}]::${type}`;
  return `${quote(String(value))}::${type}`;
}

/** Supabase's rpc(fn, args), as PostgREST answers it: the function's result as JSON. */
async function rpc(fn: string, args: Record<string, unknown>) {
  const sig = signatures.get(fn);
  if (!sig) return { data: null, error: { message: `no function ${fn}` } };
  const call = `public.${fn}(${Object.entries(args)
    .map(([k, v]) => `${k} => ${literal(v, sig.args.get(k) ?? 'text')}`)
    .join(', ')})`;
  try {
    if (sig.isVoid) {
      psql(`select ${call}`);
      return { data: null, error: null };
    }
    const out = psql(`select to_jsonb(${call})`);
    return { data: out === '' ? null : JSON.parse(out), error: null };
  } catch (err) {
    return { data: null, error: { message: String((err as { stderr?: string }).stderr ?? err) } };
  }
}

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ serviceDb: () => ({ rpc }) }));

const { dbStore } = await import('@/features/agent-exec/server/store');
const { runTurn } = await import('@/features/agent-exec/server/turn');
const { confirmAction, undoAction } = await import('@/features/agent-exec/server/actions');
const { defineTool } = await import('@/features/agent-exec/server/registry');
import type { ModelCall, ModelResponse } from '@/features/agent-exec/server/model';
import type { AgentStore } from '@/features/agent-exec/server/store';
import type { ToolDef } from '@/features/agent-exec/server/registry';
import type { AgentEvent } from '@/features/agent-exec/types';
import type { HostDeps } from '@/features/invitations/server/host-api';

const OWNER = randomUUID();
const OTHER = randomUUID();
const MINE = randomUUID();
/** an input's hash as the turn makes it (sha256, hex) */
const H1 = 'a1'.repeat(32);

describe.skipIf(!PSQL)('agent store on Postgres (the migration)', () => {
  let store: AgentStore;

  beforeAll(async () => {
    const rows = psql(
      `select p.proname || '|' || p.prorettype::regtype || '|' ||
              coalesce(array_to_string(p.proargnames, ','), '') || '|' ||
              coalesce((select string_agg(format_type(t, null), ',' order by o)
                        from unnest(p.proargtypes) with ordinality as a(t, o)), '')
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname like 'agent\\_%'`,
    );
    signatures = new Map(
      rows
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [name, ret, names, types] = line.split('|');
          const t = types!.split(',');
          return [
            name!,
            {
              isVoid: ret === 'void',
              args: new Map(names!.split(',').map((n, i) => [n, t[i]!] as [string, string])),
            },
          ];
        }),
    );
    psql(
      `insert into public.invitation_templates (id, manifest) values ('agent-test', '{}'::jsonb) on conflict do nothing;
       insert into auth.users (id, email) values (${quote(OWNER)}, 'host@example.test'), (${quote(OTHER)}, 'other@example.test');
       insert into public.invitations (id, owner_id, template_id, slug, event_type, draft)
       values (${quote(MINE)}, ${quote(OWNER)}, 'agent-test', ${quote(`agent-${MINE.slice(0, 8)}`)}, 'wedding', '{}'::jsonb)`,
    );
    store = await dbStore();
  });

  it('the privileges: only the service role runs the functions', () => {
    const grants = psql(
      `select string_agg(distinct p.proname || ':' || has_function_privilege('anon', p.oid, 'execute') || has_function_privilege('authenticated', p.oid, 'execute') || has_function_privilege('service_role', p.oid, 'execute'), ' ')
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname like 'agent\\_%' and p.proname not like '%\\_json'`,
    );
    for (const g of grants.split(' ')) expect(g, g).toMatch(/:falsefalsetrue$/);
    const rls = psql(
      `select string_agg(relname || ':' || relrowsecurity, ' ') from pg_class where relname in ('agent_threads','agent_messages','agent_actions','agent_uploads')`,
    );
    expect(rls.split(' ').sort()).toEqual([
      'agent_actions:true',
      'agent_messages:true',
      'agent_threads:true',
      'agent_uploads:true',
    ]);
  });

  it('threads: opened for their owner only; one lease at a time', async () => {
    const t = await store.openThread(OWNER, null, MINE);
    expect(t).toMatchObject({ ownerId: OWNER, invitationId: MINE });
    expect(await store.openThread(OTHER, t!.id, null)).toBeNull();
    expect(await store.openThread(OWNER, t!.id, null)).toMatchObject({ id: t!.id });
    const a = randomUUID();
    const b = randomUUID();
    expect(await store.lease(OWNER, t!.id, a, 60)).toBe(true);
    expect(await store.lease(OWNER, t!.id, b, 60)).toBe(false);
    expect(await store.lease(OTHER, t!.id, b, 60)).toBe(false);
    await store.release(OWNER, t!.id, a);
    expect(await store.lease(OWNER, t!.id, b, 60)).toBe(true);
    await store.release(OWNER, t!.id, b);
  });

  it('messages keep their order and their content as given', async () => {
    const t = (await store.openThread(OWNER, null, MINE))!;
    const blocks = [{ type: 'text', text: 'שלום "עולם" \'ציטוט\'' }];
    await store.addMessage(OWNER, t.id, 'user', 'first');
    await store.addMessage(OWNER, t.id, 'assistant', blocks);
    await store.addMessage(OTHER, t.id, 'user', 'not mine').catch(() => undefined);
    const list = await store.messages(OWNER, t.id, 50);
    expect(list.map((m) => [m.role, m.content])).toEqual([
      ['user', 'first'],
      ['assistant', blocks],
    ]);
    expect(await store.messages(OTHER, t.id, 50)).toEqual([]);
  });

  it('actions: one per tool_use id, claimed once with the right hash, finished from the right states', async () => {
    const t = (await store.openThread(OWNER, null, MINE))!;
    const base = {
      threadId: t.id,
      actorId: OWNER,
      invitationId: MINE,
      tool: 'delete_guests',
      input: { invitationId: MINE, guestIds: ['x'] },
      inputHash: H1,
      risk: 'R2' as const,
      toolUseId: 'toolu_1',
      status: 'pending' as const,
      card: { title: 'מחיקת 1' },
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const first = await store.createAction(OWNER, base);
    expect(first).toMatchObject({ status: 'pending', existing: false, card: { title: 'מחיקת 1' } });
    const again = await store.createAction(OWNER, base);
    expect(again).toMatchObject({ id: first!.id, existing: true });
    expect(await store.getAction(OTHER, first!.id)).toBeNull();
    expect(await store.claimAction(OWNER, first!.id, 'wrong')).toBeNull();
    expect(await store.claimAction(OTHER, first!.id, H1)).toBeNull();
    expect(await store.claimAction(OWNER, first!.id, H1)).toMatchObject({ status: 'running' });
    expect(await store.claimAction(OWNER, first!.id, H1)).toBeNull();
    const undo = { tool: 'add_guests', input: { a: 1 }, label: 'בטל' };
    expect(await store.finishAction(OWNER, first!.id, ['running'], 'done', { result: { n: 1 }, undo })).toBe(
      true,
    );
    expect(await store.finishAction(OWNER, first!.id, ['running'], 'failed', {})).toBe(false);
    expect(await store.finishAction(OWNER, first!.id, ['done'], 'undone', {})).toBe(true);
    // the undo step stays on the record once it's undone
    expect(await store.getAction(OWNER, first!.id)).toMatchObject({
      status: 'undone',
      undo,
      result: { n: 1 },
    });

    const expired = await store.createAction(OWNER, {
      ...base,
      toolUseId: 'toolu_2',
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    expect(await store.claimAction(OWNER, expired!.id, H1)).toBeNull();
    expect((await store.actions(OWNER, t.id)).length).toBe(2);
    expect(await store.actions(OTHER, t.id)).toEqual([]);
  });

  it('uploads: kept for their owner, cells as given', async () => {
    const rows = [
      ['דנה', '050-1234567'],
      ["O'Brien", ''],
    ];
    const id = await store.addUpload(OWNER, null, { name: 'אורחים.xlsx', headers: ['שם', 'טלפון'], rows });
    expect(id).toBeTruthy();
    expect(await store.getUpload(OWNER, id!)).toMatchObject({
      id,
      name: 'אורחים.xlsx',
      headers: ['שם', 'טלפון'],
      rows,
    });
    expect(await store.getUpload(OTHER, id!)).toBeNull();
  });

  it('a whole turn, its confirmation and an undo, on the database', async () => {
    const calls: string[] = [];
    const ev = z.strictObject({ invitationId: z.uuid(), n: z.number() });
    const tools: ToolDef[] = [
      defineTool({
        name: 'add_it',
        group: 'guests',
        label: 'a',
        description: 'd',
        risk: 'R1',
        event: true,
        input: ev,
        run: async (_c, i) => {
          calls.push(`add ${i.n}`);
          return {
            ok: true,
            data: { added: i.n },
            card: { title: 'נוסף' },
            undo: { tool: 'remove_it', input: { invitationId: i.invitationId, n: i.n }, label: 'בטל' },
          };
        },
      }),
      defineTool({
        name: 'remove_it',
        group: 'guests',
        label: 'r',
        description: 'd',
        risk: 'R1',
        event: true,
        hidden: true,
        input: ev,
        run: async (_c, i) => {
          calls.push(`remove ${i.n}`);
          return { ok: true, data: {} };
        },
      }),
      defineTool({
        name: 'send_it',
        group: 'messages',
        label: 's',
        description: 'd',
        risk: 'R3',
        event: true,
        input: ev,
        preview: async (_c, i) => ({ title: `שליחה ל־${i.n}` }),
        run: async (_c, i) => {
          calls.push(`send ${i.n}`);
          return { ok: true, data: { sent: i.n } };
        },
      }),
    ];
    const usage = { input_tokens: 1, output_tokens: 1 } as ModelResponse['usage'];
    const responses: ModelResponse[] = [
      {
        content: [
          { type: 'tool_use', id: 'tu_a', name: 'add_it', input: { invitationId: MINE, n: 3 } },
          { type: 'tool_use', id: 'tu_s', name: 'send_it', input: { invitationId: MINE, n: 3 } },
        ] as never,
        stop_reason: 'tool_use',
        usage,
      },
      {
        content: [{ type: 'text', text: 'אשר בכרטיס', citations: null }] as never,
        stop_reason: 'end_turn',
        usage,
      },
    ];
    let i = 0;
    const model = (async () => responses[i++]!) as unknown as ModelCall;
    const ctx = {
      userId: OWNER,
      email: 'host@example.test',
      actingAs: false,
      deps: {
        db: { get: async (id: string, owner: string) => (id === MINE && owner === OWNER ? { id } : null) },
      } as unknown as HostDeps,
      base: 'https://example.test',
      now: () => Date.now(),
    };
    const events: AgentEvent[] = [];
    await runTurn(
      { threadId: null, invitationId: MINE, text: 'הוסף 3 ושלח' },
      { store, model, system: 's', tools, modelTools: [], ctx, actorId: OWNER, budgetMs: 60_000 },
      (e) => events.push(e),
    );
    expect(calls).toEqual(['add 3']);
    const threadId = (events.find((e) => e.type === 'thread') as { threadId: string }).threadId;
    const proposal = events.find((e) => e.type === 'proposal') as Extract<AgentEvent, { type: 'proposal' }>;
    const added = events.find((e) => e.type === 'card' && e.undo) as Extract<AgentEvent, { type: 'card' }>;
    // the conversation as stored: the host's words, the model's steps with the tool results, its answer
    const stored = await store.messages(OWNER, threadId, 50);
    expect(stored.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);

    const deps = {
      store,
      tools,
      ctx: { ...ctx, invitationId: MINE, upload: async () => null },
      actorId: OWNER,
    };
    expect(await confirmAction(proposal.proposal.actionId, deps)).toMatchObject({ ok: true });
    expect(await confirmAction(proposal.proposal.actionId, deps)).toMatchObject({ ok: false });
    expect(calls).toEqual(['add 3', 'send 3']);
    expect(await undoAction(added.undo!.actionId, deps)).toMatchObject({ ok: true, status: 'undone' });
    expect(await undoAction(added.undo!.actionId, deps)).toMatchObject({ ok: false });
    expect(calls).toEqual(['add 3', 'send 3', 'remove 3']);
    // what the host did is noted in the conversation for the model's next step
    const after = await store.messages(OWNER, threadId, 50);
    expect(JSON.stringify(after.slice(4))).toContain('[note from the app]');
  });

  it('purge: old uploads and threads go', () => {
    psql(
      `update public.agent_uploads set created_at = now() - interval '8 days' where owner_id = ${quote(OWNER)}`,
    );
    const out = JSON.parse(psql('select to_jsonb(public.agent_purge())'));
    expect(out).toBeTypeOf('object');
    expect(psql(`select count(*) from public.agent_uploads where owner_id = ${quote(OWNER)}`)).toBe('0');
  });
});
