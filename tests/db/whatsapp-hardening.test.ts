import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase } from './harness';

// WhatsApp, hardened (supabase/migrations/*_whatsapp_hardening.sql, docs/whatsapp-setup.md §22): quiet
// hours; a retry checked again; message/audience pairs; a notice charged only for guests it suits, and
// its own numbers; the 60-hour spacing of the sequence's follow-ups; the schedule moving with its event;
// a guest's message done only once handled; statuses kept until their message is recorded; one answer
// per guest; "not sure yet" cleared by an answer; the personal link knowing the answer.

const OWNER = '79797979-7979-4979-8979-797979797971';
const PRICE = 0.0353;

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
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

beforeAll(async () => {
  db = await createTestDatabase();
  c = new Client({ connectionString: db.url });
  await c.connect();
  await c.query(`insert into auth.users (id, email) values ($1, 'wa-hard@example.com')`, [OWNER]);
  const doc = (await c.query(`select draft from invitations where slug = 'noa-and-itay'`)).rows[0].draft;
  inv = (
    await call<{ id: string }>('create_invitation', [OWNER, 'sahar-bordeaux', 'wedding', 'wa-hard', doc])
  ).id;
  await c.query(
    `update invitations set status = 'published', published_at = now(), published = draft where id = $1`,
    [inv],
  );
  await call('account_get', [OWNER]);
  const rows = [
    { name: 'דנה', phone: '+972505555551', token: 'tokenHardenDana001', partySize: 3 },
    { name: 'יוסי', phone: '+972505555552', token: 'tokenHardenYosi001', partySize: null },
    { name: 'רותי', phone: '+972505555553', token: 'tokenHardenRuti001', partySize: 2 },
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
  await c.query(`delete from whatsapp_status_orphans`);
  await c.query(`delete from rsvp_responses where invitation_id = $1`, [inv]);
  await c.query(
    `update invitation_guests set send_status = 'none', send_channel = null, sent_at = null, opened_at = null,
       send_error = null, rsvp_maybe_at = null where invitation_id = $1`,
    [inv],
  );
  await c.query(`update accounts set message_credits = 100 where user_id = $1`, [OWNER]);
});

describe('quiet hours', () => {
  const quiet = async (iso: string, tz = 'Asia/Jerusalem') => {
    await c.query(`set badook.quiet_hours = 'on'`);
    try {
      return new Date(await call<string>('whatsapp_quiet_until', [iso, tz])).toISOString();
    } finally {
      await c.query(`set badook.quiet_hours = 'off'`);
    }
  };

  it('leave the day alone, move the night to 08:30 and Shabbat to Saturday 20:30', async () => {
    // Israel is UTC+2 in December
    expect(await quiet('2026-12-21T10:00:00Z')).toBe('2026-12-21T10:00:00.000Z'); // Mon 12:00
    expect(await quiet('2026-12-21T21:30:00Z')).toBe('2026-12-22T06:30:00.000Z'); // Mon 23:30 → Tue 08:30
    expect(await quiet('2026-12-22T03:00:00Z')).toBe('2026-12-22T06:30:00.000Z'); // Tue 05:00 → 08:30
    expect(await quiet('2026-12-25T15:00:00Z')).toBe('2026-12-26T18:30:00.000Z'); // Fri 17:00 → Sat 20:30
    expect(await quiet('2026-12-26T08:00:00Z')).toBe('2026-12-26T18:30:00.000Z'); // Sat 10:00 → 20:30
    expect(await quiet('2026-12-25T21:00:00Z')).toBe('2026-12-26T18:30:00.000Z'); // Fri 23:00 → Sat 20:30
    expect(await quiet('2026-12-26T19:00:00Z')).toBe('2026-12-26T19:00:00.000Z'); // Sat 21:00: fine
    // elsewhere: nights only (no Shabbat rule); a zone that doesn't exist reads as Israel's
    expect(await quiet('2026-12-26T15:00:00Z', 'Europe/London')).toBe('2026-12-26T15:00:00.000Z');
    expect(await quiet('2026-12-26T23:00:00Z', 'Europe/London')).toBe('2026-12-27T08:30:00.000Z');
    expect(await quiet('2026-12-21T10:00:00Z', 'Not/AZone')).toBe('2026-12-21T10:00:00.000Z');
  });

  it('send a retry due at night later, and keep it queued', async () => {
    await call('whatsapp_queue', [inv, OWNER, [guest['דנה']], PRICE, false]);
    const [m] = await call<{ id: string }[]>('whatsapp_claim', [inv, 5]);
    await call('whatsapp_result', [m!.id, 'wamid.q1', null]);
    await call('whatsapp_status', ['wamid.q1', 'failed', '131049 · held back']);
    await c.query(
      `update whatsapp_messages set next_attempt_at = now() - interval '1 minute' where id = $1`,
      [m!.id],
    );
    // whatever the hour now, a retry claimed in quiet hours waits; in the day it goes
    await c.query(`set badook.quiet_hours = 'on'`);
    const now = (await c.query(`select public.whatsapp_quiet_until(now(), 'Asia/Jerusalem') > now() as q`))
      .rows[0].q as boolean;
    const claimed = await call<unknown[]>('whatsapp_claim', [inv, 5]);
    await c.query(`set badook.quiet_hours = 'off'`);
    const row = (
      await c.query(`select status, next_attempt_at > now() as later from whatsapp_messages where id = $1`, [
        m!.id,
      ])
    ).rows[0];
    if (now) {
      expect(claimed).toHaveLength(0);
      expect(row).toEqual({ status: 'queued', later: true });
    } else expect(claimed).toHaveLength(1);
  });
});

describe('a try a day later', () => {
  it('isn’t sent to a guest who answered or opened the invitation since — refunded', async () => {
    await call('whatsapp_queue', [inv, OWNER, [guest['דנה'], guest['יוסי']], PRICE, false]);
    const claimed = await call<{ id: string; guestName: string }[]>('whatsapp_claim', [inv, 5]);
    for (const [i, m] of claimed.entries()) {
      await call('whatsapp_result', [m.id, `wamid.r${i}`, null]);
      await call('whatsapp_status', [`wamid.r${i}`, 'failed', '131049 · held back']);
    }
    expect(await credits()).toBe(98);
    await call('whatsapp_rsvp_button', [guest['דנה'], 'yes', 'he']);
    await c.query(`update invitation_guests set opened_at = now() where id = $1`, [guest['יוסי']]);
    await c.query(
      `update whatsapp_messages set next_attempt_at = now() - interval '1 minute' where invitation_id = $1`,
      [inv],
    );
    expect(await call('whatsapp_claim', [inv, 5])).toEqual([]);
    const rows = (
      await c.query(`select status, error from whatsapp_messages where invitation_id = $1`, [inv])
    ).rows;
    expect(rows).toEqual([
      { status: 'failed', error: 'not_needed' },
      { status: 'failed', error: 'not_needed' },
    ]);
    expect(await credits()).toBe(100);
    // they have it: not listed as not reached
    const g = (
      await c.query(`select send_status, send_error from invitation_guests where id = any($1)`, [
        [guest['דנה'], guest['יוסי']],
      ])
    ).rows;
    expect(g).toEqual([
      { send_status: 'sent', send_error: null },
      { send_status: 'sent', send_error: null },
    ]);
  });

  it('starts its count of tries again (a rate limit on it isn’t its last)', async () => {
    await call('whatsapp_queue', [inv, OWNER, [guest['רותי']], PRICE, false]);
    const [m] = await call<{ id: string }[]>('whatsapp_claim', [inv, 5]);
    await c.query(`update whatsapp_messages set attempts = 3 where id = $1`, [m!.id]);
    await call('whatsapp_result', [m!.id, 'wamid.t1', null]);
    await call('whatsapp_status', ['wamid.t1', 'failed', '131049 · held back']);
    expect(
      (await c.query(`select attempts from whatsapp_messages where id = $1`, [m!.id])).rows[0].attempts,
    ).toBe(0);
  });
});

describe('a notice sent by hand', () => {
  it('is charged only for the guests it suits, and says what became of each', async () => {
    await call('whatsapp_rsvp_button', [guest['דנה'], 'no', 'he']);
    const q = await call<{ ok: boolean; queued: number; ids: string[]; skipped: Record<string, number> }>(
      'whatsapp_notice_queue',
      [inv, OWNER, [guest['דנה'], guest['יוסי'], guest['רותי']], PRICE, 'reminder', 'no_answer', null],
    );
    expect(q).toMatchObject({ ok: true, queued: 2, skipped: { audience: 1 } });
    expect(q.ids).toHaveLength(2);
    expect(await credits()).toBe(98);
    // all who were chosen answered: nobody, nothing charged (not "not enough credits")
    await c.query(`update accounts set message_credits = 0 where user_id = $1`, [OWNER]);
    expect(
      await call('whatsapp_notice_queue', [inv, OWNER, [guest['דנה']], PRICE, 'reminder', 'no_answer', null]),
    ).toMatchObject({ ok: false, code: 'nobody', skipped: { audience: 1 } });
    // one answers before it goes: left out when it goes, refunded, and counted as such
    await call('whatsapp_rsvp_button', [guest['יוסי'], 'yes', 'he']);
    const claimed = await call<{ id: string }[]>('whatsapp_notice_claim', [inv, 5]);
    expect(claimed).toHaveLength(1);
    await call('whatsapp_notice_result', [claimed[0]!.id, 'wamid.n1', null]);
    expect(await call('whatsapp_send_counts', [OWNER, q.ids])).toEqual({
      sent: 1,
      failed: 0,
      skipped: 1,
      pending: 0,
      waiting: 0,
    });
    // another owner sees nothing of it
    expect(await call('whatsapp_send_counts', ['00000000-0000-4000-8000-000000000001', q.ids])).toMatchObject(
      {
        sent: 0,
        skipped: 0,
      },
    );
  });
});

describe('the sequence’s follow-ups', () => {
  async function stageReminder() {
    const s = await call<{ stages: { id: string; key: string }[] }>('whatsapp_schedule_save', [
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
          sendAt: hoursAgo(0.1),
          enabled: true,
        },
      ]),
      true,
    ]);
    return s.stages[0]!.id;
  }

  it('keep 60 hours from the guest’s last marketing message (Meta holds back the next one)', async () => {
    await c.query(`update invitation_guests set send_status = 'delivered' where invitation_id = $1`, [inv]);
    // יוסי got the invitation an hour ago; דנה 59.5 hours ago (planned 60 hours apart, sent a little later)
    await call('whatsapp_queue', [inv, OWNER, [guest['יוסי'], guest['דנה']], PRICE, true]);
    const sent = await call<{ id: string; guestName: string }[]>('whatsapp_claim', [inv, 5]);
    for (const [i, m] of sent.entries()) await call('whatsapp_result', [m.id, `wamid.s${i}`, null]);
    await c.query(`update whatsapp_messages set created_at = $2, claimed_at = $2 where guest_id = $1`, [
      guest['יוסי'],
      hoursAgo(1),
    ]);
    await c.query(`update whatsapp_messages set created_at = $2, claimed_at = $2 where guest_id = $1`, [
      guest['דנה'],
      hoursAgo(59.5), // the previous stage started 60 hours ago; its message to her went half an hour in
    ]);
    const id = await stageReminder();
    expect(
      await call('whatsapp_stage_run', [id, ['invitation', 'reminder'], true, PRICE, false, true, null]),
    ).toMatchObject({ status: 'done', outcome: { queued: 3 } });
    const before = await credits();
    const claimed = await call<{ guestName: string }[]>('whatsapp_notice_claim', [inv, 5]);
    expect(claimed.map((x) => x.guestName).sort()).toEqual(['דנה', 'רותי']);
    const skipped = (
      await c.query(`select error from whatsapp_notices where status = 'skipped' and invitation_id = $1`, [
        inv,
      ])
    ).rows;
    expect(skipped).toEqual([{ error: 'spacing' }]);
    expect(await credits()).toBe(before + 1);
  });
});

