import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { as, createTestDatabase } from './harness';

// The venue's gift (supabase/migrations/*_event_gifts.sql): one for each deal, taken once, for one event.

const SOURCE = 'partner:badook-events';
let db: { url: string; drop: () => Promise<void> };
let c: Client;
let deal = 0;

const rpc = async <T = Record<string, unknown>>(fn: string, args: unknown[]): Promise<T> =>
  (await c.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const uuid = async () => (await c.query('select gen_random_uuid() as id')).rows[0].id as string;
const token = () => randomBytes(24).toString('base64url');
async function user() {
  const id = await uuid();
  await c.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@x.test`]);
  return id;
}
async function event(owner: string, date: string | null = null, type = 'wedding', status = 'draft') {
  const id = await uuid();
  await c.query(
    `insert into public.invitations (id, owner_id, template_id, slug, event_type, draft, status)
     values ($1, $2, (select id from public.invitation_templates limit 1), $3, $4, $5, $6)`,
    [id, owner, `g-${id.slice(0, 13)}`, type, JSON.stringify(date ? { event: { date } } : {}), status],
  );
  return id;
}
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
const open = (id: string, t = token(), venue = 'v1', date: string | null = null) =>
  rpc<{ created: boolean; token: string; claimed: boolean } | null>('event_gift_open', [
    SOURCE,
    id,
    venue,
    t,
    date,
    null,
  ]);
const newGift = async () => (await open(`deal-${++deal}`))!.token;
const claim = (t: string, u: string, inv: string | null = null) =>
  rpc<{ ok: boolean; code?: string; invitationId?: string | null }>('event_gift_claim', [t, u, inv]);
const giftOf = async (inv: string) =>
  (await rpc<{ gift: { venue: string; until: string } | null }>('invitation_features', [inv])).gift;

beforeAll(async () => {
  db = await createTestDatabase();
  c = new Client({ connectionString: db.url });
  await c.connect();
  await c.query(
    `insert into public.partner_venues (source, external_id, name) values ($1, 'v1', 'גן האירועים'), ($1, 'v2', 'אולם אחר')`,
    [SOURCE],
  );
});
afterAll(async () => {
  await c?.end();
  await db?.drop();
});

describe('opening', () => {
  it('one gift for each deal: the same link again, whoever asks', async () => {
    const first = (await open('same'))!;
    expect(first).toMatchObject({ created: true, claimed: false });
    expect(await open('same')).toMatchObject({ created: false, token: first.token });
    // another venue doesn't get it, and an unknown venue opens nothing
    expect(await open('same', token(), 'v2')).toBeNull();
    expect(await open('x', token(), 'nope')).toBeNull();
  });

  it('the link stays open 18 months, or until after a later event (three years at most)', async () => {
    await open('no-date');
    await open('late', token(), 'v1', day(900));
    await open('absurd', token(), 'v1', '2999-01-01');
    const { rows } = await c.query(
      `select external_id as id, extract(day from claim_until - now())::int as days
       from public.event_gifts where external_id in ('no-date', 'late', 'absurd')`,
    );
    const days = Object.fromEntries(rows.map((r) => [r.id, r.days]));
    expect(days['no-date']).toBeGreaterThan(540);
    expect(days['no-date']).toBeLessThan(555);
    expect(days['late']).toBeGreaterThan(925);
    expect(days['absurd']).toBeLessThan(1130);
  });

  it('only the server reaches the gifts', async () => {
    for (const role of ['anon', 'authenticated'] as const) {
      await expect(as(c, role, null, () => c.query('select * from public.event_gifts'))).rejects.toThrow(
        /permission denied/,
      );
      await expect(
        as(c, role, null, () => c.query(`select public.event_gift_claim('x', null, null)`)),
      ).rejects.toThrow(/permission denied/);
    }
    // the app's own role can take one
    const t = await newGift();
    const u = await user();
    const r = await as(
      c,
      'service_role',
      null,
      async () => (await c.query('select public.event_gift_claim($1, $2, null) as r', [t, u])).rows[0].r,
    );
    expect(r.ok).toBe(true);
  });
});

describe('taking', () => {
  let me: string;
  let gift: string;
  beforeEach(async () => {
    me = await user();
    gift = await newGift();
  });

  it('for an event they have: in force until 30 days after it', async () => {
    const inv = await event(me, day(60));
    expect(await rpc('event_gift_view', [gift, null])).toMatchObject({
      venue: 'גן האירועים',
      status: 'open',
    });
    expect(await claim(gift, me, inv)).toEqual({ ok: true, invitationId: inv });
    const g = (await giftOf(inv))!;
    expect(g.venue).toBe('גן האירועים');
    expect(
      new Date(Date.parse(g.until) - 1).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' }),
    ).toBe(day(90));
    expect(await rpc('event_gift_view', [gift, me])).toMatchObject({ status: 'mine', invitationId: inv });
    // it stays on that event
    const other = await event(me, day(60));
    expect(await claim(gift, me, other)).toEqual({ ok: true, invitationId: inv });
    expect(await giftOf(other)).toBeNull();
  });

  it('for the next event they create — a save-the-date is not it', async () => {
    expect(await claim(gift, me)).toEqual({ ok: true, invitationId: null });
    const save = await event(me, day(60), 'save_the_date');
    const first = await event(me, day(60));
    const second = await event(me, day(60));
    expect(await giftOf(save)).toBeNull();
    expect(await giftOf(first)).not.toBeNull();
    expect(await giftOf(second)).toBeNull();
  });

  it('once: nobody else can take it, and they learn nothing of whose it is', async () => {
    await claim(gift, me);
    const other = await user();
    expect(await claim(gift, other)).toEqual({ ok: false, code: 'taken' });
    expect(await rpc('event_gift_view', [gift, other])).toMatchObject({
      status: 'taken',
      invitationId: null,
    });
    // still once after the account that took it is gone
    await c.query('delete from auth.users where id = $1', [me]);
    expect(await claim(gift, other)).toEqual({ ok: false, code: 'taken' });
  });

  it('never for someone else’s event, an archived one, or one that has a gift', async () => {
    const theirs = await event(await user(), day(60));
    const archived = await event(me, day(60), 'wedding', 'archived');
    expect(await claim(gift, me, theirs)).toEqual({ ok: false, code: 'bad_event' });
    expect(await claim(gift, me, archived)).toEqual({ ok: false, code: 'bad_event' });
    const inv = await event(me, day(60));
    await claim(gift, me, inv);
    expect(await claim(await newGift(), me, inv)).toEqual({ ok: false, code: 'has_gift' });
    expect(await claim(token(), me)).toEqual({ ok: false, code: 'not_found' });
  });

  it('over 30 days after the event, on a revoked gift, and past the link’s last day', async () => {
    const past = await event(me, day(-32));
    await claim(gift, me, past);
    expect(await giftOf(past)).toBeNull();
    const recent = await event(me, day(-29));
    const g2 = await newGift();
    await claim(g2, me, recent);
    expect(await giftOf(recent)).not.toBeNull();
    await c.query('update public.event_gifts set revoked_at = now() where token = $1', [g2]);
    expect(await giftOf(recent)).toBeNull();
    const g3 = await newGift();
    await c.query(`update public.event_gifts set claim_until = now() - interval '1 day' where token = $1`, [
      g3,
    ]);
    expect(await claim(g3, me)).toEqual({ ok: false, code: 'ended' });
  });

  it('a date moved far ahead doesn’t keep it for ever; an event deleted frees it for the next', async () => {
    const inv = await event(me, '2099-01-01');
    await claim(gift, me, inv);
    expect(Date.parse((await giftOf(inv))!.until)).toBeLessThan(Date.now() + 1100 * 86_400_000);
    await c.query('delete from public.invitations where id = $1', [inv]);
    const next = await event(me, day(30));
    expect(await giftOf(next)).not.toBeNull();
  });
});
