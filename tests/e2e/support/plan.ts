import { Client } from 'pg';

/** Puts a host of the local stack on a paid plan for the next 30 days. */
export async function setPlan(email: string, plan: 'pro' | 'business') {
  const url = new URL(
    process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/postgres',
  );
  url.pathname = `/${process.env.PW_DB_NAME || 'badook_e2e'}`;
  const c = new Client({ connectionString: url.toString() });
  await c.connect();
  try {
    await c.query(
      `insert into accounts (user_id, plan, plan_status, plan_renews_at)
         select id, $2, 'active', now() + interval '30 days' from auth.users where email = $1
       on conflict (user_id) do update
         set plan = excluded.plan, plan_status = 'active', plan_renews_at = excluded.plan_renews_at`,
      [email, plan],
    );
  } finally {
    await c.end();
  }
}
