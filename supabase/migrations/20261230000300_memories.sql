-- Keeping the memories: a host who cancels a paid plan after their event can keep the event's gallery (and
-- its album) open to the guests for a small monthly price, instead of it closing when the plan ends
-- (src/features/billing/server/memories.ts). The account itself moves to Free; this is a monthly charge of
-- its own beside it, and only for events that have already been: guests look, nobody uploads.
--
-- APPLY THIS BEFORE deploying the code that reads it. Without the code it changes nothing; the code without
-- it simply never offers the memories.

begin;

create table public.billing_memories (
  user_id uuid primary key references auth.users (id) on delete cascade,
  provider text not null check (char_length(provider) <= 40),
  subscription_id text not null check (char_length(subscription_id) between 1 and 200),
  -- shekels a month, as agreed to when it started
  price numeric(10, 2) not null check (price > 0),
  status text not null default 'active' check (status in ('active', 'past_due', 'canceled')),
  -- the next charge; canceled: the end of what was paid for
  renews_at timestamptz not null,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index billing_memories_subscription on public.billing_memories (provider, subscription_id);
alter table public.billing_memories enable row level security;
revoke all on table public.billing_memories from anon, authenticated;

alter table public.billing_checkouts drop constraint billing_checkouts_product_check;
alter table public.billing_checkouts add constraint billing_checkouts_product_check
  check (product in ('pro', 'business', 'memories', 'credits_100', 'credits_300', 'credits_1000'));

-- In force: canceled, until what was paid for ends; else until 14 days after a charge that never came
-- (the plans' rule: features/billing/plans.ts effectivePlan).
create function public.memories_live(m public.billing_memories, p_now timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select m.renews_at + case when m.status = 'canceled' then interval '0' else interval '14 days' end > p_now
$$;

-- The event has been: its day is over in Israel (never for an event with no proper date).
create function public.memories_event_over(i public.invitations, p_at timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(public.event_gift_event_date(i) < (p_at at time zone 'Asia/Jerusalem')::date, false)
$$;

create function public.memories_json(m public.billing_memories) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'userId', m.user_id, 'provider', m.provider, 'subscriptionId', m.subscription_id, 'price', m.price,
    'status', m.status, 'renewsAt', m.renews_at, 'live', public.memories_live(m, now())
  )
$$;

-- What the billing screen needs: the account's memories, when its plan was last canceled, and its events
-- that have been and have a gallery with something in it to keep.
create function public.memories_get(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'subscription', (select public.memories_json(m) from public.billing_memories m where m.user_id = p_user_id),
    'canceledAt', (
      select max(e.created_at) from public.billing_events e
      where e.user_id = p_user_id and e.type = 'plan.canceled'
    ),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id,
        'hosts', coalesce(i.published, i.draft)->'hosts',
        'locale', coalesce(i.published, i.draft)->>'defaultLocale',
        'date', public.event_gift_event_date(i),
        'items', n.items
      ) order by public.event_gift_event_date(i) desc)
      from public.invitations i
      join public.galleries g on g.invitation_id = i.id and g.enabled
      cross join lateral (
        select count(*) as items from public.gallery_items x
        where x.invitation_id = i.id and x.status = 'published' and x.deleted_at is null
      ) n
      where i.owner_id = p_user_id and i.status <> 'archived' and n.items > 0
        and public.memories_event_over(i, now())
    ), '[]'::jsonb)
  )
$$;

