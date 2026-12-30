import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, createTestDatabase } from './harness';

// The package for one event (supabase/migrations/*_event_passes.sql): given once for a paid purchase, in
// force until 30 days after its event, and taken back when it is refunded.

let db: { url: string; drop: () => Promise<void> };
let c: Client;

const rpc = async <T = Record<string, unknown>>(fn: string, args: unknown[]): Promise<T> =>
  (await c.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const uuid = async () => (await c.query('select gen_random_uuid() as id')).rows[0].id as string;
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
/** The last day it is open (its end is the midnight after). */
const lastDay = (until: string) =>
  new Date(Date.parse(until) - 1).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });

async function user() {
  const id = await uuid();
  await c.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@x.test`]);
  await rpc('account_get', [id]);
  return id;
}
async function event(owner: string, date: string | null = day(60), type = 'wedding', status = 'draft') {
  const id = await uuid();
  await c.query(
    `insert into public.invitations (id, owner_id, template_id, slug, event_type, draft, status)
     values ($1, $2, (select id from public.invitation_templates limit 1), $3, $4, $5, $6)`,
    [id, owner, `p-${id.slice(0, 13)}`, type, JSON.stringify(date ? { event: { date } } : {}), status],
  );
  return id;
}
const move = (id: string, date: string) =>
  c.query(
    `update public.invitations set draft = jsonb_set(draft, '{event,date}', to_jsonb($2::text)) where id = $1`,
    [id, date],
  );
const checkout = (owner: string, inv: string) =>
  rpc<string | null>('event_pass_checkout', [owner, inv, 99, 'test']);
const settle = (id: string, status = 'paid', credits = 300) =>
  rpc<{ settled: boolean; invitationId?: string | null; duplicate?: boolean }>('checkout_complete', [
    id,
    status,
    `ev:${id}`,
    {},
    credits,
    {},
  ]);
async function bought(date: string | null = day(60)) {
  const me = await user();
  const inv = await event(me, date);
  const id = (await checkout(me, inv))!;
  await settle(id);
  return { me, inv, id };
}
const passOf = async (inv: string) =>
  (await rpc<{ pass: { until: string } | null }>('invitation_features', [inv])).pass;
const account = (me: string) =>
  rpc<{ plan: string; credits: number; activeInvitations: number; eventPasses: number }>('account_get', [me]);
const listed = async (me: string) => {
  const r = await rpc<{ events: { id: string }[]; passes: { id: string }[] }>('event_passes_of', [me]);
  return { events: r.events.map((e) => e.id), passes: r.passes.map((e) => e.id) };
};

beforeAll(async () => {
  db = await createTestDatabase();
  c = new Client({ connectionString: db.url });
  await c.connect();
});
afterAll(async () => {
  await c?.end();
  await db?.drop();
});

describe('buying', () => {
  it('opens for its event and adds the messages, once however often the notice comes', async () => {
    const me = await user();
    const inv = await event(me);
    const other = await event(me);
    const id = (await checkout(me, inv))!;
    expect(await passOf(inv)).toBeNull();
    expect(await settle(id)).toMatchObject({ settled: true, invitationId: inv, duplicate: false });
    expect(await settle(id)).toEqual({ settled: false });
    expect(lastDay((await passOf(inv))!.until)).toBe(day(90));
    expect(await passOf(other)).toBeNull();
    // the account itself stays on Free
    expect(await account(me)).toMatchObject({
      plan: 'free',
      credits: 300,
      activeInvitations: 2,
      eventPasses: 1,
    });
    expect(await listed(me)).toEqual({ events: [other], passes: [inv] });
  });

  it('gives nothing for a payment that failed or was left', async () => {
    const me = await user();
    const inv = await event(me);
    for (const status of ['failed', 'canceled']) await settle((await checkout(me, inv))!, status, 0);
    expect(await passOf(inv)).toBeNull();
    expect((await account(me)).credits).toBe(0);
  });

  it('is only for one’s own events: not archived, over, a save-the-date, or too far ahead to be covered', async () => {
    const me = await user();
    const today = await event(me, day(0));
    const undated = await event(me, null);
    await event(me, day(-1));
    await event(me, day(60), 'save_the_date');
    await event(me, day(60), 'wedding', 'archived');
    await event(me, day(560));
    expect((await listed(me)).events.sort()).toEqual([today, undated].sort());
    expect(await checkout(await user(), today)).toBeNull();
  });

  it('says so when the same event was paid for twice, or was deleted meanwhile', async () => {
    const me = await user();
    const inv = await event(me);
    const [a, b] = [(await checkout(me, inv))!, (await checkout(me, inv))!];
    expect(await settle(a)).toMatchObject({ duplicate: false });
    expect(await settle(b)).toMatchObject({ settled: true, duplicate: true });
    const gone = await event(me);
    const d = (await checkout(me, gone))!;
    await c.query('delete from public.invitations where id = $1', [gone]);
    expect(await settle(d)).toMatchObject({ settled: true, invitationId: null });
  });

  it('a plan is still bought as before', async () => {
    const me = await user();
    const id = await rpc<string>('checkout_create', [me, 'pro', 49, 'test']);
    await rpc('checkout_complete', [id, 'paid', `ev:${id}`, { plan: 'pro' }, 50, {}]);
    expect(await account(me)).toMatchObject({ plan: 'pro', credits: 50, eventPasses: 0 });
  });
});

describe('the end', () => {
  it('moves with a postponed event, and never past 18 months from the purchase', async () => {
    const { inv } = await bought(day(30));
    await move(inv, day(200));
    expect(lastDay((await passOf(inv))!.until)).toBe(day(230));
    await move(inv, day(900));
    const days = (Date.parse((await passOf(inv))!.until) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(540);
    expect(days).toBeLessThan(555);
  });

  it('an event with no date has 18 months, and a proper date sets it', async () => {
    const { inv } = await bought(null);
    expect((Date.parse((await passOf(inv))!.until) - Date.now()) / 86_400_000).toBeGreaterThan(540);
    await c.query(`update public.invitations set draft = $2 where id = $1`, [
      inv,
      JSON.stringify({ event: { date: day(10) } }),
    ]);
    expect(lastDay((await passOf(inv))!.until)).toBe(day(40));
  });

  it('stays where it was once the event has been, whatever date it is given', async () => {
    const { me, inv, id } = await bought(day(-10));
    // (bought before the event)
    await c.query(
      `update public.event_passes set bought_at = now() - interval '40 days' where checkout_id = $1`,
      [id],
    );
    const until = (await passOf(inv))!.until;
    expect(lastDay(until)).toBe(day(20));
    await move(inv, day(300));
    await move(inv, day(400));
    expect((await passOf(inv))!.until).toBe(until);
    // after it: the event has nothing, and another can be bought for the new date
    await c.query(`update public.event_passes set locked_until = now() where checkout_id = $1`, [id]);
    expect(await passOf(inv)).toBeNull();
    expect(await account(me)).toMatchObject({ eventPasses: 0, credits: 300 });
    expect((await listed(me)).events).toEqual([inv]);
  });

  it('a refund ends it and takes back what is left of its messages, once', async () => {
    const { me, inv, id } = await bought();
    await c.query('update public.accounts set message_credits = 120 where user_id = $1', [me]);
    expect(await rpc('event_pass_revoke', [id])).toBe(true);
    expect(await rpc('event_pass_revoke', [id])).toBe(false);
    expect(await passOf(inv)).toBeNull();
    expect(await account(me)).toMatchObject({ credits: 0, eventPasses: 0 });
    const more = await bought();
    await c.query('update public.accounts set message_credits = 500 where user_id = $1', [more.me]);
    await rpc('event_pass_revoke', [more.id]);
    expect((await account(more.me)).credits).toBe(200);
  });

  it('an archived event makes no room for another, and one handed to another host takes no package along', async () => {
    const { me, inv } = await bought();
    await c.query(`update public.invitations set status = 'archived' where id = $1`, [inv]);
    expect((await account(me)).eventPasses).toBe(0);
    const b = await bought();
    await c.query('update public.invitations set owner_id = $2 where id = $1', [b.inv, await user()]);
    expect(await passOf(b.inv)).toBeNull();
  });
});

it('only the server reaches the packages', async () => {
  const { me, inv } = await bought();
  for (const role of ['anon', 'authenticated'] as const) {
    for (const sql of [
      'select * from public.event_passes',
      `select public.event_passes_of('${me}')`,
      `select public.event_pass_checkout('${me}', '${inv}', 1, 'test')`,
      `select public.event_pass_revoke('${inv}')`,
    ])
      await expect(as(c, role, null, () => c.query(sql))).rejects.toThrow(/permission denied/);
  }
  const r = await as(c, 'service_role', null, () => c.query('select public.event_passes_of($1) as r', [me]));
  expect(r.rows[0].r.passes).toHaveLength(1);
});