describe('the schedule follows its event', () => {
  it('moves every stage still to come by as much as the event moved — no more, once', async () => {
    const base = Math.floor(Date.now() / 60_000) * 60_000;
    const at = (d: number) => new Date(base + d * 86_400_000).toISOString();
    const s = await call<{ stages: { key: string; sendAt: string }[] }>('whatsapp_schedule_save', [
      inv,
      OWNER,
      'basic',
      'active',
      JSON.stringify([
        {
          key: 'invitation',
          kind: 'invitation',
          message: 'invitation',
          audience: 'not_received',
          sendAt: at(2),
          enabled: true,
        },
        {
          key: 'event_reminder',
          kind: 'event_reminder',
          message: 'event_reminder',
          audience: 'attending',
          sendAt: at(9),
          enabled: true,
        },
      ]),
      true,
    ]);
    const start = at(10);
    await call('whatsapp_schedule_checked', [inv, start]);
    // nothing changed since: nothing to check
    expect(await call<unknown[]>('whatsapp_schedules_to_check', [10])).toEqual([]);
    await c.query(`update invitations set updated_at = now() + interval '1 second' where id = $1`, [inv]);
    const list = await call<{ invitationId: string; eventStart: string }[]>(
      'whatsapp_schedules_to_check',
      [10],
    );
    expect(list.map((x) => x.invitationId)).toEqual([inv]);
    // the event moved a week later
    expect(await call('whatsapp_schedule_shift', [inv, at(17)])).toBe(2);
    const moved = (
      await c.query(`select key, send_at from whatsapp_stages where invitation_id = $1 order by send_at`, [
        inv,
      ])
    ).rows;
    const before = Object.fromEntries(s.stages.map((x) => [x.key, Date.parse(x.sendAt)]));
    for (const r of moved) expect(new Date(r.send_at).getTime() - before[r.key]!).toBe(7 * 86_400_000);
    // the same start again: nothing moves
    expect(await call('whatsapp_schedule_shift', [inv, at(17)])).toBe(0);
  });
});

