import type { Card, Risk } from '../types';
import type { UploadedTable } from './registry';

/**
 * The agent's storage (supabase/migrations/*_agent.sql) behind an interface, so the turn loop and the
 * confirm/undo steps can be tested with an in-memory copy (tests/unit/agent-turn.test.ts). Every call
 * carries the owner: the database functions check it.
 */

export type ActionStatus = 'pending' | 'running' | 'done' | 'failed' | 'canceled' | 'expired' | 'undone';

export interface ActionRecord {
  id: string;
  threadId: string;
  ownerId: string;
  actorId: string;
  invitationId: string | null;
  tool: string;
  input: unknown;
  inputHash: string;
  risk: Risk;
  toolUseId: string | null;
  status: ActionStatus;
  card: Card | null;
  result: unknown;
  undo: { tool: string; input: unknown; label: string } | null;
  error: string | null;
  expiresAt: string | null;
  createdAt: string;
  /** create: this tool_use_id was recorded before (the same model step, retried) */
  existing?: boolean;
}

export interface StoredMessage {
  id: number;
  role: 'user' | 'assistant';
  content: unknown;
}

export interface ThreadRecord {
  id: string;
  ownerId: string;
  invitationId: string | null;
  title: string | null;
}

export interface NewAction {
  threadId: string;
  actorId: string;
  invitationId: string | null;
  tool: string;
  input: unknown;
  inputHash: string;
  risk: Risk;
  toolUseId: string | null;
  status: ActionStatus;
  card: Card | null;
  expiresAt: string | null;
}

export interface AgentStore {
  openThread(
    owner: string,
    threadId: string | null,
    invitationId: string | null,
  ): Promise<ThreadRecord | null>;
  lease(owner: string, threadId: string, token: string, seconds: number): Promise<boolean>;
  release(owner: string, threadId: string, token: string): Promise<void>;
  messages(owner: string, threadId: string, limit: number): Promise<StoredMessage[]>;
  addMessage(owner: string, threadId: string, role: 'user' | 'assistant', content: unknown): Promise<void>;
  createAction(owner: string, action: NewAction): Promise<ActionRecord | null>;
  getAction(owner: string, id: string): Promise<ActionRecord | null>;
  /** a pending proposal → running, once, with the same input hash, before it expires */
  claimAction(owner: string, id: string, inputHash: string): Promise<ActionRecord | null>;
  finishAction(
    owner: string,
    id: string,
    from: ActionStatus[],
    status: ActionStatus,
    patch: { result?: unknown; undo?: ActionRecord['undo']; error?: string | null },
  ): Promise<boolean>;
  actions(owner: string, threadId: string): Promise<ActionRecord[]>;
  addUpload(owner: string, threadId: string | null, table: Omit<UploadedTable, 'id'>): Promise<string | null>;
  getUpload(owner: string, id: string): Promise<UploadedTable | null>;
}

/** The store on the database (service role; every function checks the owner). */
export async function dbStore(): Promise<AgentStore> {
  const { serviceDb } = await import('@/lib/supabase/server');
  const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await serviceDb().rpc(fn, args);
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data as T;
  };
  return {
    openThread: (owner, threadId, invitationId) =>
      rpc<ThreadRecord | null>('agent_thread_open', {
        p_owner: owner,
        p_thread: threadId,
        p_invitation: invitationId,
      }),
    lease: (owner, threadId, token, seconds) =>
      rpc<boolean>('agent_thread_lease', {
        p_owner: owner,
        p_thread: threadId,
        p_token: token,
        p_seconds: seconds,
      }),
    release: (owner, threadId, token) =>
      rpc<void>('agent_thread_release', { p_owner: owner, p_thread: threadId, p_token: token }),
    messages: async (owner, threadId, limit) =>
      (await rpc<StoredMessage[] | null>('agent_messages_list', {
        p_owner: owner,
        p_thread: threadId,
        p_limit: limit,
      })) ?? [],
    addMessage: async (owner, threadId, role, content) => {
      await rpc('agent_message_add', {
        p_owner: owner,
        p_thread: threadId,
        p_role: role,
        p_content: content,
      });
    },
    createAction: (owner, a) =>
      rpc<ActionRecord | null>('agent_action_create', {
        p_owner: owner,
        p_thread: a.threadId,
        p_actor: a.actorId,
        p_invitation: a.invitationId,
        p_tool: a.tool,
        p_input: a.input ?? {},
        p_hash: a.inputHash,
        p_risk: a.risk,
        p_tool_use_id: a.toolUseId,
        p_status: a.status,
        p_card: a.card,
        p_expires: a.expiresAt,
      }),
    getAction: (owner, id) => rpc<ActionRecord | null>('agent_action_get', { p_owner: owner, p_id: id }),
    claimAction: (owner, id, inputHash) =>
      rpc<ActionRecord | null>('agent_action_claim', { p_owner: owner, p_id: id, p_hash: inputHash }),
    finishAction: (owner, id, from, status, patch) =>
      rpc<boolean>('agent_action_finish', {
        p_owner: owner,
        p_id: id,
        p_from: from,
        p_status: status,
        p_result: patch.result === undefined ? null : patch.result,
        p_undo: patch.undo ?? null,
        p_error: patch.error ?? null,
      }),
    actions: async (owner, threadId) =>
      (await rpc<ActionRecord[] | null>('agent_actions_list', { p_owner: owner, p_thread: threadId })) ?? [],
    addUpload: (owner, threadId, t) =>
      rpc<string | null>('agent_upload_add', {
        p_owner: owner,
        p_thread: threadId,
        p_name: t.name,
        p_headers: t.headers,
        p_rows: t.rows,
      }),
    getUpload: (owner, id) => rpc<UploadedTable | null>('agent_upload_get', { p_owner: owner, p_id: id }),
  };
}

