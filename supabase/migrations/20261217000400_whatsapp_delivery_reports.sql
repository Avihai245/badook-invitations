-- The host's delivery report (docs/whatsapp-setup.md §20): nobody finds out later that 30 of their 100
-- guests never got the invitation. Two hours after a round of messages went out (the invitation, a
-- follow-up, a reminder…) and none of it is still on its way, the host is told how many guests got it,
-- what happened to the rest (WhatsApp held it back and it goes again tomorrow, the number isn't on
-- WhatsApp, the guest asked not to get messages…) and where the list is, with sending it from their
-- own WhatsApp. The messages WhatsApp held back get a second report once their retry is done.
--
-- whatsapp_delivery_reports keeps what each report covered: the messages queued up to covers_until,
-- and the retries held back up to retries_until. A report is taken once (the invitation is locked).

create table if not exists public.whatsapp_delivery_reports (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references public.invitations(id) on delete cascade,
  covers_until timestamptz not null,
  retries_until timestamptz not null,
  totals jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists whatsapp_delivery_reports_invitation
  on public.whatsapp_delivery_reports (invitation_id, created_at desc);
create index if not exists whatsapp_messages_limit_retry
  on public.whatsapp_messages (limit_retry_at) where limit_retry_at is not null;
create index if not exists whatsapp_notices_created on public.whatsapp_notices (created_at desc);
create index if not exists whatsapp_notices_limit_retry
  on public.whatsapp_notices (limit_retry_at) where limit_retry_at is not null;
alter table public.whatsapp_delivery_reports enable row level security;
revoke all on public.whatsapp_delivery_reports from anon, authenticated;

-- What was sent before this report existed is not reported (no flood of old rounds on the first run).
insert into public.whatsapp_delivery_reports (invitation_id, covers_until, retries_until)
select x.invitation_id, max(x.created_at), now()
from (
  select invitation_id, created_at from public.whatsapp_messages
  union all
  select invitation_id, created_at from public.whatsapp_notices
) x
where not exists (select 1 from public.whatsapp_delivery_reports r where r.invitation_id = x.invitation_id)
group by x.invitation_id;

-- The invitations with a report to give: a round that ended two hours ago and has nothing still on its
-- way, or retries (WhatsApp's per-person cap) that are done.
create or replace function public.whatsapp_delivery_report_due(p_limit int) returns uuid[]
language sql stable security definer set search_path = '' as $$
  with recent as (
    select m.invitation_id, m.created_at, m.limit_retry_at, m.status from public.whatsapp_messages m
    where m.created_at > now() - interval '3 days' or m.limit_retry_at > now() - interval '3 days'
    union all
    select n.invitation_id, n.created_at, n.limit_retry_at, n.status from public.whatsapp_notices n
    where (n.created_at > now() - interval '3 days' or n.limit_retry_at > now() - interval '3 days')
      and n.status <> 'skipped'
  ), last as (
    select distinct on (r.invitation_id) r.invitation_id, r.covers_until, r.retries_until
    from public.whatsapp_delivery_reports r
    where r.invitation_id in (select invitation_id from recent)
    order by r.invitation_id, r.created_at desc
  ), state as (
    select x.invitation_id,
      count(*) filter (where x.created_at > coalesce(l.covers_until, '-infinity')) as round_n,
      max(x.created_at) filter (where x.created_at > coalesce(l.covers_until, '-infinity')) as round_last,
      bool_or(x.status = 'sending' or (x.status = 'queued' and x.limit_retry_at is null))
        filter (where x.created_at > coalesce(l.covers_until, '-infinity')) as round_busy,
      count(*) filter (where x.created_at <= coalesce(l.covers_until, '-infinity')
        and x.limit_retry_at > coalesce(l.retries_until, '-infinity')) as retry_n,
      max(x.limit_retry_at) filter (where x.created_at <= coalesce(l.covers_until, '-infinity')
        and x.limit_retry_at > coalesce(l.retries_until, '-infinity')) as retry_last,
      bool_or(x.status in ('queued', 'sending')) filter (where x.created_at <= coalesce(l.covers_until, '-infinity')
        and x.limit_retry_at > coalesce(l.retries_until, '-infinity')) as retry_busy
    from recent x
    left join last l on l.invitation_id = x.invitation_id
    group by x.invitation_id
  )
  select coalesce(array_agg(s.invitation_id), '{}') from (
    select st.invitation_id from state st
    where (st.round_n > 0 and st.round_last < now() - interval '2 hours' and not coalesce(st.round_busy, false))
       or (st.retry_n > 0 and st.retry_last < now() - interval '26 hours' and not coalesce(st.retry_busy, false))
    limit greatest(1, least(coalesce(p_limit, 20), 100))
  ) s
$$;

-- Takes the report of one invitation (null: nothing to report, or another run took it): the round's
-- numbers, the retries' numbers, and the host — email, the phone on their account and whether the
-- system's number may write to it — with the invitation's document.
create or replace function public.whatsapp_delivery_report_take(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_cover timestamptz;
  v_retries timestamptz;
  v_round jsonb;
  v_retry jsonb;
  v_round_last timestamptz;
  v_round_busy boolean;
  v_retry_last timestamptz;
  v_retry_busy boolean;
  v_round_due boolean;
  v_retry_due boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('whatsapp_delivery_report:' || p_id::text, 0));
  select r.covers_until, r.retries_until into v_cover, v_retries
  from public.whatsapp_delivery_reports r where r.invitation_id = p_id order by r.created_at desc limit 1;
  v_cover := coalesce(v_cover, '-infinity');
  v_retries := coalesce(v_retries, '-infinity');

  with rows as (
    select 'invitation' as kind, m.created_at, m.limit_retry_at, m.status, coalesce(m.error, '') as error
    from public.whatsapp_messages m where m.invitation_id = p_id
    union all
    select n.template, n.created_at, n.limit_retry_at, n.status, coalesce(n.error, '')
    from public.whatsapp_notices n where n.invitation_id = p_id and n.status <> 'skipped'
  ), round as (
    select * from rows where created_at > v_cover
  ), retry as (
    select * from rows where created_at <= v_cover and limit_retry_at > v_retries
  )
  select
    (select jsonb_build_object(
      'total', count(*),
      'delivered', count(*) filter (where status in ('delivered', 'read')),
      'pending', count(*) filter (where status = 'sent'),
      'retrying', count(*) filter (where status = 'queued' and limit_retry_at is not null),
      'notOnWhatsApp', count(*) filter (where status = 'failed' and error like '131026%'),
      'held', count(*) filter (where status = 'failed' and error like '131049%'),
      'optedOut', count(*) filter (where status = 'failed' and (error like '131050%' or error = 'opted_out')),
      'other', count(*) filter (where status = 'failed' and error not like '131026%' and error not like '131049%'
        and error not like '131050%' and error <> 'opted_out'),
      'kinds', coalesce(jsonb_agg(distinct kind), '[]'::jsonb)
    ) from round),
    (select max(created_at) from round),
    (select coalesce(bool_or(status = 'sending' or (status = 'queued' and limit_retry_at is null)), false) from round),
    (select jsonb_build_object(
      'total', count(*),
      'delivered', count(*) filter (where status in ('delivered', 'read')),
      'pending', count(*) filter (where status = 'sent'),
      'failed', count(*) filter (where status = 'failed'),
      'kinds', coalesce(jsonb_agg(distinct kind), '[]'::jsonb)
    ) from retry),
    (select max(limit_retry_at) from retry),
    (select coalesce(bool_or(status in ('queued', 'sending')), false) from retry)
  into v_round, v_round_last, v_round_busy, v_retry, v_retry_last, v_retry_busy;

  v_round_due := (v_round->>'total')::int > 0 and v_round_last < now() - interval '2 hours' and not v_round_busy;
  v_retry_due := (v_retry->>'total')::int > 0 and v_retry_last < now() - interval '26 hours' and not v_retry_busy;
  if not (v_round_due or v_retry_due) then
    return null;
  end if;
  if not v_round_due then
    v_round := null;
  end if;
  if not v_retry_due then
    v_retry := null;
  end if;
  insert into public.whatsapp_delivery_reports (invitation_id, covers_until, retries_until, totals)
  values (
    p_id,
    case when v_round_due then v_round_last else v_cover end,
    case when v_retry_due then v_retry_last else v_retries end,
    jsonb_build_object('round', v_round, 'retry', v_retry)
  );
  return (
    select jsonb_build_object(
      'invitationId', i.id,
      'round', v_round,
      'retry', v_retry,
      'email', u.email,
      'phone', a.phone,
      'reach', case
        when a.phone is null or a.phone = '' then 'none'
        when not public.whatsapp_capable(a.phone) then 'landline'
        when exists (select 1 from public.whatsapp_opt_outs o where o.phone = a.phone) then 'opted_out'
        else 'ok' end,
      'document', coalesce(i.published, i.draft)
    )
    from public.invitations i
    left join auth.users u on u.id = i.owner_id
    left join public.accounts a on a.user_id = i.owner_id
    where i.id = p_id
  );
end $$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.whatsapp_delivery_report_due(int)',
    'public.whatsapp_delivery_report_take(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
