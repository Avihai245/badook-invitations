-- A manual send set for later (docs/whatsapp-setup.md §21): the host picks the message and the guests
-- on the "send" tab, and a date and time instead of "now". At that moment it goes exactly as "send now"
-- would have (features/whatsapp/hub.ts sendMessages: the template's rules, the guests' reach, credits
-- taken then); until then the host sees it and can cancel it. One that can't go (no credits, the
-- invitation unpublished…) is marked with why and the host is emailed.

create table if not exists public.whatsapp_scheduled_sends (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references public.invitations(id) on delete cascade,
  owner_id uuid not null,
  kind text not null check (kind in ('invitation', 'reminder', 'event_reminder', 'event_update', 'thanks', 'album')),
  guest_ids uuid[] not null check (cardinality(guest_ids) between 1 and 5000),
  resend boolean not null default false,
  send_at timestamptz not null,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'running', 'done', 'failed', 'cancelled')),
  outcome jsonb,
  ran_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists whatsapp_scheduled_sends_due
  on public.whatsapp_scheduled_sends (send_at) where status = 'scheduled';
create index if not exists whatsapp_scheduled_sends_invitation
  on public.whatsapp_scheduled_sends (invitation_id, send_at);
alter table public.whatsapp_scheduled_sends enable row level security;
revoke all on public.whatsapp_scheduled_sends from anon, authenticated;

-- Set one: the owner's invitation, at least two minutes ahead, at most 20 waiting per invitation.
create or replace function public.whatsapp_scheduled_add(
  p_id uuid, p_owner uuid, p_kind text, p_guest_ids uuid[], p_resend boolean, p_at timestamptz
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_guests uuid[];
begin
  if not exists (select 1 from public.invitations where id = p_id and owner_id = p_owner) then
    return null;
  end if;
  if p_at < now() + interval '2 minutes' then
    return jsonb_build_object('ok', false, 'code', 'past');
  end if;
  if p_at > now() + interval '400 days' then
    return jsonb_build_object('ok', false, 'code', 'far');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('whatsapp_scheduled:' || p_id::text, 0));
  if (select count(*) from public.whatsapp_scheduled_sends
      where invitation_id = p_id and status = 'scheduled') >= 20 then
    return jsonb_build_object('ok', false, 'code', 'too_many');
  end if;
  -- the invitation's own guests only
  select coalesce(array_agg(g.id), '{}') into v_guests
  from public.invitation_guests g where g.invitation_id = p_id and g.id = any(p_guest_ids);
  if cardinality(v_guests) = 0 then
    return jsonb_build_object('ok', false, 'code', 'nobody');
  end if;
  insert into public.whatsapp_scheduled_sends (invitation_id, owner_id, kind, guest_ids, resend, send_at)
  values (p_id, p_owner, p_kind, v_guests, coalesce(p_resend, false), p_at)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'guests', cardinality(v_guests));
end $$;

create or replace function public.whatsapp_scheduled_cancel(p_id uuid, p_owner uuid, p_send uuid)
returns boolean
language sql security definer set search_path = '' as $$
  with c as (
    update public.whatsapp_scheduled_sends s set status = 'cancelled', ran_at = now()
    where s.id = p_send and s.invitation_id = p_id and s.status = 'scheduled'
      and exists (select 1 from public.invitations i where i.id = p_id and i.owner_id = p_owner)
    returning 1
  )
  select exists (select 1 from c)
$$;

-- The invitation's sends set for later, and those of the last week that ran or failed.
create or replace function public.whatsapp_scheduled_list(p_id uuid, p_owner uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'kind', s.kind, 'guests', cardinality(s.guest_ids), 'sendAt', s.send_at,
      'status', s.status, 'outcome', s.outcome) order by s.send_at), '[]'::jsonb)
  from public.whatsapp_scheduled_sends s
  where s.invitation_id = p_id
    and exists (select 1 from public.invitations i where i.id = p_id and i.owner_id = p_owner)
    and (s.status in ('scheduled', 'running') or (s.status in ('done', 'failed') and s.send_at > now() - interval '7 days'))
$$;

-- The sends whose time has come, each taken once. One more than 12 hours late (the scheduler was
-- down) doesn't go: it fails as 'late'. One stuck running for 15 minutes fails as 'timeout'.
create or replace function public.whatsapp_scheduled_claim(p_limit int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  update public.whatsapp_scheduled_sends set status = 'failed', outcome = jsonb_build_object('code', 'timeout')
  where status = 'running' and ran_at < now() - interval '15 minutes';
  with late as (
    update public.whatsapp_scheduled_sends set status = 'failed', ran_at = now(),
      outcome = jsonb_build_object('code', 'late')
    where status = 'scheduled' and send_at < now() - interval '12 hours'
    returning id
  ), picked as (
    select s.id from public.whatsapp_scheduled_sends s
    where s.status = 'scheduled' and s.send_at <= now() and s.id not in (select id from late)
    order by s.send_at
    limit greatest(1, least(coalesce(p_limit, 10), 50))
    for update skip locked
  ), claimed as (
    update public.whatsapp_scheduled_sends s set status = 'running', ran_at = now()
    from picked where s.id = picked.id
    returning s.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'invitationId', c.invitation_id, 'ownerId', c.owner_id, 'ownerEmail', u.email,
      'kind', c.kind, 'guestIds', to_jsonb(c.guest_ids), 'resend', c.resend, 'sendAt', c.send_at)), '[]'::jsonb)
    into v
  from claimed c
  left join auth.users u on u.id = c.owner_id;
  return v;
end $$;

-- How it went; for one that failed, whom to tell (the owner's email) and the invitation.
create or replace function public.whatsapp_scheduled_done(p_send uuid, p_status text, p_outcome jsonb)
returns jsonb
language sql security definer set search_path = '' as $$
  with d as (
    update public.whatsapp_scheduled_sends set status = p_status, outcome = p_outcome
    where id = p_send and status = 'running' and p_status in ('done', 'failed')
    returning *
  )
  select jsonb_build_object('email', u.email, 'invitationId', d.invitation_id, 'kind', d.kind,
      'guests', cardinality(d.guest_ids), 'sendAt', d.send_at, 'document', coalesce(i.published, i.draft))
  from d
  join public.invitations i on i.id = d.invitation_id
  left join auth.users u on u.id = d.owner_id
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.whatsapp_scheduled_add(uuid, uuid, text, uuid[], boolean, timestamptz)',
    'public.whatsapp_scheduled_cancel(uuid, uuid, uuid)',
    'public.whatsapp_scheduled_list(uuid, uuid)',
    'public.whatsapp_scheduled_claim(int)',
    'public.whatsapp_scheduled_done(uuid, text, jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