/** The same store in memory: tests, and a single process without the database. */
export function memoryStore(): AgentStore & {
  dump(): { actions: ActionRecord[]; messages: Map<string, StoredMessage[]> };
} {
  const threads = new Map<string, ThreadRecord & { lease?: { token: string; until: number } }>();
  const messages = new Map<string, StoredMessage[]>();
  const actions = new Map<string, ActionRecord>();
  const uploads = new Map<string, UploadedTable & { owner: string }>();
  let seq = 0;
  const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
  const own = (owner: string, threadId: string) => threads.get(threadId)?.ownerId === owner;
  return {
    async openThread(owner, threadId, invitationId) {
      if (threadId) {
        const t = threads.get(threadId);
        if (!t || t.ownerId !== owner) return null;
        if (invitationId) t.invitationId = invitationId;
        return { id: t.id, ownerId: t.ownerId, invitationId: t.invitationId, title: t.title };
      }
      const t = { id: id(), ownerId: owner, invitationId, title: null };
      threads.set(t.id, t);
      return { ...t };
    },
    async lease(owner, threadId, token, seconds) {
      const t = threads.get(threadId);
      if (!t || t.ownerId !== owner) return false;
      if (t.lease && t.lease.until > Date.now() && t.lease.token !== token) return false;
      t.lease = { token, until: Date.now() + seconds * 1000 };
      return true;
    },
    async release(owner, threadId, token) {
      const t = threads.get(threadId);
      if (t && t.ownerId === owner && t.lease?.token === token) t.lease = undefined;
    },
    async messages(owner, threadId, limit) {
      if (!own(owner, threadId)) return [];
      return (messages.get(threadId) ?? []).slice(-limit);
    },
    async addMessage(owner, threadId, role, content) {
      if (!own(owner, threadId)) return;
      const list = messages.get(threadId) ?? [];
      list.push({ id: list.length + 1, role, content: structuredClone(content) });
      messages.set(threadId, list);
    },
    async createAction(owner, a) {
      if (!own(owner, a.threadId)) return null;
      if (a.toolUseId) {
        const found = [...actions.values()].find(
          (x) => x.threadId === a.threadId && x.toolUseId === a.toolUseId,
        );
        if (found) return { ...found, existing: true };
      }
      const rec: ActionRecord = {
        ...a,
        id: id(),
        ownerId: owner,
        input: structuredClone(a.input),
        result: null,
        undo: null,
        error: null,
        createdAt: new Date().toISOString(),
      };
      actions.set(rec.id, rec);
      return { ...rec, existing: false };
    },
    async getAction(owner, actionId) {
      const a = actions.get(actionId);
      return a && a.ownerId === owner ? { ...a } : null;
    },
    async claimAction(owner, actionId, inputHash) {
      const a = actions.get(actionId);
      if (!a || a.ownerId !== owner || a.status !== 'pending') return null;
      if (a.expiresAt && Date.parse(a.expiresAt) < Date.now()) {
        a.status = 'expired';
        return null;
      }
      if (a.inputHash !== inputHash) return null;
      a.status = 'running';
      return { ...a };
    },
    async finishAction(owner, actionId, from, status, patch) {
      const a = actions.get(actionId);
      if (!a || a.ownerId !== owner || !from.includes(a.status)) return false;
      a.status = status;
      if (patch.result !== undefined) a.result = patch.result;
      a.undo = patch.undo ?? a.undo;
      a.error = patch.error ?? null;
      return true;
    },
    async actions(owner, threadId) {
      return [...actions.values()].filter((a) => a.ownerId === owner && a.threadId === threadId);
    },
    async addUpload(owner, threadId, t) {
      if (threadId && !own(owner, threadId)) return null;
      const u = { ...t, id: id(), owner };
      uploads.set(u.id, u);
      return u.id;
    },
    async getUpload(owner, uploadId) {
      const u = uploads.get(uploadId);
      if (!u || u.owner !== owner) return null;
      const { owner: _o, ...table } = u;
      return table;
    },
    dump: () => ({ actions: [...actions.values()], messages }),
  };
}
