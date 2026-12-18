-- Temporary (Avihai, Dec 18 2026): guests invited with more than one person who got the old
-- invitation with answer buttons. When such a guest taps "yes", they're asked in WhatsApp how many
-- are coming, and the number they write back is recorded as their answer. Once those invitations are
-- answered this is no longer used (new sends to such guests carry no buttons).

alter table public.invitation_guests add column if not exists wa_count_asked_at timestamptz;

-- the guest was asked in WhatsApp how many are coming
create or replace function public.whatsapp_count_asked(p_guest_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.invitation_guests set wa_count_asked_at = now() where id = p_guest_id;
$$;

-- what the guest-by-id lookup gives, plus the party they were invited with, their phone (and whether
-- it asked to stop), and whether they were asked how many (within the last three days)
create or replace function public.whatsapp_rsvp_guest_by_id(p_guest_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'guestId', g.id, 'name', g.name, 'token', g.token, 'language', g.preferred_language,
    'slug', i.slug, 'published', i.status = 'published', 'document', i.published,
    'invitationId', i.id, 'partySize', g.party_size, 'phone', g.phone,
    'optedOut', exists (select 1 from public.whatsapp_opt_outs o where o.phone = g.phone),
    'countAsked', g.wa_count_asked_at is not null and g.wa_count_asked_at > now() - interval '3 days'
  )
  from public.invitation_guests g
  join public.invitations i on i.id = g.invitation_id
  where g.id = p_guest_id
$$;

-- The number the guest wrote back: coming with p_adults adults and p_children children (both 0: not
-- coming). Only after they were asked; the question is then answered. { ok, attending, adults,
-- children, replaced } or { ok: false, code }.
create or replace function public.whatsapp_rsvp_count(
  p_guest_id uuid, p_adults int, p_children int, p_locale text, p_at timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  g public.invitation_guests;
  r public.rsvp_responses;
  v_attending boolean := coalesce(p_adults, 0) + coalesce(p_children, 0) > 0;
  v_adults int := case when v_attending then greatest(coalesce(p_adults, 0), 0) else 0 end;
  v_children int := case when v_attending then greatest(coalesce(p_children, 0), 0) else 0 end;
begin
  if v_adults > 99 or v_children > 99 then
    raise exception 'invalid count' using errcode = '22023';
  end if;
  select * into g from public.invitation_guests where id = p_guest_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if g.wa_count_asked_at is null or g.wa_count_asked_at <= now() - interval '3 days' then
    return jsonb_build_object('ok', false, 'code', 'not_asked');
  end if;
  select * into r from public.rsvp_responses
    where guest_id = g.id order by updated_at desc, created_at desc limit 1 for update;
  if r.id is not null then
    update public.rsvp_responses set
      attending = v_attending,
      adults_count = v_adults,
      children_count = v_children,
      source = 'guest',
      extra_requested = null
    where id = r.id;
    delete from public.rsvp_attendees a
    where a.response_id = r.id
      and ((a.kind = 'adult' and a.position >= v_adults) or (a.kind = 'child' and a.position >= v_children));
  else
    insert into public.rsvp_responses (
      invitation_id, attending, locale, primary_name, phone, email, adults_count, children_count,
      message, answers, edit_token_hash, guest_id, source
    ) values (
      g.invitation_id, v_attending,
      case when p_locale ~ '^[a-z]{2}$' then p_locale else 'he' end,
      g.name, g.phone, g.email, v_adults, v_children, null, '{}'::jsonb,
      encode(sha256(convert_to(gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), 'hex'),
      g.id, 'guest'
    );
  end if;
  update public.invitation_guests
    set rsvp_maybe_at = null, rsvp_answer_at = coalesce(p_at, now()), wa_count_asked_at = null
  where id = g.id;
  return jsonb_build_object('ok', true, 'attending', v_attending, 'adults', v_adults,
    'children', v_children, 'replaced', r.id is not null);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.whatsapp_count_asked(uuid)',
    'public.whatsapp_rsvp_guest_by_id(uuid)',
    'public.whatsapp_rsvp_count(uuid, int, int, text, timestamptz)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
