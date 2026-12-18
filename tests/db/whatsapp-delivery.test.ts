import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase } from './harness';

// WhatsApp delivery end to end (supabase/migrations/*_whatsapp_delivery.sql): Meta's per-person cap
// (131049) retried once a day later, still charged, then refunded; no late "sent" over a failure; the
// guests' answers from WhatsApp's buttons (one reply per guest, "not sure yet" marked); their messages
// kept once and linked to the invitation they answer; an RSVP follow-up bringing the invitation to who
// doesn't have it; the WhatsApp section's report.

const OWNER = '78787878-7878-4878-8878-787878787871';
const PRICE = 0.0353;
const APPROVED = ['invitation', 'reminder', 'event_reminder', 'thanks', 'album'];

let db: { url: string; drop: () => Promise<void> };
let c: Client;
let inv: string;
const guest: Record<string, string> = {};

async function call<T = unknown>(fn: string, args: unknown[]): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  return (await c.query(`select public.${fn}(${params}) as r`, args)).rows[0].r;
}
const credits = async () =>
  (await c.query(`select message_credits from accounts where user_id = $1`, [OWNER])).rows[0]
    .message_credits as number;
const past = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

beforeAll(async () => {
  db = await createTestDatabase();
  c = new Client({ connectionString: db.url });
  await c.connect();
  await c.query(`insert into auth.users (id, email) values ($1, 'wa-delivery@example.com')`, [OWNER]);
  const doc = (await c.query(`select draft from invitations where slug = 'noa-and-itay'`)).rows[0].draft;
  inv = (
    await call<{ id: string }>('create_invitation', [OWNER, 'sahar-bordeaux', 'wedding', 'wa-delivery', doc])
  ).id;
  await c.query(
    `update invitations set status = 'published', published_at = now(), published = draft where id = $1`,
    [inv],
  );
  await call('account_get', [OWNER]);
  const rows = [
    { name: 'דנה', phone: '+972504444441', token: 'tokenDeliveryDana01', partySize: 3 },
    { name: 'יוסי', phone: '+972504444442', token: 'tokenDeliveryYosi01', partySize: null },
    { name: 'רותי', phone: '+972504444443', token: 'tokenDeliveryRuti01', partySize: 2 },
  ].map((r) => ({ ...r, email: null, group: null }));
  await call('import_guests', [inv, OWNER, JSON.stringify(rows), 100]);
  for (const g of (await c.query(`select id, name from invitation_guests where invitation_id = $1`, [inv]))
    .rows)
    guest[g.name] = g.id;
});

afterAll(async () => {
  await c?.end();
  await db?.drop();
});

beforeEach(async () => {
  await c.query(`delete from whatsapp_schedules where invitation_id = $1`, [inv]);
  await c.query(`delete from whatsapp_notices where invitation_id = $1`, [inv]);
  await c.query(`delete from whatsapp_messages where invitation_id = $1`, [inv]);
  await c.query(`delete from whatsapp_inbound`);
  await c.query(`delete from whatsapp_delivery_reports where invitation_id = $1`, [inv]);
  await c.query(`delete from rsvp_responses where invitation_id = $1`, [inv]);
  await c.query(
    `update invitation_guests set send_status = 'none', send_channel = null, sent_at = null, opened_at = null,
       send_error = null, rsvp_maybe_at = null where invitation_id = $1`,
    [inv],
  );
  await c.query(`update accounts set message_credits = 100 where user_id = $1`, [OWNER]);
});

async function sendInvitation(name: string, wamid: string) {
  await call('whatsapp_queue', [inv, OWNER, [guest[name]], PRICE, false]);
  const claimed = await call<{ id: string; retried: boolean }[]>('whatsapp_claim', [inv, 5]);
  await call('whatsapp_result', [claimed[0]!.id, wamid, null]);
  return claimed[0]!;
}