describe('the event moved earlier', () => {
  it('a stage now in the past goes soon; the marketing ones keep 60 hours; one now after the start can’t go', async () => {
    const base = Math.floor(Date.now() / 60_000) * 60_000;
    const at = (d: number) => new Date(base + d * 86_400_000).toISOString();
    await call('whatsapp_schedule_save', [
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
          sendAt: at(1),
          enabled: true,
        },
        {
          key: 'followup1',
          kind: 'followup',
          message: 'reminder',
          audience: 'unanswered',
          sendAt: at(4),
          enabled: true,
        },
        {
          key: 'followup2',
          kind: 'followup',
          message: 'reminder',
          audience: 'unanswered',
          sendAt: at(7),
          enabled: true,
        },
        {
          key: 'event_reminder',
          kind: 'event_reminder',
          message: 'event_reminder',
          audience: 'attending',
          sendAt: at(9.5),
          enabled: true,
        },
        {
          key: 'thanks',
          kind: 'thanks',
          message: 'thanks',
          audience: 'attending',
          sendAt: at(11),
          enabled: true,
        },
      ]),
      true,
    ]);
    await call('whatsapp_schedule_checked', [inv, at(10)]);
    // the event is now in 4.5 days: everything 5.5 days earlier
    await call('whatsapp_schedule_shift', [inv, at(4.5)]);
    const rows = Object.fromEntries(
      (
        await c.query(`select key, status, send_at, outcome from whatsapp_stages where invitation_id = $1`, [
          inv,
        ])
      ).rows.map((r) => [
        r.key,
        { status: r.status as string, at: new Date(r.send_at).getTime(), code: r.outcome?.code },
      ]),
    );
    // the invitation (now in the past): soon
    expect(rows.invitation!.status).toBe('scheduled');
    expect(rows.invitation!.at).toBeGreaterThan(Date.now());
    expect(rows.invitation!.at).toBeLessThan(Date.now() + 20 * 60_000);
    // the first follow-up: 60 hours after it
    expect(rows.followup1!.at - rows.invitation!.at).toBeGreaterThanOrEqual(60 * 3_600_000);
    // the second can no longer come before the event: it won't go, and says why
    expect(rows.followup2).toMatchObject({ status: 'failed', code: 'event_moved' });
    // the reminder and the thank-you moved with the event
    expect(rows.event_reminder!.status).toBe('scheduled');
    expect(rows.thanks!.at).toBe(Date.parse(at(5.5)));
  });

  it('with the night and Shabbat: spaced and checked by the time each actually goes', async () => {
    const { zonedTimeToUtc, addDaysISO } = await import('@/features/invitations/lib/dates');
    const { zonedParts } = await import('@/features/whatsapp/schedule');
    const TZ = 'Asia/Jerusalem';
    // a Thursday at least a week ahead
    let thu = addDaysISO(zonedParts(Date.now(), TZ).date, 7);
    while (zonedParts(zonedTimeToUtc(thu, '12:00', TZ).getTime(), TZ).weekday !== 4) thu = addDaysISO(thu, 1);
    const at = (days: number, time: string) =>
      zonedTimeToUtc(addDaysISO(thu, days), time as never, TZ).toISOString();
    await call('whatsapp_schedule_save', [
      inv,
      OWNER,
      'smart',
      'active',
      JSON.stringify([
        // Thursday 21:00, Sunday 11:00, Wednesday 10:00; the event on Wednesday 19:30
        {
          key: 'invitation',
          kind: 'invitation',
          message: 'invitation',
          audience: 'not_received',
          sendAt: at(0, '21:00'),
          enabled: true,
        },
        {
          key: 'followup1',
          kind: 'followup',
          message: 'reminder',
          audience: 'unanswered',
          sendAt: at(3, '11:00'),
          enabled: true,
        },
        {
          key: 'event_reminder',
          kind: 'event_reminder',
          message: 'event_reminder',
          audience: 'attending',
          sendAt: at(6, '10:00'),
          enabled: true,
        },
      ]),
      true,
    ]);
    await call('whatsapp_schedule_checked', [inv, at(6, '19:30')]);
    await c.query(`set badook.quiet_hours = 'on'`);
    try {
      // a day later: the invitation lands on Friday 21:00 (goes Saturday 20:30), the follow-up on Monday
      await call('whatsapp_schedule_shift', [inv, at(7, '19:30')]);
      const rows = Object.fromEntries(
        (
          await c.query(`select key, status, send_at from whatsapp_stages where invitation_id = $1`, [inv])
        ).rows.map((r) => [r.key, { status: r.status as string, at: new Date(r.send_at).toISOString() }]),
      );
      expect(rows.invitation!.at).toBe(at(2, '20:30'));
      expect(Date.parse(rows.followup1!.at) - Date.parse(rows.invitation!.at)).toBeGreaterThanOrEqual(
        60 * 3_600_000,
      );
      expect(rows.followup1!.status).toBe('scheduled');
      // the event now on the next morning, 08:00 (12.5 hours later): its reminder (22:30 the night before) would go at
      // 08:30, after the start — it can't go
      await call('whatsapp_schedule_shift', [
        inv,
        zonedTimeToUtc(addDaysISO(thu, 8), '08:00', TZ).toISOString(),
      ]);
      const r = (
        await c.query(
          `select status, outcome from whatsapp_stages where invitation_id = $1 and key = 'event_reminder'`,
          [inv],
        )
      ).rows[0];
      expect(r).toMatchObject({ status: 'failed', outcome: { code: 'event_moved' } });
    } finally {
      await c.query(`set badook.quiet_hours = 'off'`);
    }
  });

  it('a thank-you that can’t run yet waits', async () => {
    const s = await call<{ stages: { id: string }[] }>('whatsapp_schedule_save', [
      inv,
      OWNER,
      'smart',
      'active',
      JSON.stringify([
        {
          key: 'thanks',
          kind: 'thanks',
          message: 'thanks',
          audience: 'attending',
          sendAt: hoursAgo(0.1),
          enabled: true,
        },
      ]),
      true,
    ]);
    const later = new Date(Date.now() + 5 * 3_600_000).toISOString();
    await call('whatsapp_stage_defer', [s.stages[0]!.id, later]);
    const r = (await c.query(`select status, send_at from whatsapp_stages where id = $1`, [s.stages[0]!.id]))
      .rows[0];
    expect(r.status).toBe('scheduled');
    expect(new Date(r.send_at).toISOString()).toBe(later);
  });
});

