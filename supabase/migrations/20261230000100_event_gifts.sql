-- The RSVP gift: a venue in Badook Events gives the "event management" gift to a customer who contacted
-- it through Badook and closed an event with it (docs/partner-api.md, src/features/gifts). One gift per
-- deal, for one event: seating by hand, planning, every design and 300 guests, until 30 days after the
-- event (the app's rules: features/flags/features.ts GIFT_FEATURES, features/billing/plans.ts GIFT_LIMITS).
--
-- The venue holds a personal link, never a way into the customer's account: whoever opens it signs up
-- (or in) themselves and takes the gift. Nothing about the customer is kept here until they do.
--
-- APPLY THIS BEFORE deploying the code that reads it; without that code it changes nothing.

begin;

create table public.event_gifts (
  id uuid primary key default gen_random_uuid(),
  -- the partner that gave it ('partner:badook-events') and its own id for the deal: one gift each
  source text not null check (char_length(source) between 1 and 60),
  external_id text not null check (char_length(external_id) between 1 and 200),
  venue_id uuid not null references public.partner_venues (id) on delete cascade,
  -- the link's secret (made by the server)
  token text not null unique check (token ~ '^[A-Za-z0-9_-]{24,64}$'),
  created_by jsonb,
  -- the last moment it can be taken
  claim_until timestamptz not null,
  claimed_by uuid references auth.users (id) on delete set null,
  claimed_at timestamptz,
  -- the event it is for (null: not taken yet, or waiting for the event its owner creates next)
  invitation_id uuid references public.invitations (id) on delete set null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index event_gifts_external on public.event_gifts (source, external_id);
create unique index event_gifts_invitation on public.event_gifts (invitation_id) where invitation_id is not null;
create index event_gifts_claimed_by on public.event_gifts (claimed_by) where claimed_by is not null;
create index event_gifts_venue_id on public.event_gifts (venue_id);
alter table public.event_gifts enable row level security;
revoke all on public.event_gifts from anon, authenticated;

-- The date of the event: the later of what guests see and what the host is editing, null when neither has
-- a proper date. The same rule as free_media_event_date, but its own: that file (*_free_plan_media.sql)
-- also turns the deletion of old uploads on, so this one must not wait for it.
create function public.event_gift_event_date(i public.invitations) returns date
language sql stable set search_path = '' as $$
  select max(d::date) from (values (i.draft#>>'{event,date}'), (i.published#>>'{event,date}')) v(d)
  where d ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$'
$$;

-- When an event's gift ends: midnight (Israel) after the 30th day past the event; an event with no
-- proper date, 18 months after it was taken. Never more than three years after it was taken, whatever
-- date the event is given.
create function public.event_gift_until(g public.event_gifts, i public.invitations) returns timestamptz
language sql stable set search_path = '' as $$
  select least(
    coalesce(
      (public.event_gift_event_date(i) + 31)::timestamp at time zone 'Asia/Jerusalem',
      g.claimed_at + interval '18 months'
    ),
    g.claimed_at + interval '3 years'
  )
$$;

-- The gift of a deal: opened once, the same one on every later call. null for an unknown venue.
create function public.event_gift_open(
  p_source text, p_external_id text, p_venue text, p_token text, p_event_date date, p_by jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_venue uuid;
  g public.event_gifts;
  v_created boolean := false;
begin
  select id into v_venue from public.partner_venues where source = p_source and external_id = p_venue;
  if v_venue is null then return null; end if;
  insert into public.event_gifts (source, external_id, venue_id, token, created_by, claim_until)
  values (
    p_source, p_external_id, v_venue, p_token, p_by,
    greatest(
      now() + interval '18 months',
      case when p_event_date is not null then (least(p_event_date, current_date + 1095) + 31)::timestamptz end
    )
  )
  on conflict (source, external_id) do nothing
  returning * into g;
  if found then
    v_created := true;
  else
    select * into g from public.event_gifts where source = p_source and external_id = p_external_id;
    -- another venue's deal under the same id: not this venue's gift
    if g.venue_id <> v_venue then return null; end if;
  end if;
  return jsonb_build_object(
    'created', v_created, 'token', g.token, 'claimed', g.claimed_at is not null,
    'revoked', g.revoked_at is not null
  );
end $$;

-- What the link's page shows: who gave it and whether it can still be taken. null for an unknown link.
create function public.event_gift_view(p_token text, p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'venue', v.name,
    'status', case
      when g.revoked_at is not null then 'ended'
      when g.claimed_at is not null and g.claimed_by = p_user then 'mine'
      when g.claimed_at is not null then 'taken'
      when g.claim_until <= now() then 'ended'
      else 'open' end,
    'invitationId', case when g.claimed_by = p_user then g.invitation_id end
  )
  from public.event_gifts g
  join public.partner_venues v on v.id = g.venue_id
  where g.token = p_token
$$;

-- p_user takes the gift, for one of their events (p_invitation) or for the next one they create (null).
-- One that waits for an event can still be given to an existing one.
create function public.event_gift_claim(p_token text, p_user uuid, p_invitation uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  g public.event_gifts;
begin
  select * into g from public.event_gifts where token = p_token for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if g.revoked_at is not null then return jsonb_build_object('ok', false, 'code', 'ended'); end if;
  if g.claimed_at is not null and g.claimed_by is distinct from p_user then
    return jsonb_build_object('ok', false, 'code', 'taken');
  end if;
  if g.claimed_at is null and g.claim_until <= now() then
    return jsonb_build_object('ok', false, 'code', 'ended');
  end if;
  -- already on an event: it stays there
  if g.invitation_id is not null then
    return jsonb_build_object('ok', true, 'invitationId', g.invitation_id);
  end if;
  if p_invitation is not null then
    if not exists (
      select 1 from public.invitations
      where id = p_invitation and owner_id = p_user and status <> 'archived' and event_type <> 'save_the_date'
    ) then
      return jsonb_build_object('ok', false, 'code', 'bad_event');
    end if;
    if exists (select 1 from public.event_gifts where invitation_id = p_invitation) then
      return jsonb_build_object('ok', false, 'code', 'has_gift');
    end if;
  end if;
  update public.event_gifts
  set claimed_by = p_user, claimed_at = coalesce(claimed_at, now()), invitation_id = p_invitation
  where id = g.id;
  -- the venue's floor plan, when it sent one, is where this host's seating starts
  insert into public.partner_venue_users (user_id, venue_id) values (p_user, g.venue_id)
  on conflict (user_id) do nothing;
  return jsonb_build_object('ok', true, 'invitationId', p_invitation);
end $$;

-- A gift that waits goes to the next event its owner creates (a save-the-date is not the event).
create function public.event_gift_attach() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.event_gifts set invitation_id = new.id
  where id = (
    select id from public.event_gifts
    where claimed_by = new.owner_id and invitation_id is null and revoked_at is null
    order by claimed_at limit 1
    for update skip locked
  );
  return null;
end $$;
create trigger invitations_event_gift after insert on public.invitations
  for each row when (new.event_type <> 'save_the_date') execute function public.event_gift_attach();

-- As before (*_invitation_features.sql), with the event's gift while it is in force.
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
    )
  )
  from public.invitations i
  join auth.users u on u.id = i.owner_id
  left join public.accounts a on a.user_id = i.owner_id
  where i.id = p_id
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.event_gift_event_date(public.invitations)',
    'public.event_gift_until(public.event_gifts, public.invitations)',
    'public.event_gift_open(text, text, text, text, date, jsonb)',
    'public.event_gift_view(text, uuid)',
    'public.event_gift_claim(text, uuid, uuid)',
    'public.event_gift_attach()'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

commit;