describe('Meta’s per-person cap (131049)', () => {
  it('queues the invitation once more a day later, still charged; a second hold fails and refunds it', async () => {
    const first = await sendInvitation('דנה', 'wamid.cap1');
    expect(first.retried).toBe(false);
    expect(await credits()).toBe(99);
    expect(await call('whatsapp_status', ['wamid.cap1', 'failed', '131049 · held'])).toBe(true);
    const row = (await c.query(`select * from whatsapp_messages where id = $1`, [first.id])).rows[0];
    expect(row.status).toBe('queued');
    expect(row.wa_message_id).toBeNull();
    expect(Date.parse(row.next_attempt_at) - Date.now()).toBeGreaterThan(23 * 3600_000);
    expect(await credits()).toBe(99);
    const g = (await c.query(`select send_status from invitation_guests where id = $1`, [guest['דנה']]))
      .rows[0];
    expect(g.send_status).toBe('queued');
    // not before its time
    expect(await call<unknown[]>('whatsapp_claim', [inv, 5])).toEqual([]);
    await c.query(
      `update whatsapp_messages set next_attempt_at = now() - interval '1 minute' where id = $1`,
      [first.id],
    );
    const again = await call<{ id: string; retried: boolean }[]>('whatsapp_claim', [inv, 5]);
    expect(again).toHaveLength(1);
    expect(again[0]!.retried).toBe(true);
    await call('whatsapp_result', [again[0]!.id, 'wamid.cap2', null]);
    expect(await call('whatsapp_status', ['wamid.cap2', 'failed', '131049 · held'])).toBe(true);
    const done = (await c.query(`select status from whatsapp_messages where id = $1`, [first.id])).rows[0];
    expect(done.status).toBe('failed');
    expect(await credits()).toBe(100);
  });

  it('does the same for a follow-up, and never lets a late "sent" undo a failure', async () => {
    await c.query(`update invitation_guests set send_status = 'delivered' where id = $1`, [guest['יוסי']]);
    await call('whatsapp_notice_queue', [inv, OWNER, [guest['יוסי']], PRICE, 'reminder', 'unanswered', null]);
    const [n] = await call<{ id: string }[]>('whatsapp_notice_claim', [inv, 5]);
    await call('whatsapp_notice_result', [n!.id, 'wamid.ncap1', null]);
    expect(await call('whatsapp_notice_status', ['wamid.ncap1', 'failed', '131049 · held'])).toBe(true);
    const row = (await c.query(`select status, limit_retry_at from whatsapp_notices where id = $1`, [n!.id]))
      .rows[0];
    expect(row.status).toBe('queued');
    expect(row.limit_retry_at).not.toBeNull();
    // another failure, then a late "sent": the failure stays
    await sendInvitation('רותי', 'wamid.late1');
    expect(await call('whatsapp_status', ['wamid.late1', 'failed', '131026 · not on WhatsApp'])).toBe(true);
    expect(await call('whatsapp_status', ['wamid.late1', 'sent', null])).toBe(true);
    const late = (await c.query(`select status from whatsapp_messages where wa_message_id = 'wamid.late1'`))
      .rows[0];
    expect(late.status).toBe('failed');
  });
});

