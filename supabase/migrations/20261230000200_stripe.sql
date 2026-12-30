-- Stripe (docs/stripe-setup.md): Badook has one Stripe account for all its systems, and this one is
-- "rsvp" there. So:
--   · billing_stripe_customers: the Stripe customer of each account — one per account, apart for real
--     payments ('stripe') and for Stripe's test environment ('stripe_test');
--   · billing_secrets: Stripe's two secrets may be kept in the Vault, like Tranzila's;
--   · the console's money leaves out 'stripe_test': no money moved there.

create table public.billing_stripe_customers (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('stripe', 'stripe_test')),
  customer_id text not null check (char_length(customer_id) between 1 and 100),
  created_at timestamptz not null default now(),
  primary key (user_id, provider)
);
alter table public.billing_stripe_customers enable row level security;
revoke all on table public.billing_stripe_customers from anon, authenticated;

create function public.stripe_customer_get(p_user_id uuid, p_provider text) returns text
language sql stable security definer set search_path = '' as $$
  select customer_id from public.billing_stripe_customers where user_id = p_user_id and provider = p_provider
$$;

-- Keeps the account's customer and returns the one in force. Two purchases opened at once make two
-- customers: the first one saved stays, for both. p_replaces: the saved one no longer exists in Stripe.
create function public.stripe_customer_save(
  p_user_id uuid, p_provider text, p_customer_id text, p_replaces text default null
) returns text
language sql security definer set search_path = '' as $$
  insert into public.billing_stripe_customers as c (user_id, provider, customer_id)
  values (p_user_id, p_provider, p_customer_id)
  on conflict (user_id, provider) do update set
    customer_id = case when c.customer_id = p_replaces then excluded.customer_id else c.customer_id end
  returning customer_id
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.stripe_customer_get(uuid, text)',
    'public.stripe_customer_save(uuid, text, text, text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- The same function, two more allowed names.
create or replace function public.billing_secrets(p_names text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_allowed constant text[] := array[
    'INVITES_TRANZILA_APP_KEY', 'INVITES_TRANZILA_SECRET', 'TRANZILA_API_APP_KEY', 'TRANZILA_API_SECRET',
    'INVITES_TRANZILA_PW', 'TRANZILA_TERMINAL_PW',
    'INVITES_STRIPE_SECRET_KEY', 'INVITES_STRIPE_WEBHOOK_SECRET'
  ];
  v_out jsonb;
begin
  if to_regclass('vault.decrypted_secrets') is null then
    return '{}'::jsonb;
  end if;
  execute 'select coalesce(jsonb_object_agg(s.name, s.decrypted_secret), ''{}''::jsonb)
           from vault.decrypted_secrets s
           where s.name = any($1) and s.name = any($2)'
    into v_out
    using p_names, v_allowed;
  return v_out;
end $$;

-- As before (20260927052852_admin_money_messages.sql), without Stripe's test environment.
create or replace function public.admin_payments_between(p_from timestamptz, p_to timestamptz)
returns table (
  id text, kind text, user_id uuid, product text, amount numeric, status text, provider text, ref text,
  at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select k.id::text, 'purchase', k.user_id, k.product, k.amount, k.status, k.provider, k.provider_ref,
         coalesce(k.completed_at, k.created_at)
  from public.billing_checkouts k
  where k.provider <> 'stripe_test'
    and (p_from is null or coalesce(k.completed_at, k.created_at) >= p_from)
    and (p_to is null or coalesce(k.completed_at, k.created_at) < p_to)
  union all
  select e.id, 'renewal', e.user_id, e.product, e.amount,
         case when e.type = 'renewal.paid' then 'paid' else 'failed' end, e.provider, e.id, e.created_at
  from public.billing_events e
  where e.type in ('renewal.paid', 'renewal.failed')
    and e.provider <> 'stripe_test'
    and (p_from is null or e.created_at >= p_from)
    and (p_to is null or e.created_at < p_to)
$$;

create or replace function public.billing_overdue(p_days int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('userId', a.user_id, 'email', u.email, 'plan', a.plan,
                                               'renewsAt', a.plan_renews_at)), '[]'::jsonb)
  from public.accounts a join auth.users u on u.id = a.user_id
  where a.plan <> 'free' and a.plan_status in ('active', 'past_due')
    and coalesce(a.billing_provider, '') <> 'stripe_test'
    and a.plan_renews_at < now() - make_interval(days => p_days)
$$;

create or replace function public.admin_subscription_live(a public.accounts, p_now timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select a.plan in ('pro', 'business') and a.plan_status in ('active', 'trialing')
     and a.billing_subscription_id is not null
     and coalesce(a.billing_provider, '') <> 'stripe_test'
     and (a.plan_renews_at is null or a.plan_renews_at + interval '14 days' >= p_now)
$$;