describe('a guest’s message', () => {
  it('is handled again until marked done — but a copy that comes while it’s handled waits', async () => {
    const r = ['wamid.g1', '+972505555551', 'button', 'כן', 'rsvp:yes:tokenHardenDana001', null];
    expect(await call('whatsapp_inbound_record', r)).toMatchObject({ new: true });
    // Meta sends it again while the first is still being handled: left alone (busy: not marked done)
    expect(await call('whatsapp_inbound_record', r)).toMatchObject({ new: false, busy: true });
    // the handling failed and let it go: the next delivery handles it
    await call('whatsapp_inbound_release', ['wamid.g1']);
    expect(await call('whatsapp_inbound_record', r)).toMatchObject({ new: true, retry: true });
    expect(await call('whatsapp_inbound_record', r)).toMatchObject({ new: false });
    // one that died mid-way (no release) is taken again after two minutes
    await c.query(`update whatsapp_inbound set processing_at = now() - interval '3 minutes'`);
    expect(await call('whatsapp_inbound_record', r)).toMatchObject({ new: true, retry: true });
    await call('whatsapp_inbound_done', ['wamid.g1']);
    await c.query(`update whatsapp_inbound set processing_at = now() - interval '3 minutes'`);
    expect(await call('whatsapp_inbound_record', r)).toMatchObject({ new: false, busy: false });
  });

  it('one that keeps failing is let go after five tries (no reply repeated for days)', async () => {
    const r = ['wamid.g2', '+972505555552', 'text', 'שלום', null, null];
    expect(await call('whatsapp_inbound_record', r)).toMatchObject({ new: true });
    for (let i = 2; i <= 5; i++) {
      await call('whatsapp_inbound_release', ['wamid.g2']);
      expect(await call('whatsapp_inbound_record', r), `try ${i}`).toMatchObject({ new: true });
    }
    await call('whatsapp_inbound_release', ['wamid.g2']);
    expect(await call('whatsapp_inbound_record', r)).toMatchObject({ new: false });
    expect(await call('whatsapp_inbound_record', r)).toMatchObject({ new: false });
  });
});