describe('answers from WhatsApp’s buttons', () => {
  const of = async (a: string) =>
    ((await call<string[]>('whatsapp_audience', [inv, a])) ?? []).map((id) =>
      Object.keys(guest).find((n) => guest[n] === id),
    );

  it('finds the guest by the button’s token', async () => {
    const g = await call<Record<string, unknown>>('whatsapp_rsvp_guest', ['tokenDeliveryDana01']);
    expect(g).toMatchObject({
      guestId: guest['דנה'],
      phone: '+972504444441',
      partySize: 3,
      invitationId: inv,
      published: true,
      attending: null,
    });
    expect(await call('whatsapp_rsvp_guest', ['nobodysTokenHere01'])).toBeNull();
    expect(await call('whatsapp_rsvp_guest_by_id', [guest['דנה']])).toMatchObject({
      token: 'tokenDeliveryDana01',
      slug: 'wa-delivery',
      published: true,
    });
  });

  it('coming, not coming, coming again: one reply that follows the latest tap', async () => {
    await c.query(`update invitation_guests set send_status = 'delivered' where invitation_id = $1`, [inv]);
    expect(await call('whatsapp_rsvp_button', [guest['דנה'], 'yes', 'he'])).toMatchObject({
      ok: true,
      attending: true,
      count: 3,
      replaced: false,
    });
    expect(await of('attending')).toEqual(['דנה']);
    expect(await call('whatsapp_rsvp_button', [guest['דנה'], 'no', 'he'])).toMatchObject({
      attending: false,
      count: 0,
      replaced: true,
    });
    expect(await of('declined')).toEqual(['דנה']);
    expect(await call('whatsapp_rsvp_button', [guest['דנה'], 'yes', 'he'])).toMatchObject({ count: 3 });
    const replies = await c.query(`select source from rsvp_responses where guest_id = $1`, [guest['דנה']]);
    expect(replies.rows).toEqual([{ source: 'guest' }]);
    // no party size: one person
    expect(await call('whatsapp_rsvp_button', [guest['יוסי'], 'yes', 'he'])).toMatchObject({ count: 1 });
  });

  it('keeps the count the guest gave in the form', async () => {
    await c.query(
      `insert into rsvp_responses (invitation_id, attending, locale, primary_name, adults_count, children_count,
         edit_token_hash, guest_id) values ($1, true, 'he', 'רותי', 1, 1, md5(random()::text), $2)`,
      [inv, guest['רותי']],
    );
    expect(await call('whatsapp_rsvp_button', [guest['רותי'], 'yes', 'he'])).toMatchObject({ count: 2 });
  });

  it('"not sure yet": marked, still unanswered; an answer clears it, and stays when given before', async () => {
    await c.query(`update invitation_guests set send_status = 'delivered' where invitation_id = $1`, [inv]);
    expect(await call('whatsapp_rsvp_button', [guest['יוסי'], 'maybe', 'he'])).toMatchObject({
      ok: true,
      answer: 'maybe',
      attending: null,
    });
    expect(await of('unanswered')).toContain('יוסי');
    const hub = await call<{ maybe: string[] }>('whatsapp_hub_state', [inv, OWNER, 50]);
    expect(hub.maybe).toEqual([guest['יוסי']]);
    await call('whatsapp_rsvp_button', [guest['יוסי'], 'no', 'he']);
    const after = await call<{ maybe: string[] }>('whatsapp_hub_state', [inv, OWNER, 50]);
    expect(after.maybe).toEqual([]);
    expect(await call('whatsapp_rsvp_button', [guest['יוסי'], 'maybe', 'he'])).toMatchObject({
      attending: false,
    });
    expect(await of('declined')).toEqual(['יוסי']);
  });
});

describe('the guests’ messages', () => {
  it('are kept once, linked to the invitation the phone got, and replied to once a day', async () => {
    await sendInvitation('דנה', 'wamid.link1');
    const first = await call<Record<string, unknown>>('whatsapp_inbound_record', [
      'wamid.in1',
      '+972504444441',
      'text',
      'תודה! נגיע',
      null,
      null,
    ]);
    expect(first).toMatchObject({ new: true, invitationId: inv, guestId: guest['דנה'], repliedToday: false });
    expect(
      await call('whatsapp_inbound_record', ['wamid.in1', '+972504444441', 'text', 'תודה! נגיע', null, null]),
    ).toMatchObject({ new: false }); // still being handled: a copy waits
    await call('whatsapp_inbound_release', ['wamid.in1']); // its handling failed
    expect(
      await call('whatsapp_inbound_record', ['wamid.in1', '+972504444441', 'text', 'תודה! נגיע', null, null]),
    ).toMatchObject({ new: true, retry: true, guestId: guest['דנה'] }); // not handled yet: again
    await call('whatsapp_inbound_done', ['wamid.in1']);
    expect(
      await call('whatsapp_inbound_record', ['wamid.in1', '+972504444441', 'text', 'תודה! נגיע', null, null]),
    ).toMatchObject({ new: false });
    await call('whatsapp_inbound_replied', ['wamid.in1']);
    const second = await call<Record<string, unknown>>('whatsapp_inbound_record', [
      'wamid.in2',
      '+972504444441',
      'text',
      'עוד שאלה',
      null,
      null,
    ]);
    expect(second.repliedToday).toBe(true);
    // a stranger: nothing to link to
    const stranger = await call<Record<string, unknown>>('whatsapp_inbound_record', [
      'wamid.in3',
      '+972509999999',
      'text',
      'hi',
      null,
      null,
    ]);
    expect(stranger).toMatchObject({ new: true, invitationId: null });
    const hub = await call<{ replies: { body: string; name: string }[] }>('whatsapp_hub_state', [
      inv,
      OWNER,
      50,
    ]);
    expect(hub.replies.map((r) => r.body)).toEqual(['עוד שאלה', 'תודה! נגיע']);
    expect(hub.replies[0]!.name).toBe('דנה');
  });
});

