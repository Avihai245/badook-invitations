import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDaysISO } from '@/features/invitations/lib/dates';
import { defaultStages, PRESETS, stageInstant, zonedParts, type Preset } from '@/features/whatsapp/schedule';
import { createTestDatabase } from './harness';

// Every package (basic 2 stages, advanced 4, smart 6, premium 8) run end to end on the database, as the
// clock would run it: the suggested timeline is saved, each stage runs when it's due, its messages go
// out, the guests answer between stages, and the time between stages passes. Each stage reaches exactly
// the guests it is for at that moment (an oracle computes them), each is charged once, refunds come
// back, nothing is sent twice, and the sequence ends done.

const OWNER = '7a7a7a7a-7a7a-4a7a-8a7a-7a7a7a7a7a71';
const PRICE = 0.0353;
const TZ = 'Asia/Jerusalem';
const APPROVED = ['invitation', 'reminder', 'event_reminder', 'event_update', 'thanks', 'album'];

let db: { url: string; drop: () => Promise<void> };
let c: Client;
let inv: string;
const guest: Record<string, string> = {};
const NAMES = ['דנה', 'יוסי', 'רותי', 'משה'];

async function call<T = unknown>(fn: string, args: unknown[]): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  return (await c.query(`select public.${fn}(${params}) as r`, args)).rows[0].r;
}
const credits = async () =>
  (await c.query(`select message_credits from accounts where user_id = $1`, [OWNER])).rows[0]
    .message_credits as number;

beforeAll(async () => {
  db = await createTestDatabase();
  c = new Client({ connectionString: db.url });
  await c.connect();
  await c.query(`insert into auth.users (id, email) values ($1, 'wa-presets@example.com')`, [OWNER]);
  const doc = (await c.query(`select draft from invitations where slug = 'noa-and-itay'`)).rows[0].draft;
  inv = (
    await call<{ id: string }>('create_invitation', [OWNER, 'sahar-bordeaux', 'wedding', 'wa-presets', doc])
  ).id;
  await c.query(
    `update invitations set status = 'published', published_at = now(), published = draft where id = $1`,
    [inv],
  );
  await call('account_get', [OWNER]);
  const rows = NAMES.map((name, i) => ({
    name,
    phone: `+97250666666${i}`,
    token: `tokenPreset${i}abcdefg`,
    partySize: 2,
    email: null,
    group: null,
  }));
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
  await c.query(`delete from rsvp_responses where invitation_id = $1`, [inv]);
  await c.query(
    `update invitation_guests set send_status = 'none', send_channel = null, sent_at = null, opened_at = null,
       send_error = null, rsvp_maybe_at = null where invitation_id = $1`,
    [inv],
  );
  await c.query(`update accounts set message_credits = 100 where user_id = $1`, [OWNER]);
});

type Answer = 'yes' | 'no' | 'maybe';
// who answers what, after which stage: דנה is coming after the invitation, רותי isn't after the first
// follow-up, משה isn't sure after the invitation (still asked), יוסי never answers
const ANSWERS: Record<string, [string, Answer][]> = {
  invitation: [
    ['דנה', 'yes'],
    ['משה', 'maybe'],
  ],
  followup1: [['רותי', 'no']],
  followup2: [['משה', 'yes']],
};

interface Sim {
  got: Map<string, string[]>; // stage key → guests
  answered: Map<string, Answer>;
  invited: Set<string>;
  lastMarketing: Map<string, number>; // guest → simulated time
}

/** The guests a stage is for, right now (the oracle). */
function expected(sim: Sim, message: string, audience: string, at: number): string[] {
  const att = (n: string) => sim.answered.get(n) === 'yes';
  const ans = (n: string) => sim.answered.get(n) === 'yes' || sim.answered.get(n) === 'no';
  const who = NAMES.filter((n) => {
    switch (audience) {
      case 'not_received':
        return !sim.invited.has(n);
      case 'unanswered':
        return sim.invited.has(n) && !ans(n);
      case 'no_answer':
        return !ans(n);
      case 'attending':
        return att(n);
      case 'all':
        return true;
      default:
        throw new Error(audience);
    }
  });
  // (the suggested timeline keeps the server's 60 hours itself: nobody is left out for spacing — checked
  // below, not assumed here)
  void message;
  void at;
  return who.sort();
}