describe('statuses before our record', () => {
  it('are kept a while and given back to be applied', async () => {
    await call('whatsapp_status_orphan_add', ['wamid.early', 'failed', '131026 · not on WhatsApp']);
    expect(await call('whatsapp_status_orphans_take', [10])).toEqual([]); // 20 seconds first
    await c.query(`update whatsapp_status_orphans set created_at = now() - interval '1 minute'`);
    const [o] = await call<{ id: number; waId: string; status: string }[]>(
      'whatsapp_status_orphans_take',
      [10],
    );
    expect(o).toMatchObject({ waId: 'wamid.early', status: 'failed' });
    // tried a minute ago: not again yet
    await call('whatsapp_status_orphan_add', ['wamid.again', 'failed', null]);
    await c.query(
      `update whatsapp_status_orphans set created_at = now() - interval '1 minute' where wa_message_id = 'wamid.again'`,
    );
    expect((await call<unknown[]>('whatsapp_status_orphans_take', [10])).length).toBe(1);
    expect(await call('whatsapp_status_orphans_take', [10])).toEqual([]);
    await c.query(`delete from whatsapp_status_orphans where wa_message_id = 'wamid.again'`);
    await call('whatsapp_status_orphan_done', [o!.id]);
    expect(await call('whatsapp_status_orphans_take', [10])).toEqual([]);
    // old ones go
    await call('whatsapp_status_orphan_add', ['wamid.old', 'read', null]);
    await c.query(`update whatsapp_status_orphans set created_at = now() - interval '1 hour'`);
    expect(await call('whatsapp_status_orphans_take', [10])).toEqual([]);
    expect((await c.query(`select count(*)::int as n from whatsapp_status_orphans`)).rows[0].n).toBe(0);
  });

  it('a status for one of ours that changes nothing still says it’s ours (not kept)', async () => {
    await call('whatsapp_queue', [inv, OWNER, [guest['דנה']], PRICE, false]);
    const [m] = await call<{ id: string }[]>('whatsapp_claim', [inv, 5]);
    await call('whatsapp_result', [m!.id, 'wamid.ours', null]);
    expect(await call('whatsapp_status', ['wamid.ours', 'read', null])).toBe(true);
    expect(await call('whatsapp_status', ['wamid.ours', 'delivered', null])).toBe(true);
    expect(await call('whatsapp_status', ['wamid.not-ours', 'read', null])).toBe(false);
  });
});