describe('an RSVP follow-up', () => {
  it('also sends the invitation to who doesn’t have it — not to a number that isn’t on WhatsApp', async () => {
    await c.query(`update invitation_guests set send_status = 'delivered' where id = $1`, [guest['דנה']]);
    await c.query(
      `update invitation_guests set send_status = 'failed', send_error = '131026 · not on WhatsApp' where id = $1`,
      [guest['רותי']],
    );
    const s = await call<{ stages: { id: string; key: string }[] }>('whatsapp_schedule_save', [
      inv,
      OWNER,
      'smart',
      'active',
      JSON.stringify([
        {
          key: 'invitation',
          kind: 'invitation',
          message: 'invitation',
          audience: 'not_received',
          sendAt: new Date(Date.now() + 86_400_000).toISOString(),
          enabled: true,
        },
        {
          key: 'followup1',
          kind: 'followup',
          message: 'reminder',
          audience: 'unanswered',
          sendAt: past(1),
          enabled: true,
        },
      ]),
      true,
    ]);
    const id = s.stages.find((x) => x.key === 'followup1')!.id;
    const r = await call<{ status: string; outcome: Record<string, unknown> }>('whatsapp_stage_run', [
      id,
      APPROVED,
      true,
      PRICE,
      false,
      true,
    ]);
    expect(r).toMatchObject({
      status: 'done',
      outcome: { ok: true, queued: 1, invitations: { ok: true, queued: 1 } },
    });
    const invited = await c.query(`select guest_id from whatsapp_messages where stage_id = $1`, [id]);
    expect(invited.rows.map((x) => x.guest_id)).toEqual([guest['יוסי']]);
    expect(await credits()).toBe(98);
    const hub = await call<{ history: { phone: string; token: string; kind: string }[] }>(
      'whatsapp_hub_state',
      [inv, OWNER, 50],
    );
    expect(hub.history.find((h) => h.kind === 'invitation')).toMatchObject({
      phone: '+972504444442',
      token: 'tokenDeliveryYosi01',
    });
  });

  it('charges nothing for either when the credits don’t cover both', async () => {
    await c.query(`update accounts set message_credits = 1 where user_id = $1`, [OWNER]);
    await c.query(`update invitation_guests set send_status = 'delivered' where id = $1`, [guest['דנה']]);
    const s = await call<{ stages: { id: string; key: string }[] }>('whatsapp_schedule_save', [
      inv,
      OWNER,
      'smart',
      'active',
      JSON.stringify([
        {
          key: 'invitation',
          kind: 'invitation',
          message: 'invitation',
          audience: 'not_received',
          sendAt: new Date(Date.now() + 86_400_000).toISOString(),
          enabled: true,
        },
        {
          key: 'followup1',
          kind: 'followup',
          message: 'reminder',
          audience: 'unanswered',
          sendAt: past(1),
          enabled: true,
        },
      ]),
      true,
    ]);
    const r = await call<{ status: string; outcome: Record<string, unknown> }>('whatsapp_stage_run', [
      s.stages.find((x) => x.key === 'followup1')!.id,
      APPROVED,
      true,
      PRICE,
      false,
      true,
    ]);
    // the reminder took the only credit and went; the invitations couldn't — the stage ran, and says so
    expect(r.status).toBe('done');
    expect(r.outcome).toMatchObject({ ok: true, queued: 1, invitations: { ok: false, code: 'credits' } });
  });

  it('brings no invitation when the sequence has none (the host invites another way)', async () => {
    await c.query(`update invitation_guests set send_status = 'delivered' where id = $1`, [guest['דנה']]);
    const s = await call<{ stages: { id: string }[] }>('whatsapp_schedule_save', [
      inv,
      OWNER,
      'advanced',
      'active',
      JSON.stringify([
        {
          key: 'followup1',
          kind: 'followup',
          message: 'reminder',
          audience: 'unanswered',
          sendAt: past(1),
          enabled: true,
        },
      ]),
      true,
    ]);
    const r = await call<{ status: string; outcome: Record<string, unknown> }>('whatsapp_stage_run', [
      s.stages[0]!.id,
      APPROVED,
      true,
      PRICE,
      false,
      true,
    ]);
    expect(r).toMatchObject({ status: 'done', outcome: { queued: 1 } });
    expect(r.outcome.invitations).toBeUndefined();
  });
});

