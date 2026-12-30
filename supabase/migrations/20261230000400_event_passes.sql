-- The package for one event: one payment opens everything Pro has for a single event, until 30 days after it,
-- with a one-time number of WhatsApp messages (src/features/billing/server/event-pass.ts). The account itself
-- stays on its plan.
--
-- Apply it before INVITES_EVENT_PASS is switched on (off by default). It sells nothing by itself, and the
-- code works without it: nothing is offered then.

begin;

alter table public.billing_checkouts drop constraint billing_checkouts_product_check;
alter table public.billing_checkouts add constraint billing_checkouts_product_check
  check (product in ('pro', 'business', 'memories', 'event', 'credits_100', 'credits_300', 'credits_1000'));
-- the event a package is bought for
alter table public.billing_checkouts add column invitation_id uuid references public.invitations (id) on delete set null;
create index billing_checkouts_invitation on public.billing_checkouts (invitation_id) where invitation_id is not null;

create table public.event_passes (
  -- the purchase it came from: given once
  checkout_id uuid primary key references public.billing_checkouts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- null: the event was deleted
  invitation_id uuid references public.invitations (id) on delete set null,
  -- the messages it came with
  credits int not null check (credits >= 0),
  bought_at timestamptz not null default now(),
  -- the end, fixed once the event has been: a new date after that doesn't bring the package back
  locked_until timestamptz,
  -- refunded
  revoked_at timestamptz
);
create index event_passes_user on public.event_passes (user_id);
create index event_passes_invitation on public.event_passes (invitation_id) where invitation_id is not null;
alter table public.event_passes enable row level security;
revoke all on table public.event_passes from anon, authenticated;

-- When an event's package ends: midnight (Israel) after the 30th day past the event, and at most 18 months
-- after it was bought. An event with no date, or with one before the purchase (a typing mistake: a package
-- isn't sold for an event that has been): those 18 months.
create function public.event_pass_until(p public.event_passes, i public.invitations) returns timestamptz
language sql stable set search_path = '' as $$
  select coalesce(p.locked_until, least(
    case when public.event_gift_event_date(i) >= (p.bought_at at time zone 'Asia/Jerusalem')::date
      then (public.event_gift_event_date(i) + 31)::timestamp at time zone 'Asia/Jerusalem'
      else p.bought_at + interval '18 months'
    end,
    p.bought_at + interval '18 months'
  ))
$$;

-- The event has been, and its date is changed: its package keeps the end it had.
create function public.event_pass_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.event_gift_event_date(old) is distinct from public.event_gift_event_date(new)
     and public.event_gift_event_date(old) < (now() at time zone 'Asia/Jerusalem')::date then
    update public.event_passes p set locked_until = public.event_pass_until(p, old)
    where p.invitation_id = old.id and p.locked_until is null
      and public.event_gift_event_date(old) >= (p.bought_at at time zone 'Asia/Jerusalem')::date;
  end if;
  return null;
end $$;
create trigger invitations_event_pass after update of draft, published on public.invitations
  for each row execute function public.event_pass_lock();

-- The account's packages in force, and the events one can be bought for: not archived, not a save-the-date,
-- not over, near enough for the package to cover it to its end, and without a package already.
create function public.event_passes_of(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with mine as (
    select i.id, i.status, i.event_type, i.created_at,
           coalesce(i.published, i.draft)->'hosts' as hosts,
           coalesce(i.published, i.draft)->>'defaultLocale' as locale,
           public.event_gift_event_date(i) as date,
           public.memories_event_over(i, now()) as over,
           (select max(public.event_pass_until(p, i)) from public.event_passes p
            where p.invitation_id = i.id and p.user_id = i.owner_id and p.revoked_at is null) as until
    from public.invitations i
    where i.owner_id = p_user_id and i.status <> 'archived'
  )
  select jsonb_build_object(
    'passes', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'hosts', m.hosts, 'locale', m.locale, 'date', m.date,
                                          'until', m.until) order by m.created_at desc)
      from mine m where m.until > now()
    ), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'hosts', m.hosts, 'locale', m.locale, 'date', m.date)
                       order by m.created_at desc)
      from mine m
      where (m.until is null or m.until <= now()) and not m.over and m.event_type <> 'save_the_date'
        and (m.date is null or m.date <= (now() at time zone 'Asia/Jerusalem')::date + interval '17 months' - interval '2 days')
    ), '[]'::jsonb)
  )
$$;

