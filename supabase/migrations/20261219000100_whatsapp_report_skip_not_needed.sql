-- The host's delivery report counted the sends the system dropped because the guest already had the
-- invitation or answered (error 'not_needed') as messages that weren't delivered (Avihai, Dec 19 2026:
-- Shirel's report said 5 weren't delivered; all 5 were such drops). They're left out of the report now.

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
      -- a send dropped because the guest already had the invitation or answered isn't a miss
      and coalesce(m.error, '') <> 'not_needed'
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