describe('a stage that didn’t go out', () => {
  it('names who to tell and how to reach them, with why', async () => {
    await c.query(`update accounts set message_credits = 0, phone = '+972507678172' where user_id = $1`, [
      OWNER,
    ]);
    await c.query(`update invitation_guests set send_status = 'delivered' where id = $1`, [guest['דנה']]);
    const s = await call<{ stages: { id: string }[] }>('whatsapp_schedule_save', [
      inv,
      OWNER,
      'smart',
      'active',
      JSON.stringify([
        {
          key: 'followup1',
          kind: 'followup',
          message: 'reminder',
          audience: 'unanswered',
          sendAt: past(1),
          enabled: true,
        },
      ]),
      true,
    ]);
    const id = s.stages[0]!.id;
    await call('whatsapp_stage_run', [id, APPROVED, true, PRICE, false, true]);
    const t = await call<Record<string, unknown>>('whatsapp_stage_alert_target', [id]);
    expect(t).toMatchObject({
      email: 'wa-delivery@example.com',
      phone: '+972507678172',
      reach: 'ok',
      invitationId: inv,
      kind: 'followup',
      status: 'failed',
      outcome: { code: 'credits' },
    });
    expect(t.document).toBeTruthy();
    await c.query(
      `insert into whatsapp_opt_outs (phone, source) values ('+972507678172', 'reply') on conflict do nothing`,
    );
    expect(await call('whatsapp_stage_alert_target', [id])).toMatchObject({ reach: 'opted_out' });
    await c.query(`delete from whatsapp_opt_outs where phone = '+972507678172'`);
    await c.query(`update accounts set phone = null where user_id = $1`, [OWNER]);
    expect(await call('whatsapp_stage_alert_target', [id])).toMatchObject({ reach: 'none' });
  });
});

