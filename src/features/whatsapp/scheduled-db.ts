import 'server-only';
import { serviceDb } from '@/lib/supabase/server';
import type { MessageKind } from './catalog';

/** A manual send set for later (supabase/migrations/*_whatsapp_scheduled_sends.sql), as the screen shows it. */
export interface ScheduledSend {
  id: string;
  kind: MessageKind;
  guests: number;
  sendAt: string;
  status: 'scheduled' | 'running' | 'done' | 'failed' | 'cancelled';
  outcome: {
    code?: string;
    queued?: number;
    needed?: number;
    balance?: number;
    /** who it couldn't go to and why (the queue's answer) */
    skipped?: { received?: number; optedOut?: number; landline?: number };
  } | null;
}

export interface ClaimedSend {
  id: string;
  invitationId: string;
  ownerId: string;
  ownerEmail: string | null;
  kind: MessageKind;
  guestIds: string[];
  resend: boolean;
  sendAt: string;
  /** the invitation as published (the event's time: nothing before it goes once it started) */
  document?: unknown;
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await serviceDb().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

export const scheduledDb = {
  add: (id: string, ownerId: string, kind: MessageKind, guestIds: string[], resend: boolean, at: string) =>
    rpc<({ ok: true; id: string; guests: number } | { ok: false; code: string }) | null>(
      'whatsapp_scheduled_add',
      { p_id: id, p_owner: ownerId, p_kind: kind, p_guest_ids: guestIds, p_resend: resend, p_at: at },
    ),
  cancel: (id: string, ownerId: string, sendId: string) =>
    rpc<boolean>('whatsapp_scheduled_cancel', { p_id: id, p_owner: ownerId, p_send: sendId }),
  list: async (id: string, ownerId: string) =>
    (await rpc<ScheduledSend[] | null>('whatsapp_scheduled_list', { p_id: id, p_owner: ownerId })) ?? [],
  claim: async (limit: number) =>
    (await rpc<ClaimedSend[] | null>('whatsapp_scheduled_claim', { p_limit: limit })) ?? [],
  expire: async () =>
    (await rpc<
      | {
          code: string;
          email: string | null;
          invitationId: string;
          kind: MessageKind;
          guests: number;
          sendAt: string;
          document: unknown;
        }[]
      | null
    >('whatsapp_scheduled_expire', {})) ?? [],
  done: (sendId: string, status: 'done' | 'failed', outcome: Record<string, unknown>) =>
    rpc<{
      email: string | null;
      invitationId: string;
      kind: MessageKind;
      guests: number;
      sendAt: string;
      document: unknown;
    } | null>('whatsapp_scheduled_done', { p_send: sendId, p_status: status, p_outcome: outcome }),
};