-- As before (*_account_avatar.sql), with how many of the active events have a package of their own.
create or replace function public.account_json(a public.accounts) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'userId', a.user_id,
    'fullName', a.full_name,
    'avatarUrl', a.avatar_url,
    'phone', a.phone,
    'plan', a.plan,
    'planStatus', a.plan_status,
    'planRenewsAt', a.plan_renews_at,
    'billingProvider', a.billing_provider,
    'billingSubscriptionId', a.billing_subscription_id,
    'hasSubscription', a.billing_subscription_id is not null,
    'credits', a.message_credits,
    'source', a.source,
    'createdAt', a.created_at,
    -- what the plan's limit counts: not archived, and not the full invitation of a save-the-date
    -- (the two are one event)
    'activeInvitations', (
      select count(*) from public.invitations i
      where i.owner_id = a.user_id and i.status <> 'archived' and i.source_id is null
    ),
    -- of those, the ones with a package of their own in force: each makes room for one more
    'eventPasses', (
      select count(*) from public.invitations i
      where i.owner_id = a.user_id and i.status <> 'archived' and i.source_id is null and exists (
        select 1 from public.event_passes p
        where p.invitation_id = i.id and p.user_id = i.owner_id and p.revoked_at is null
          and public.event_pass_until(p, i) > now()
      )
    ),
    'discount', case when a.discount_percent is null then null else jsonb_build_object(
      'percent', a.discount_percent,
      'until', a.discount_until,
      'note', a.discount_note,
      'source', a.discount_source,
      'setAt', a.discount_set_at
    ) end,
    'planPrice', a.plan_price
  )
$$;

-- A new purchase of the package, for one of the user's own events (null: not theirs).
create function public.event_pass_checkout(
  p_user_id uuid, p_invitation uuid, p_amount numeric, p_provider text
) returns uuid
language sql security definer set search_path = '' as $$
  insert into public.billing_checkouts (user_id, product, amount, provider, invitation_id)
  select i.owner_id, 'event', p_amount, p_provider, i.id
  from public.invitations i where i.id = p_invitation and i.owner_id = p_user_id
  returning id
$$;

-- Refunded (by hand, in the payment company's own screen): the package ends now, and what is left of its
-- messages is taken back. false: there is no such package, or it was already taken back.
create function public.event_pass_revoke(p_checkout_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  p public.event_passes;
  v_back int;
begin
  update public.event_passes set revoked_at = now()
  where checkout_id = p_checkout_id and revoked_at is null returning * into p;
  if not found then return false; end if;
  select least(a.message_credits, p.credits) into v_back from public.accounts a
  where a.user_id = p.user_id for update;
  if v_back > 0 then
    update public.accounts set message_credits = message_credits - v_back where user_id = p.user_id;
    insert into public.credit_ledger (user_id, delta, reason, ref)
    values (p.user_id, -v_back, 'admin', 'refund:' || p_checkout_id);
  end if;
  return true;
end $$;

-- Settles a purchase once (as before), and a package paid for is on its event.
create or replace function public.checkout_complete(
  p_id uuid, p_status text, p_event_id text, p_patch jsonb, p_credits int, p_payload jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  k public.billing_checkouts;
  v_duplicate boolean := false;
begin
  if p_status not in ('paid', 'failed', 'canceled') then
    raise exception 'bad status %', p_status;
  end if;
  update public.billing_checkouts set status = p_status, completed_at = now()
  where id = p_id and (status = 'pending' or (status = 'failed' and p_status = 'paid'))
  returning * into k;
  if not found then
    return jsonb_build_object('settled', false);
  end if;
  if p_status = 'paid' then
    perform public.billing_apply(p_event_id, k.provider, 'checkout.' || k.product, k.user_id, p_patch, p_credits,
                                 p_payload, k.product, k.amount);
    if k.product in ('pro', 'business') then
      update public.accounts set plan_price = k.amount where user_id = k.user_id;
    end if;
    if k.product = 'event' then
      v_duplicate := exists (
        select 1 from public.event_passes p join public.invitations i on i.id = p.invitation_id
        where p.invitation_id = k.invitation_id and p.revoked_at is null and public.event_pass_until(p, i) > now()
      );
      insert into public.event_passes (checkout_id, user_id, invitation_id, credits)
      values (k.id, k.user_id, k.invitation_id, greatest(coalesce(p_credits, 0), 0))
      on conflict (checkout_id) do nothing;
    end if;
  else
    insert into public.billing_events (id, provider, type, user_id, payload, product, amount)
    values (p_event_id, k.provider, 'checkout.' || p_status, k.user_id, coalesce(p_payload, '{}'), k.product,
            k.amount)
    on conflict (id) do nothing;
  end if;
  return jsonb_build_object('settled', true, 'userId', k.user_id, 'product', k.product,
                            'invitationId', k.invitation_id, 'duplicate', v_duplicate);
end $$;

-- As before (*_memories.sql), with the event's own package while it is in force.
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
    'pass', (
      select jsonb_build_object('until', max(public.event_pass_until(p, i)))
      from public.event_passes p
      where p.invitation_id = i.id and p.user_id = i.owner_id and p.revoked_at is null
      having max(public.event_pass_until(p, i)) > now()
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

-- The console's cash flow, as before (*_memories.sql): the package for one event is a sale of a plan, not a
-- message pack.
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
                when p.product in ('pro', 'business', 'memories', 'event') then 'newPlans'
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
    'public.event_pass_until(public.event_passes, public.invitations)',
    'public.event_passes_of(uuid)',
    'public.event_pass_checkout(uuid, uuid, numeric, text)',
    'public.event_pass_revoke(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
revoke all on function public.event_pass_lock() from public, anon, authenticated;

commit;