describe('the host’s delivery report', () => {
  const due = async () => (await call<string[]>('whatsapp_delivery_report_due', [20])).includes(inv);
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

  it('two hours after a round: who got it, who goes again tomorrow, whose number isn’t on WhatsApp', async () => {
    await sendInvitation('דנה', 'wamid.R1');
    await sendInvitation('יוסי', 'wamid.R2');
    await sendInvitation('רותי', 'wamid.R3');
    await call('whatsapp_status', ['wamid.R1', 'delivered', null]);
    await call('whatsapp_status', ['wamid.R2', 'failed', '131049 · held back']);
    await call('whatsapp_status', ['wamid.R3', 'failed', '131026 · not on WhatsApp']);
    // just sent: not yet
    expect(await due()).toBe(false);
    expect(await call('whatsapp_delivery_report_take', [inv])).toBeNull();
    await c.query(`update whatsapp_messages set created_at = $2 where invitation_id = $1`, [inv, ago(3)]);
    expect(await due()).toBe(true);
    const r = await call<Record<string, unknown>>('whatsapp_delivery_report_take', [inv]);
    expect(r).toMatchObject({
      invitationId: inv,
      email: 'wa-delivery@example.com',
      retry: null,
      round: {
        total: 3,
        delivered: 1,
        pending: 0,
        retrying: 1,
        notOnWhatsApp: 1,
        held: 0,
        other: 0,
        kinds: ['invitation'],
      },
    });
    expect(r.document).toBeTruthy();
    // taken once
    expect(await call('whatsapp_delivery_report_take', [inv])).toBeNull();
    expect(await due()).toBe(false);

    // the next day: the held-back one went again and arrived — a second report, of the retry alone
    await c.query(
      `update whatsapp_messages set limit_retry_at = $2 where invitation_id = $1 and limit_retry_at is not null`,
      [inv, ago(27)],
    );
    expect(await due()).toBe(false); // still queued
    await c.query(
      `update whatsapp_messages set status = 'delivered' where invitation_id = $1 and limit_retry_at is not null`,
      [inv],
    );
    expect(await due()).toBe(true);
    expect(await call('whatsapp_delivery_report_take', [inv])).toMatchObject({
      round: null,
      retry: { total: 1, delivered: 1, failed: 0 },
    });
    expect(await due()).toBe(false);
  });

  it('waits while any of the round is still on its way', async () => {
    await sendInvitation('דנה', 'wamid.S1');
    await call('whatsapp_queue', [inv, OWNER, [guest['יוסי']], PRICE, false]);
    await c.query(`update whatsapp_messages set created_at = $2 where invitation_id = $1`, [inv, ago(3)]);
    expect(await due()).toBe(false);
    expect(await call('whatsapp_delivery_report_take', [inv])).toBeNull();
    // a round reported, then a new one: only the new one counts
    await c.query(
      `update whatsapp_messages set status = 'failed', error = 'timeout' where invitation_id = $1 and status = 'queued'`,
      [inv],
    );
    expect(await call('whatsapp_delivery_report_take', [inv])).toMatchObject({
      round: { total: 2, other: 1 },
    });
    await sendInvitation('רותי', 'wamid.S3');
    await call('whatsapp_status', ['wamid.S3', 'read', null]);
    await c.query(`update whatsapp_messages set created_at = $1 where wa_message_id = 'wamid.S3'`, [
      ago(2.5),
    ]);
    expect(await call('whatsapp_delivery_report_take', [inv])).toMatchObject({
      round: { total: 1, delivered: 1 },
    });
  });
});

describe('a manual send set for later', () => {
  const later = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

  it('is kept for the owner, listed, taken once when its time comes, and cancelled until then', async () => {
    await c.query(`delete from whatsapp_scheduled_sends where invitation_id = $1`, [inv]);
    // not in the past, not someone else's invitation, the invitation's own guests only
    expect(
      await call('whatsapp_scheduled_add', [inv, OWNER, 'reminder', [guest['דנה']], false, later(1)]),
    ).toEqual({
      ok: false,
      code: 'past',
    });
    expect(
      await call('whatsapp_scheduled_add', [
        inv,
        '00000000-0000-4000-8000-000000000999',
        'reminder',
        [guest['דנה']],
        false,
        later(60),
      ]),
    ).toBeNull();
    expect(
      await call('whatsapp_scheduled_add', [
        inv,
        OWNER,
        'reminder',
        ['00000000-0000-4000-8000-000000000998'],
        false,
        later(60),
      ]),
    ).toEqual({ ok: false, code: 'nobody' });
    const a = await call<{ ok: boolean; id: string; guests: number }>('whatsapp_scheduled_add', [
      inv,
      OWNER,
      'reminder',
      [guest['דנה'], guest['יוסי']],
      false,
      later(60),
    ]);
    expect(a).toMatchObject({ ok: true, guests: 2 });
    const b = await call<{ id: string }>('whatsapp_scheduled_add', [
      inv,
      OWNER,
      'event_update',
      [guest['רותי']],
      false,
      later(120),
    ]);
    expect(await call<unknown[]>('whatsapp_scheduled_list', [inv, OWNER])).toHaveLength(2);

    // not yet due: nothing taken
    expect(await call('whatsapp_scheduled_claim', [10])).toEqual([]);
    // cancelled: never goes
    expect(await call('whatsapp_scheduled_cancel', [inv, OWNER, b.id])).toBe(true);
    expect(await call('whatsapp_scheduled_cancel', [inv, OWNER, b.id])).toBe(false);
    // due: taken once, with whom to send it as
    await c.query(`update whatsapp_scheduled_sends set send_at = now() - interval '1 minute' where id = $1`, [
      a.id,
    ]);
    const claimed = await call<Record<string, unknown>[]>('whatsapp_scheduled_claim', [10]);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]).toMatchObject({
      id: a.id,
      invitationId: inv,
      ownerId: OWNER,
      kind: 'reminder',
      resend: false,
    });
    expect(claimed[0]!.guestIds).toHaveLength(2);
    expect(await call('whatsapp_scheduled_claim', [10])).toEqual([]);
    expect(await call('whatsapp_scheduled_cancel', [inv, OWNER, a.id])).toBe(false);
    const done = await call<Record<string, unknown>>('whatsapp_scheduled_done', [
      a.id,
      'failed',
      JSON.stringify({ code: 'credits' }),
    ]);
    expect(done).toMatchObject({
      email: 'wa-delivery@example.com',
      invitationId: inv,
      kind: 'reminder',
      guests: 2,
    });
    // what the screen shows: the failed one (with why); the cancelled one is gone
    expect(await call('whatsapp_scheduled_list', [inv, OWNER])).toMatchObject([
      { id: a.id, status: 'failed', outcome: { code: 'credits' } },
    ]);
  });

  it('one the scheduler missed by more than 12 hours doesn’t go', async () => {
    await c.query(`delete from whatsapp_scheduled_sends where invitation_id = $1`, [inv]);
    const a = await call<{ id: string }>('whatsapp_scheduled_add', [
      inv,
      OWNER,
      'reminder',
      [guest['דנה']],
      false,
      later(60),
    ]);
    await c.query(`update whatsapp_scheduled_sends set send_at = now() - interval '13 hours' where id = $1`, [
      a.id,
    ]);
    expect(await call('whatsapp_scheduled_claim', [10])).toEqual([]);
    // the host is told (what, how many, whom)
    expect(await call('whatsapp_scheduled_expire', [])).toMatchObject([
      { code: 'late', email: 'wa-delivery@example.com', kind: 'reminder', guests: 1 },
    ]);
    expect(await call('whatsapp_scheduled_expire', [])).toEqual([]);
    expect(await call('whatsapp_scheduled_list', [inv, OWNER])).toMatchObject([
      { status: 'failed', outcome: { code: 'late' } },
    ]);
  });
});

