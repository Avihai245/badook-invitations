import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestDatabase } from './harness';

// The guests' replies move to Pro: which free events keep them (supabase/migrations/*_free_plan_rsvp.sql).

const SQL = readFileSync('supabase/migrations/20261229000300_free_plan_rsvp.sql', 'utf8');
let db: { url: string; drop: () => Promise<void> };
let c: Client;

const uuid = async () => (await c.query('select gen_random_uuid() as id')).rows[0].id as string;
async function event(
  plan: 'free' | 'pro',
  status: 'draft' | 'published' | 'archived',
  features: object = {},
) {
  const [owner, id] = [await uuid(), await uuid()];
  await c.query('insert into auth.users (id, email) values ($1, $2)', [owner, `${owner}@x.test`]);
  await c.query(
    `insert into public.accounts (user_id, plan, plan_renews_at) values ($1, $2, now() + interval '20 days')
     on conflict (user_id) do update set plan = excluded.plan, plan_renews_at = excluded.plan_renews_at`,
    [owner, plan],
  );
  await c.query(
    `insert into public.invitations (id, owner_id, template_id, slug, event_type, draft, status, features)
     values ($1, $2, (select id from public.invitation_templates limit 1), $3, 'wedding', '{}', $4, $5)`,
    [id, owner, `t-${id.slice(0, 13)}`, status, JSON.stringify(features)],
  );
  return id;
}
const reply = (id: string) =>
  c.query(
    `insert into public.rsvp_responses (invitation_id, attending, locale, primary_name, edit_token_hash)
     values ($1, true, 'he', 'דנה', 'x')`,
    [id],
  );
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

it('a free event that is out, or has replies, keeps the form; a draft and a paid event change nothing', async () => {
  const [live, replied, draft, paid] = [
    await event('free', 'published', { off: ['voice'], grant: ['seating'] }),
    await event('free', 'archived'),
    await event('free', 'draft'),
    await event('pro', 'published'),
  ];
  await reply(replied);
  const before = [await features(draft), await features(paid)];
  await c.query(SQL);
  await c.query(SQL);
  expect(await features(live)).toMatchObject({ off: ['voice'], grant: ['rsvp', 'seating'] });
  expect((await features(replied)).grant).toEqual(['rsvp']);
  expect([await features(draft), await features(paid)]).toEqual(before);
});
