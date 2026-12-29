import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestDatabase } from './harness';

// Seating and planning move to Pro: which free events keep them (supabase/migrations/*_free_plan_tools.sql).

const SQL = readFileSync('supabase/migrations/20261229000200_free_plan_tools.sql', 'utf8');
let db: { url: string; drop: () => Promise<void> };
let c: Client;

const uuid = async () => (await c.query('select gen_random_uuid() as id')).rows[0].id as string;
async function event(plan: 'free' | 'pro', features: object = {}) {
  const [owner, id] = [await uuid(), await uuid()];
  await c.query('insert into auth.users (id, email) values ($1, $2)', [owner, `${owner}@x.test`]);
  await c.query(
    `insert into public.accounts (user_id, plan, plan_renews_at) values ($1, $2, now() + interval '20 days')
     on conflict (user_id) do update set plan = excluded.plan, plan_renews_at = excluded.plan_renews_at`,
    [owner, plan],
  );
  await c.query(
    `insert into public.invitations (id, owner_id, template_id, slug, event_type, draft, features)
     values ($1, $2, (select id from public.invitation_templates limit 1), $3, 'wedding', '{}', $4)`,
    [id, owner, `t-${id.slice(0, 13)}`, JSON.stringify(features)],
  );
  return id;
}
const table = (id: string) =>
  c.query(
    `insert into public.seating_tables (invitation_id, number, shape, capacity, x, y, w, h) values ($1, 1, 'round', 10, 5, 5, 1.8, 1.8)`,
    [id],
  );
const plan = (id: string) => c.query('insert into public.plan_settings (invitation_id) values ($1)', [id]);
const features = async (id: string) =>
  (await c.query('select features from public.invitations where id = $1', [id])).rows[0].features;

beforeAll(async () => {
  db = await createTestDatabase();
  c = new Client({ connectionString: db.url });
  await c.connect();
});
afterAll(async () => {
  await c?.end();
  await db?.drop();
});

it('a free event keeps the tool it already uses, and only that one', async () => {
  const [seats, plans, both, none, paid] = [
    await event('free'),
    await event('free'),
    await event('free', { off: ['voice'], grant: ['projector'], tools: ['invite'] }),
    await event('free'),
    await event('pro'),
  ];
  for (const id of [seats, both, paid]) await table(id);
  for (const id of [plans, both, paid]) await plan(id);
  const [noneBefore, paidBefore] = [await features(none), await features(paid)];
  // twice: running it again changes nothing
  await c.query(SQL);
  await c.query(SQL);
  expect((await features(seats)).grant).toEqual(['seating']);
  expect((await features(plans)).grant).toEqual(['planning']);
  expect(await features(both)).toMatchObject({
    off: ['voice'],
    grant: ['planning', 'projector', 'seating'],
    tools: ['invite'],
  });
  expect(await features(none)).toEqual(noneBefore);
  expect(await features(paid)).toEqual(paidBefore);
});