async function runPreset(preset: Preset) {
  const now = Date.now();
  const today = zonedParts(now, TZ).date;
  const eventDate = addDaysISO(today, 30);
  const { stages } = defaultStages(preset, {
    today,
    now: zonedParts(now, TZ).time,
    eventDate,
    startTime: '19:30',
    rsvpDeadline: null,
    album: false,
    shabbat: true,
  });
  const saved = await call<{ stages: { id: string; key: string; sendAt: string; enabled: boolean }[] }>(
    'whatsapp_schedule_save',
    [
      inv,
      OWNER,
      preset,
      'active',
      JSON.stringify(
        stages.map((s) => ({
          key: s.key,
          kind: s.kind,
          message: s.message,
          audience: s.audience,
          label: s.label,
          sendAt: new Date(stageInstant(s, TZ)).toISOString(),
          enabled: s.enabled,
        })),
      ),
      true,
    ],
  );
  const order = saved.stages
    .filter((s) => s.enabled)
    .sort((a, b) => Date.parse(a.sendAt) - Date.parse(b.sendAt));
  const draft = Object.fromEntries(stages.map((s) => [s.key, s]));
  const sim: Sim = { got: new Map(), answered: new Map(), invited: new Set(), lastMarketing: new Map() };
  const startCredits = await credits();
  let charged = 0;
  let prev = Date.parse(order[0]!.sendAt);

  for (const st of order) {
    const at = Date.parse(st.sendAt);
    // the time since the last stage passes: everything sent so far is that much older
    const gap = `${Math.round((at - prev) / 1000)} seconds`;
    await c.query(
      `update whatsapp_messages set created_at = created_at - $2::interval, claimed_at = claimed_at - $2::interval where invitation_id = $1`,
      [inv, gap],
    );
    await c.query(
      `update whatsapp_notices set created_at = created_at - $2::interval, claimed_at = claimed_at - $2::interval where invitation_id = $1`,
      [inv, gap],
    );
    prev = at;
    // not due before its time
    expect((await call<{ id: string }[]>('whatsapp_stages_due', [50])).map((d) => d.id)).not.toContain(st.id);
    await c.query(`update whatsapp_stages set send_at = now() - interval '1 minute' where id = $1`, [st.id]);
    expect((await call<{ id: string }[]>('whatsapp_stages_due', [50])).map((d) => d.id)).toContain(st.id);

    const d = draft[st.key]!;
    const want = expected(sim, d.message, d.audience, at);
    const before = await credits();
    const r = await call<{ status: string; outcome: Record<string, unknown> }>('whatsapp_stage_run', [
      st.id,
      APPROVED,
      false,
      PRICE,
      false,
      true,
      null,
    ]);
    if (want.length === 0) {
      expect(r, `${preset}/${st.key}`).toMatchObject({ status: 'done' });
    } else expect(r, `${preset}/${st.key}`).toMatchObject({ status: 'done', outcome: { ok: true } });
    // the messages go out
    for (const m of await call<{ id: string }[]>('whatsapp_claim', [inv, 50]))
      await call('whatsapp_result', [m.id, `wamid.${preset}.${st.key}.${m.id}`, null]);
    for (const m of await call<{ id: string }[]>('whatsapp_notice_claim', [inv, 50]))
      await call('whatsapp_notice_result', [m.id, `wamid.${preset}.${st.key}.${m.id}`, null]);
    const sent = (
      await c.query(
        `select g.name from (
           select guest_id from whatsapp_messages where stage_id = $1 and status = 'sent'
           union all
           select guest_id from whatsapp_notices where stage_id = $1 and status = 'sent') x
         join invitation_guests g on g.id = x.guest_id order by g.name`,
        [st.id],
      )
    ).rows.map((x) => x.name as string);
    expect(sent.sort(), `${preset}/${st.key} (${d.message} → ${d.audience})`).toEqual(want);
    // charged for who got it, no more (refunds back)
    expect(before - (await credits()), `${preset}/${st.key} charge`).toBe(want.length);
    charged += want.length;
    sim.got.set(st.key, sent);
    for (const n of sent) {
      if (d.message === 'invitation') sim.invited.add(n);
      if (d.message === 'invitation' || d.message === 'reminder') sim.lastMarketing.set(n, at);
    }
    // the guests answer
    for (const [n, a] of ANSWERS[st.key] ?? []) {
      if (!sim.invited.has(n)) continue;
      await call('whatsapp_rsvp_button', [guest[n], a, 'he']);
      sim.answered.set(n, a);
    }
    // the stage is done, and doesn't run again
    const row = (await c.query(`select status from whatsapp_stages where id = $1`, [st.id])).rows[0];
    expect(row.status).toBe('done');
    expect((await call<{ id: string }[]>('whatsapp_stages_due', [50])).map((x) => x.id)).not.toContain(st.id);
  }
  expect(startCredits - (await credits())).toBe(charged);
  // the suggested timeline never runs into the server's 60-hour spacing
  const spaced = await c.query(
    `select count(*)::int as n from whatsapp_notices where invitation_id = $1 and error = 'spacing'`,
    [inv],
  );
  expect(spaced.rows[0].n, `${preset}: left out for spacing`).toBe(0);
  // nobody got the same stage twice, nor the invitation twice
  const dup = await c.query(
    `select guest_id, coalesce(stage_id::text, template) k, count(*) from (
       select guest_id, stage_id, 'invitation' template from whatsapp_messages where invitation_id = $1
       union all select guest_id, stage_id, template from whatsapp_notices where invitation_id = $1 and status = 'sent') x
     group by 1, 2 having count(*) > 1`,
    [inv],
  );
  expect(dup.rows).toEqual([]);
  return { sim, order: order.map((s) => s.key) };
}