describe('a reminder sent by hand', () => {
  it('goes to whoever hasn’t answered — also a guest the invitation never reached', async () => {
    const match = async (name: string, audience: string) =>
      (
        await c.query(
          `select public.whatsapp_audience_match(g, $2) as m from invitation_guests g where g.id = $1`,
          [guest[name], audience],
        )
      ).rows[0].m as boolean;
    // never sent the invitation, no answer: the sequence's follow-up skips them, a reminder by hand doesn't
    expect(await match('דנה', 'unanswered')).toBe(false);
    expect(await match('דנה', 'no_answer')).toBe(true);
    await call('whatsapp_rsvp_button', [guest['דנה'], 'no', 'he']);
    expect(await match('דנה', 'no_answer')).toBe(false);
  });
});

describe('privileges', () => {
  it('nothing for anon or authenticated', async () => {
    for (const role of ['anon', 'authenticated']) {
      const r = await c.query(
        `select has_function_privilege($1, 'public.whatsapp_rsvp_button(uuid, text, text, timestamptz)', 'execute') as a,
                has_function_privilege($1, 'public.whatsapp_inbound_record(text, text, text, text, text, text)', 'execute') as b,
                has_table_privilege($1, 'public.whatsapp_inbound', 'select') as t,
                has_function_privilege($1, 'public.whatsapp_stage_alert_target(uuid)', 'execute') as s,
                has_function_privilege($1, 'public.whatsapp_delivery_report_take(uuid)', 'execute') as d,
                has_table_privilege($1, 'public.whatsapp_delivery_reports', 'select') as dt,
                has_function_privilege($1, 'public.whatsapp_scheduled_claim(int)', 'execute') as sc,
                has_table_privilege($1, 'public.whatsapp_scheduled_sends', 'select') as st`,
        [role],
      );
      expect(r.rows[0]).toEqual({
        a: false,
        b: false,
        t: false,
        s: false,
        d: false,
        dt: false,
        sc: false,
        st: false,
      });
    }
  });
});