create function public.memories_by_subscription(p_provider text, p_subscription_id text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.memories_json(m) from public.billing_memories m
  where m.provider = p_provider and m.subscription_id = p_subscription_id
$$;

-- The memories start (or start again). p_event_id: applied once — false when it already was. From a plan
-- (p_plan_ends given): the plan's own monthly charge became this one, so the plan is canceled, in force
-- until p_plan_ends, and no longer holds the subscription.
create function public.memories_start(
  p_event_id text, p_user_id uuid, p_provider text, p_subscription_id text, p_price numeric,
  p_renews_at timestamptz, p_plan_ends timestamptz default null
) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.billing_events (id, provider, type, user_id, payload, product, amount)
  values (p_event_id, p_provider, 'memories.started', p_user_id,
          jsonb_build_object('subscription', p_subscription_id), 'memories', p_price)
  on conflict (id) do nothing;
  if not found then return false; end if;
  insert into public.billing_memories as m (user_id, provider, subscription_id, price, renews_at)
  values (p_user_id, p_provider, p_subscription_id, p_price, p_renews_at)
  on conflict (user_id) do update set
    provider = excluded.provider, subscription_id = excluded.subscription_id, price = excluded.price,
    renews_at = excluded.renews_at, status = 'active', started_at = now(), updated_at = now();
  if p_plan_ends is not null then
    -- the console counts it as a canceled plan, which it is (once: not when it was canceled before)
    if exists (select 1 from public.accounts where user_id = p_user_id and plan_status <> 'canceled') then
      insert into public.billing_events (id, provider, type, user_id, payload)
      values ('cancel:' || p_event_id, p_provider, 'plan.canceled', p_user_id, '{"memories": true}');
    end if;
    update public.accounts
    set plan_status = 'canceled', plan_renews_at = p_plan_ends, billing_subscription_id = null
    where user_id = p_user_id;
  end if;
  return true;
end $$;

-- A monthly charge of the memories, paid or refused; applied once.
create function public.memories_charge(
  p_event_id text, p_provider text, p_subscription_id text, p_paid boolean, p_amount numeric,
  p_renews_at timestamptz, p_payload jsonb
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
begin
  select user_id into v_user from public.billing_memories
  where provider = p_provider and subscription_id = p_subscription_id for update;
  if not found then return false; end if;
  insert into public.billing_events (id, provider, type, user_id, payload, product, amount)
  values (p_event_id, p_provider, case when p_paid then 'renewal.paid' else 'renewal.failed' end, v_user,
          coalesce(p_payload, '{}'), 'memories', p_amount)
  on conflict (id) do nothing;
  if not found then return false; end if;
  update public.billing_memories set
    status = case when status = 'canceled' then status when p_paid then 'active' else 'past_due' end,
    renews_at = case when p_paid then coalesce(p_renews_at, renews_at) else renews_at end,
    updated_at = now()
  where user_id = v_user;
  return true;
end $$;

-- No more charges: open until what was paid for ends (a refused month was never paid for: over now).
create function public.memories_cancel(p_provider text, p_subscription_id text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
begin
  update public.billing_memories set status = 'canceled', updated_at = now()
  where provider = p_provider and subscription_id = p_subscription_id and status <> 'canceled'
  returning user_id into v_user;
  if not found then return false; end if;
  insert into public.billing_events (id, provider, type, user_id, payload, product)
  values ('memories:canceled:' || gen_random_uuid(), p_provider, 'memories.canceled', v_user,
          jsonb_build_object('subscription', p_subscription_id), 'memories');
  return true;
end $$;

-- Of these invitations, the ones whose memories are being kept: their files are left alone by the free
-- plan's clean-up (features/invitations/server/free-media).
create function public.memories_kept(p_ids uuid[]) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(i.id), '{}')
  from public.invitations i
  join public.billing_memories m on m.user_id = i.owner_id
  where i.id = any (p_ids) and public.memories_live(m, now())
$$;

-- As before (*_event_gifts.sql), and whether the event's memories are being kept.
create or replace function public.invitation_features(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'overrides', i.features,
    'ownerId', i.owner_id,
    'ownerEmail', u.email,
    'plan', coalesce(a.plan, 'free'),
    'planStatus', coalesce(a.plan_status, 'active'),
    'planRenewsAt', a.plan_renews_at,
    'gift', (
      select jsonb_build_object('venue', v.name, 'until', public.event_gift_until(g, i))
      from public.event_gifts g
      join public.partner_venues v on v.id = g.venue_id
      where g.invitation_id = i.id and g.claimed_by = i.owner_id and g.revoked_at is null
        and public.event_gift_until(g, i) > now()
    ),
    'memories', public.memories_event_over(i, now()) and exists (
      select 1 from public.billing_memories m where m.user_id = i.owner_id and public.memories_live(m, now())
    )
  )
  from public.invitations i
  join auth.users u on u.id = i.owner_id
  left join public.accounts a on a.user_id = i.owner_id
  where i.id = p_id
$$;

-- As before (*_stripe.sql), with the memories: a monthly charge that never came, for support to look at.
create or replace function public.billing_overdue(p_days int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('userId', o.user_id, 'email', u.email, 'plan', o.plan,
                                               'renewsAt', o.renews_at)), '[]'::jsonb)
  from (
    select a.user_id, a.plan, a.plan_renews_at as renews_at
    from public.accounts a
    where a.plan <> 'free' and a.plan_status in ('active', 'past_due')
      and coalesce(a.billing_provider, '') <> 'stripe_test'
    union all
    select m.user_id, 'memories', m.renews_at
    from public.billing_memories m
    where m.status in ('active', 'past_due') and m.provider <> 'stripe_test'
  ) o join auth.users u on u.id = o.user_id
  where o.renews_at < now() - make_interval(days => p_days)
$$;

-- The console's cash flow, as before (*_admin_money_messages.sql), with the memories: a first payment for
-- them is not a message pack, and they are a line of their own among the active subscriptions.
create or replace function public.admin_finance_overview(p_actor uuid, p_prices jsonb, p_now timestamptz default now())
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := public.admin_require(p_actor, 'finance.view');
  v_month timestamp := date_trunc('month', p_now at time zone 'Asia/Jerusalem');
  v_month_start timestamptz := v_month at time zone 'Asia/Jerusalem';
  v_prev_start timestamptz := (v_month - interval '1 month') at time zone 'Asia/Jerusalem';
  v_next_start timestamptz := (v_month + interval '1 month') at time zone 'Asia/Jerusalem';
  v_year_start timestamptz := (v_month - interval '11 months') at time zone 'Asia/Jerusalem';
  v_today date := (p_now at time zone 'Asia/Jerusalem')::date;
  v_prev_same timestamptz;
  v jsonb;
begin
  -- the same point of last month (for a fair "so far" comparison)
  v_prev_same := least(v_prev_start + (p_now - v_month_start), v_month_start);
  with paid as (
    select p.*,
           case when p.kind = 'renewal' then 'renewals'
                when p.product in ('pro', 'business', 'memories') then 'newPlans'
                else 'packs' end as cat,
           to_char(p.at at time zone 'Asia/Jerusalem', 'YYYY-MM') as month,
           (p.at at time zone 'Asia/Jerusalem')::date as day
    from public.admin_payments_between(v_year_start, v_next_start) p
    where p.status = 'paid'
  ),
  wa as (
    select to_char(w.created_at at time zone 'Asia/Jerusalem', 'YYYY-MM') as month, sum(w.price_usd) as usd
    from public.admin_whatsapp_between(v_year_start, v_next_start) w
    where w.status in ('sent', 'delivered', 'read')
    group by 1
  ),
  credits as (
    select to_char(l.created_at at time zone 'Asia/Jerusalem', 'YYYY-MM') as month,
           coalesce(sum(l.delta) filter (where l.reason = 'purchase'), 0) as bought,
           coalesce(sum(l.delta) filter (where l.reason = 'plan_grant'), 0) as plans,
           coalesce(sum(l.delta) filter (where l.reason in ('admin', 'support') and l.delta > 0), 0) as team_added,
           coalesce(-sum(l.delta) filter (where l.reason in ('admin', 'support') and l.delta < 0), 0) as team_removed,
           coalesce(-sum(l.delta) filter (where l.reason = 'whatsapp_send'), 0) as consumed,
           coalesce(sum(l.delta) filter (where l.reason = 'whatsapp_refund'), 0) as refunded
    from public.credit_ledger l
    where l.created_at >= v_year_start and l.created_at < v_next_start
    group by 1
  ),
  months as (
    select to_char(m, 'YYYY-MM') as month
    from generate_series(v_month - interval '11 months', v_month, interval '1 month') m
  ),
  live as (
    select a.*, public.admin_plan_price(a, p_prices) as price
    from public.accounts a
    where public.admin_subscription_live(a, p_now)
  ),
  at_risk as (
    select a.user_id, a.full_name, a.plan, a.plan_renews_at, public.admin_plan_price(a, p_prices) as price,
           case when a.plan_status = 'past_due' then 'past_due' else 'late' end as why
    from public.accounts a
    where a.plan in ('pro', 'business')
      and (a.plan_renews_at is null or a.plan_renews_at + interval '14 days' >= p_now)
      and (a.plan_status = 'past_due'
        or (a.plan_status = 'active' and a.billing_subscription_id is not null
            and a.plan_renews_at < p_now - interval '3 days'))
  )
  select jsonb_build_object(
    'month', to_char(v_month, 'YYYY-MM'),
    'today', v_today,
    'thisMonth', (
      select jsonb_build_object(
        'newPlans', coalesce(sum(amount) filter (where cat = 'newPlans'), 0),
        'renewals', coalesce(sum(amount) filter (where cat = 'renewals'), 0),
        'packs', coalesce(sum(amount) filter (where cat = 'packs'), 0),
        'total', coalesce(sum(amount), 0),
        'payments', count(*),
        'customers', count(distinct user_id))
      from paid where at >= v_month_start
    ),
    'lastMonth', (
      select jsonb_build_object(
        'newPlans', coalesce(sum(amount) filter (where cat = 'newPlans'), 0),
        'renewals', coalesce(sum(amount) filter (where cat = 'renewals'), 0),
        'packs', coalesce(sum(amount) filter (where cat = 'packs'), 0),
        'total', coalesce(sum(amount), 0),
        'toDate', coalesce(sum(amount) filter (where at < v_prev_same), 0),
        'payments', count(*),
        'customers', count(distinct user_id))
      from paid where at >= v_prev_start and at < v_month_start
    ),
    'months', (
      select jsonb_agg(jsonb_build_object(
        'month', ms.month,
        'newPlans', coalesce(p.new_plans, 0),
        'renewals', coalesce(p.renewals, 0),
        'packs', coalesce(p.packs, 0),
        'total', coalesce(p.total, 0),
        'payments', coalesce(p.payments, 0),
        'whatsappUsd', coalesce(wa.usd, 0)
      ) order by ms.month)
      from months ms
      left join (
        select month,
               sum(amount) filter (where cat = 'newPlans') as new_plans,
               sum(amount) filter (where cat = 'renewals') as renewals,
               sum(amount) filter (where cat = 'packs') as packs,
               sum(amount) as total,
               count(*) as payments
        from paid group by month
      ) p on p.month = ms.month
      left join wa on wa.month = ms.month
    ),
    'days', (
      select jsonb_agg(jsonb_build_object('day', d.day, 'total', coalesce(p.total, 0)) order by d.day)
      from (select (v_today - g)::date as day from generate_series(0, 89) g) d
      left join (select day, sum(amount) as total from paid group by day) p on p.day = d.day
    ),
    'whatsappUsdMonth', coalesce((select usd from wa where month = to_char(v_month, 'YYYY-MM')), 0),
    'subscriptions', jsonb_build_object(
      'pro', (select jsonb_build_object('count', count(*), 'mrr', coalesce(sum(price), 0),
                                        'listPriced', count(*) filter (where plan_price is null))
              from live where plan = 'pro'),
      'business', (select jsonb_build_object('count', count(*), 'mrr', coalesce(sum(price), 0),
                                             'listPriced', count(*) filter (where plan_price is null))
                   from live where plan = 'business'),
      'memories', (select jsonb_build_object('count', count(*), 'mrr', coalesce(sum(m.price), 0), 'listPriced', 0)
                   from public.billing_memories m
                   where m.status = 'active' and m.provider <> 'stripe_test' and public.memories_live(m, p_now))
    ),
    'creditsSoldMonth', coalesce((select bought from credits where month = to_char(v_month, 'YYYY-MM')), 0),
    'pastDue', (select jsonb_build_object('count', count(*), 'monthly', coalesce(sum(price), 0))
                from at_risk where why = 'past_due'),
    'late', (select jsonb_build_object('count', count(*), 'monthly', coalesce(sum(price), 0))
             from at_risk where why = 'late'),
    'cancellationsMonth', (
      select count(distinct e.user_id) from public.billing_events e
      where e.type = 'plan.canceled' and e.created_at >= v_month_start and e.created_at < v_next_start
    ),
    'forecast', (
      select jsonb_build_object(
        'count', count(*),
        'amount', coalesce(sum(price), 0),
        'weeks', jsonb_build_array(
          jsonb_build_object('count', count(*) filter (where w = 0), 'amount', coalesce(sum(price) filter (where w = 0), 0)),
          jsonb_build_object('count', count(*) filter (where w = 1), 'amount', coalesce(sum(price) filter (where w = 1), 0)),
          jsonb_build_object('count', count(*) filter (where w = 2), 'amount', coalesce(sum(price) filter (where w = 2), 0)),
          jsonb_build_object('count', count(*) filter (where w = 3), 'amount', coalesce(sum(price) filter (where w = 3), 0))
        ))
      from (
        select price, least(floor(extract(epoch from (plan_renews_at - p_now)) / (7 * 86400))::int, 3) as w
        from live
        where plan_renews_at >= p_now and plan_renews_at < p_now + interval '30 days'
      ) f
    ),
    'atRisk', coalesce((
      select jsonb_agg(jsonb_build_object(
        'userId', r.user_id,
        'name', r.full_name,
        'email', public.admin_view_email(u.email, v_role),
        'plan', r.plan,
        'why', r.why,
        'monthly', r.price,
        'renewsAt', r.plan_renews_at
      ) order by r.plan_renews_at nulls last)
      from (select * from at_risk order by plan_renews_at nulls last limit 50) r
      left join auth.users u on u.id = r.user_id
    ), '[]'::jsonb),
    'credits', (
      select jsonb_agg(jsonb_build_object(
        'month', ms.month,
        'bought', coalesce(c.bought, 0),
        'plans', coalesce(c.plans, 0),
        'teamAdded', coalesce(c.team_added, 0),
        'teamRemoved', coalesce(c.team_removed, 0),
        'consumed', coalesce(c.consumed, 0),
        'refunded', coalesce(c.refunded, 0)
      ) order by ms.month)
      from months ms left join credits c on c.month = ms.month
    )
  ) into v;
  return v;
end $$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.memories_live(public.billing_memories, timestamptz)',
    'public.memories_event_over(public.invitations, timestamptz)',
    'public.memories_json(public.billing_memories)',
    'public.memories_get(uuid)',
    'public.memories_by_subscription(text, text)',
    'public.memories_start(text, uuid, text, text, numeric, timestamptz, timestamptz)',
    'public.memories_charge(text, text, text, boolean, numeric, timestamptz, jsonb)',
    'public.memories_cancel(text, text)',
    'public.memories_kept(uuid[])'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

commit;