describe('every package, end to end', () => {
  it('basic: the invitation to everyone, the reminder to who’s coming', async () => {
    const { sim, order } = await runPreset('basic');
    expect(order).toEqual(['invitation', 'event_reminder']);
    expect(sim.got.get('invitation')).toEqual([...NAMES].sort());
    expect(sim.got.get('event_reminder')).toEqual(['דנה']);
  });

  it('advanced: two follow-ups only to who hasn’t answered', async () => {
    const { sim, order } = await runPreset('advanced');
    expect(order).toEqual(['invitation', 'followup1', 'followup2', 'event_reminder']);
    expect(sim.got.get('followup1')).toEqual(['יוסי', 'משה', 'רותי'].sort());
    expect(sim.got.get('followup2')).toEqual(['יוסי', 'משה'].sort());
    expect(sim.got.get('event_reminder')).toEqual(['דנה', 'משה'].sort());
  });

  it('smart: a last call, and the thank-you after the event', async () => {
    const { sim, order } = await runPreset('smart');
    expect(order).toEqual(['invitation', 'followup1', 'followup2', 'followup3', 'event_reminder', 'thanks']);
    expect(sim.got.get('followup3')).toEqual(['יוסי']);
    expect(sim.got.get('thanks')).toEqual(['דנה', 'משה'].sort());
  });

  it('premium: and the two messages of the hosts’ own', async () => {
    const { sim, order } = await runPreset('premium');
    expect(order).toHaveLength(8);
    // the early reminder to who's coming; the last call to who still hasn't answered
    expect(sim.got.get('custom1')).toEqual(['דנה', 'משה'].sort());
    expect(sim.got.get('custom2')).toEqual(['יוסי']);
  });

  it('every package’s stages say done, and the sequence reports what each did', async () => {
    for (const p of PRESETS) {
      await c.query(`delete from whatsapp_schedules where invitation_id = $1`, [inv]);
      await c.query(`delete from whatsapp_notices where invitation_id = $1`, [inv]);
      await c.query(`delete from whatsapp_messages where invitation_id = $1`, [inv]);
      await c.query(`delete from rsvp_responses where invitation_id = $1`, [inv]);
      await c.query(
        `update invitation_guests set send_status = 'none', sent_at = null, rsvp_maybe_at = null where invitation_id = $1`,
        [inv],
      );
      await runPreset(p);
      const left = await c.query(
        `select key, status from whatsapp_stages where invitation_id = $1 and enabled and status <> 'done'`,
        [inv],
      );
      expect(left.rows, p).toEqual([]);
    }
  });
});
