import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, createTestDatabase } from './harness';

// Which uploads the free plan deletes two months after the event (supabase/migrations/
// *_free_plan_media.sql) — and every one it must keep.

let db: { url: string; drop: () => Promise<void> };
let c: Client;

const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const uuid = async () => (await c.query('select gen_random_uuid() as id')).rows[0].id as string;

async function owner(account: Record<string, unknown> = {}) {
  const id = await uuid();
  await c.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@x.test`]);
  await c.query(`insert into public.accounts (user_id) values ($1) on conflict do nothing`, [id]);
  for (const [k, v] of Object.entries(account))
    await c.query(`update public.accounts set ${k} = $2 where user_id = $1`, [id, v]);
  return id;
}
async function event(ownerId: string, date: string, published: string | null = null, extra = '') {
  const id = await uuid();
  const doc = (d: string) => JSON.stringify({ event: { date: d }, media: extra });
  await c.query(
    `insert into public.invitations (id, owner_id, template_id, slug, event_type, draft, published)
     values ($1, $2, (select id from public.invitation_templates limit 1), $3, 'wedding', $4, $5)`,
    [id, ownerId, `e-${id.slice(0, 13)}`, doc(date), published && doc(published)],
  );
  return id;
}
async function file(ownerId: string, invitationId: string, uploaded = -100, name = 'pic.jpg') {
  const path = `${ownerId}/${invitationId}/${name}`;
  await c.query(
    `insert into storage.objects (bucket_id, name, created_at) values ('invitation-media', $1, $2)`,
    [path, day(uploaded)],
  );
  return path;
}
const due = async () =>
  (await c.query('select path from public.free_media_due(2, 1000)')).rows.map((r) => r.path as string);

beforeAll(async () => {
  db = await createTestDatabase();
  c = new Client({ connectionString: db.url });
  await c.connect();
});
afterAll(async () => {
  await c?.end();
  await db?.drop();
});

describe('free_media_due', () => {
  it('takes a free host’s files two months after the event, not before', async () => {
    const u = await owner();
    const gone = await file(u, await event(u, day(-70)));
    const recent = await file(u, await event(u, day(-50)));
    const ahead = await file(u, await event(u, day(30)));
    const list = await due();
    expect(list).toContain(gone);
    expect(list).not.toContain(recent);
    expect(list).not.toContain(ahead);
  });

  it('keeps a file uploaded lately, an event moved later, and one without a proper date', async () => {
    const u = await owner();
    const fresh = await file(u, await event(u, day(-90)), -5);
    const moved = await file(u, await event(u, day(20), day(-90)));
    const undated = await file(u, await event(u, 'soon'));
    const list = await due();
    for (const path of [fresh, moved, undated]) expect(list).not.toContain(path);
  });

  it('keeps a paid host’s files, and for two months after their plan ended', async () => {
    const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
    const files: Record<string, string> = {};
    for (const [name, account] of Object.entries({
      pro: { plan: 'pro', plan_renews_at: at(10) },
      justEnded: { plan: 'pro', plan_status: 'canceled', plan_renews_at: at(-20) },
      longEnded: { plan: 'pro', plan_status: 'canceled', plan_renews_at: at(-80) },
    })) {
      const u = await owner(account);
      files[name] = await file(u, await event(u, day(-90)));
    }
    const list = await due();
    expect(list).not.toContain(files.pro);
    expect(list).not.toContain(files.justEnded);
    expect(list).toContain(files.longEnded);
  });

  it('keeps a file a later event of theirs uses, and the invitation read aloud', async () => {
    const u = await owner();
    const old = await event(u, day(-90));
    const shared = await file(u, old, -100, 'shared.jpg');
    const audio = await file(u, old, -100, 'voice.mp3');
    await c.query(
      `insert into public.invitation_voice (invitation_id, locale, text_hash, voice, path, ready_hash)
       values ($1, 'he', $2, 'v', $3, $2)`,
      [old, 'a'.repeat(64), audio],
    );
    await event(u, day(60), null, `upload:${shared}`);
    const list = await due();
    expect(list).not.toContain(shared);
    expect(list).not.toContain(audio);
  });
});

describe('free_media_forget', () => {
  it('points the invitation at the design’s own art, and changes nothing else', async () => {
    const u = await owner();
    const id = await event(u, day(-90), day(-90));
    const path = await file(u, id);
    await c.query(`update public.invitations set draft = $2, published = $2 where id = $1`, [
      id,
      JSON.stringify({ event: { date: day(-90) }, a: `upload:${path}`, b: 'upload:other', c: 'טקסט' }),
    ]);
    await c.query('select public.free_media_forget($1, $2)', [id, [path]]);
    const { rows } = await c.query('select draft, published from public.invitations where id = $1', [id]);
    for (const doc of [rows[0].draft, rows[0].published])
      expect(doc).toEqual({ event: { date: day(-90) }, a: 'template:removed', b: 'upload:other', c: 'טקסט' });
  });

  it('is the server’s alone', async () => {
    for (const role of ['anon', 'authenticated'] as const)
      await expect(
        as(c, role, null, () => c.query('select * from public.free_media_due(2, 1)')),
      ).rejects.toThrow(/permission denied/);
  });
});
