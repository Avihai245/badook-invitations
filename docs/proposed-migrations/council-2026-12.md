# Proposed migrations (owner approval needed; NOT applied anywhere)

Verify each function's production definition (read-only) before proposing; the bodies below are the local
(= all migrations applied) definitions with the change marked.

## m49-d1 — the daily digest also lists answers the host set by hand
```sql
create or replace function public.rsvp_digest_due_local(p_now timestamptz, p_hour int)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'slug', i.slug, 'email', u.email,
      'document', coalesce(i.published, i.draft),
      'since', s.since,
      'responses', (
        select jsonb_agg(jsonb_build_object(
            'name', r.primary_name, 'attending', r.attending,
            'adults', r.adults_count, 'children', r.children_count, 'createdAt', r.created_at
          ) order by r.created_at)
        from public.rsvp_responses r
        where r.invitation_id = i.id and r.source = 'guest'               -- new
          and r.updated_at > s.since and r.updated_at <= p_now
      )
    )), '[]'::jsonb)
  from public.invitation_notifications n
  join public.invitations i on i.id = n.invitation_id
  join auth.users u on u.id = i.owner_id
  cross join lateral (
    select case when public.time_zone_ok(coalesce(i.published, i.draft)->>'timezone')
      then coalesce(i.published, i.draft)->>'timezone' else 'Asia/Jerusalem' end as tz
  ) z
  cross join lateral (
    select (date_trunc('day', p_now at time zone z.tz) + make_interval(hours => p_hour)) at time zone z.tz as morning
  ) m
  cross join lateral (select coalesce(n.digest_sent_at, p_now - interval '1 day') as since) s
  where n.mode = 'digest'
    and p_now >= m.morning
    and (n.digest_sent_at is null or n.digest_sent_at < m.morning)
    and exists (
      select 1 from public.rsvp_responses r
      where r.invitation_id = i.id and r.source = 'guest'                 -- new
        and r.updated_at > s.since and r.updated_at <= p_now
    )
$$;
```

## m39-d1 — deleting guests leaves the answers the host set for them (still counted)
```sql
create or replace function public.delete_guests(p_id uuid, p_owner_id uuid, p_guest_ids uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not exists (select 1 from public.invitations where id = p_id and owner_id = p_owner_id) then
    return null;
  end if;
  -- an answer the host set for a guest goes with the guest; a guest's own reply stays (unlinked)
  delete from public.rsvp_responses
  where invitation_id = p_id and source = 'host' and guest_id = any(p_guest_ids);   -- new
  delete from public.invitation_guests where invitation_id = p_id and id = any(p_guest_ids);
  get diagnostics n = row_count;
  return n;
end $$;
```

## m64-d0 — the station's "families arrived" counts families that are no longer expected
```sql
create or replace function public.checkin_totals(p_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  with u as (
    select x.id, x.seats, x.status,
           exists (select 1 from public.seat_assignments a where a.unit_id = x.id) as seated
    from public.seating_unit_rows(p_id) x
  ), arr as (
    select c.unit_id, sum(c.count)::int as arrived
    from public.checkins c where c.invitation_id = p_id and c.deleted_at is null
    group by c.unit_id
  )
  select jsonb_build_object(
    'expected', coalesce(sum(u.seats) filter (where u.status = 'confirmed' or (u.status = 'pending' and u.seated)), 0),
    'parties', count(*) filter (where u.seats > 0 and (u.status = 'confirmed' or (u.status = 'pending' and u.seated))),
    'arrived', coalesce(sum(arr.arrived), 0),
    'arrivedParties', count(arr.unit_id) filter (                         -- changed
      where u.seats > 0 and (u.status = 'confirmed' or (u.status = 'pending' and u.seated)))
  )
  from u left join arr on arr.unit_id = u.id
$$;
```

## m50-d0 — no way to issue a guest a new personal link (new RPC + route + menu item)
```sql
create function public.guest_new_token(p_id uuid, p_owner uuid, p_guest uuid, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare g public.invitation_guests;
begin
  if not exists (select 1 from public.invitations where id = p_id and owner_id = p_owner) then return null; end if;
  update public.invitation_guests set token = p_token where id = p_guest and invitation_id = p_id returning * into g;
  if not found then return null; end if;
  return public.guest_json(g);
end $$;
revoke all on function public.guest_new_token(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.guest_new_token(uuid, uuid, uuid, text) to service_role;
```
(plus app code: an API route that generates the token, the RPC in the local stand-in's allowlist, a
"קישור חדש" item with confirmation in the guest row's ⋯ menu — only after the function exists.)

## r41-n0 / r42-n1 — an atomic import (the phone fill moves inside import_guests)
```sql
-- Proposed (owner decision, not applied): the import gives a phone to a guest on the list by name only,
-- inside its own transaction, so a refused import (guest_limit) leaves every guest as they were.
-- With it, importGuests() in src/features/invitations/server/guests.ts no longer needs fillPhones /
-- unfillPhones (one RPC call).
create or replace function public.import_guests(p_id uuid, p_owner_id uuid, p_rows jsonb, p_max int)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_match uuid;
  v_seen uuid[] := '{}';
  v_added int := 0;
  v_updated int := 0;
  v_total int;
begin
  if not exists (select 1 from public.invitations where id = p_id and owner_id = p_owner_id) then
    return null;
  end if;
  for r in
    select * from jsonb_to_recordset(p_rows) as x(
      name text, phone text, email text, "partySize" int, "group" text, language text, token text
    )
  loop
    v_match := null;
    if r.phone is not null then
      select g.id into v_match from public.invitation_guests g
      where g.invitation_id = p_id and g.phone = r.phone;
    end if;
    -- no guest with this phone (or a row without one): a guest of this name who has no phone yet,
    -- one with the row's e-mail first, each guest once
    if v_match is null then
      select g.id into v_match from public.invitation_guests g
      where g.invitation_id = p_id and g.phone is null
        and public.guest_name_key(g.name) = public.guest_name_key(r.name)
        and (r.email is null or g.email is null or g.email = r.email)
        and g.id <> all (v_seen)
      order by g.email is not distinct from r.email desc, g.seq
      limit 1;
    end if;
    if v_match is not null then
      update public.invitation_guests set
        name = r.name, phone = coalesce(phone, r.phone), email = coalesce(r.email, email),
        party_size = coalesce(r."partySize", party_size), group_name = coalesce(r."group", group_name),
        preferred_language = coalesce(nullif(r.language, ''), preferred_language)
      where id = v_match;
      v_updated := v_updated + 1;
    else
      insert into public.invitation_guests
        (invitation_id, name, phone, email, party_size, group_name, preferred_language, token)
      values (p_id, r.name, r.phone, r.email, r."partySize", r."group", nullif(r.language, ''), r.token)
      returning id into v_match;
      v_added := v_added + 1;
    end if;
    v_seen := v_seen || v_match;
  end loop;
  select count(*) into v_total from public.invitation_guests where invitation_id = p_id;
  if v_total > p_max then
    raise exception 'guest_limit' using errcode = 'P0001';
  end if;
  return jsonb_build_object('added', v_added, 'updated', v_updated, 'total', v_total);
end $$;
```