describe('answers', () => {
  it('an old tap delivered again after a newer answer changes nothing', async () => {
    const before = new Date(Date.now() - 3_600_000).toISOString();
    await call('whatsapp_rsvp_button', [guest['יוסי'], 'no', 'he', null]);
    expect(await call('whatsapp_rsvp_button', [guest['יוסי'], 'yes', 'he', before])).toMatchObject({
      ok: true,
      stale: true,
      attending: false,
    });
    const row = (await c.query(`select attending from rsvp_responses where guest_id = $1`, [guest['יוסי']]))
      .rows;
    expect(row).toEqual([{ attending: false }]);
    // a quick correction: "yes" then "no" a second later, the "yes" handled after the "no" — the
    // "no" stands
    const t = Date.now();
    await call('whatsapp_rsvp_button', [guest['רותי'], 'no', 'he', new Date(t - 1000).toISOString()]);
    expect(
      await call('whatsapp_rsvp_button', [guest['רותי'], 'yes', 'he', new Date(t - 3000).toISOString()]),
    ).toMatchObject({
      stale: true,
    });
    // and the other order: "yes" handled first, the "no" a second later counts
    await call('whatsapp_rsvp_button', [guest['דנה'], 'yes', 'he', new Date(t - 3000).toISOString()]);
    expect(
      await call('whatsapp_rsvp_button', [guest['דנה'], 'no', 'he', new Date(t - 1000).toISOString()]),
    ).toMatchObject({
      attending: false,
    });
    // a tap newer than the answer counts
    expect(
      await call('whatsapp_rsvp_button', [
        guest['יוסי'],
        'yes',
        'he',
        new Date(Date.now() + 1000).toISOString(),
      ]),
    ).toMatchObject({ ok: true, attending: true });
  });

  it('a "yes" keeps the adults and children the guest gave, and says so', async () => {
    await c.query(
      `insert into rsvp_responses (invitation_id, attending, locale, primary_name, adults_count, children_count,
         answers, edit_token_hash, guest_id, source)
       values ($1, true, 'he', 'דנה', 2, 1, '{}', 'h1', $2, 'guest')`,
      [inv, guest['דנה']],
    );
    expect(await call('whatsapp_rsvp_button', [guest['דנה'], 'yes', 'he'])).toMatchObject({
      attending: true,
      count: 3,
      adults: 2,
      children: 1,
    });
  });

  it('"not sure yet" is cleared by any answer (the form, the hosts)', async () => {
    await call('whatsapp_rsvp_button', [guest['רותי'], 'maybe', 'he']);
    expect(
      (await c.query(`select rsvp_maybe_at from invitation_guests where id = $1`, [guest['רותי']])).rows[0]
        .rsvp_maybe_at,
    ).not.toBeNull();
    await c.query(
      `insert into rsvp_responses (invitation_id, attending, locale, primary_name, adults_count, children_count,
         answers, edit_token_hash, guest_id, source)
       values ($1, false, 'he', 'רותי', 0, 0, '{}', 'h2', $2, 'host')`,
      [inv, guest['רותי']],
    );
    expect(
      (await c.query(`select rsvp_maybe_at from invitation_guests where id = $1`, [guest['רותי']])).rows[0]
        .rsvp_maybe_at,
    ).toBeNull();
  });

  it('the personal link knows the guest’s answer, however it was given', async () => {
    expect(await call('guest_open', ['wa-hard', 'tokenHardenYosi001'])).toMatchObject({ answer: null });
    await call('whatsapp_rsvp_button', [guest['יוסי'], 'yes', 'he']);
    expect(await call('guest_open', ['wa-hard', 'tokenHardenYosi001'])).toMatchObject({
      name: 'יוסי',
      answer: { attending: true, adults: 1, children: 0 },
    });
  });
});

describe('privileges', () => {
  it('none of the new functions or tables are reachable with the public keys', async () => {
    for (const role of ['anon', 'authenticated']) {
      const r = await c.query(
        `select has_function_privilege($1, 'public.whatsapp_quiet_until(timestamptz, text)', 'execute') as q,
                has_function_privilege($1, 'public.whatsapp_send_counts(uuid, uuid[])', 'execute') as s,
                has_function_privilege($1, 'public.whatsapp_schedule_shift(uuid, timestamptz)', 'execute') as h,
                has_function_privilege($1, 'public.whatsapp_status_orphan_add(text, text, text)', 'execute') as o,
                has_function_privilege($1, 'public.guest_open(text, text)', 'execute') as g,
                has_table_privilege($1, 'public.whatsapp_status_orphans', 'select') as t`,
        [role],
      );
      expect(r.rows[0]).toEqual({ q: false, s: false, h: false, o: false, g: false, t: false });
    }
  });
});
