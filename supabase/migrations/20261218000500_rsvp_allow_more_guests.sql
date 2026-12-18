-- The hosts may let a guest confirm more people than invited (the invitation's RSVP section,
-- allowMoreGuests): their whole family, counted as coming, on a personal link too. The server reads the
-- setting from the published invitation and passes `uncapped` in p_response; without it nothing changes
-- (a guest counts at most their invitation, the rest waits for the host as a request).
-- submit_rsvp as in 20261218000400_whatsapp_hardening.sql, with that one branch.

create or replace function public.submit_rsvp(
  p_invitation_id uuid,
  p_response jsonb,
  p_attendees jsonb,
  p_existing_token_hash text,
  p_new_token_hash text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_linked uuid;
  v_replaced boolean := false;
  v_guest uuid := nullif(p_response->>'guest_id', '')::uuid;
  v_phone text := nullif(p_response->>'phone', '');
  v_new_hash text := p_new_token_hash;
  v_attending boolean := (p_response->>'attending')::boolean;
  v_adults int := coalesce((p_response->>'adults_count')::int, 0);
  v_children int := coalesce((p_response->>'children_count')::int, 0);
  v_extra int := coalesce(nullif(p_response->>'extra_requested', '')::int, 0);
  -- the hosts don't limit the count (the server reads it from the published invitation)
  v_uncapped boolean := coalesce((p_response->>'uncapped')::boolean, false);
  v_party int;
  v_over int;
  v_cut int;
begin
  -- one answer per guest: a tap on a WhatsApp button and the form at the same moment wait for each
  -- other here (whatsapp_rsvp_button takes the same lock) instead of both adding a row
  if v_guest is not null then
    perform 1 from public.invitation_guests where id = v_guest and invitation_id = p_invitation_id for update;
  end if;
  if v_guest is not null and not exists (
    select 1 from public.invitation_guests where id = v_guest and invitation_id = p_invitation_id
  ) then
    v_guest := null;
  end if;

  if p_existing_token_hash is not null then
    select id, guest_id into v_id, v_linked from public.rsvp_responses
      where invitation_id = p_invitation_id and edit_token_hash = p_existing_token_hash
      for update;
    if v_id is not null and v_guest is not null and v_linked is distinct from v_guest then
      v_id := null;
      v_linked := null;
    end if;
  end if;
  if v_id is not null then
    v_new_hash := null; -- the browser keeps its token
  end if;

  -- the general link: the phone of a guest on the list is that guest (a reply being edited is linked to
  -- them only when they have no other reply)
  if v_guest is null and v_linked is null and v_phone is not null then
    select g.id into v_guest from public.invitation_guests g
    where g.invitation_id = p_invitation_id and g.phone = v_phone
      and (v_id is null or not exists (
        select 1 from public.rsvp_responses r where r.guest_id = g.id and r.id <> v_id
      ));
    -- found by the phone: the same lock (a tap at the same moment waits)
    if v_guest is not null then
      perform 1 from public.invitation_guests where id = v_guest for update;
    end if;
  end if;

  -- one reply per guest: answering again replaces it
  if v_id is null and v_guest is not null then
    select id, guest_id into v_id, v_linked from public.rsvp_responses
      where invitation_id = p_invitation_id and guest_id = v_guest
      order by updated_at desc limit 1
      for update;
  end if;

  -- a guest counts at most their invitation; the rest waits for the host
  if not v_attending then
    v_adults := 0;
    v_children := 0;
    v_extra := 0;
  elsif v_uncapped then
    -- everyone the guest confirms is counted: none of them waits as a request
    v_extra := 0;
  elsif v_guest is not null then
    select party_size into v_party from public.invitation_guests where id = v_guest;
    if v_party is not null and v_adults + v_children > v_party then
      v_over := v_adults + v_children - v_party;
      v_cut := least(v_children, v_over);
      v_children := v_children - v_cut;
      v_adults := greatest(1, v_adults - (v_over - v_cut));
      v_extra := v_extra + v_over;
    end if;
  end if;

  if v_id is not null then
    v_replaced := true;
    update public.rsvp_responses set
      attending = v_attending,
      locale = p_response->>'locale',
      primary_name = p_response->>'primary_name',
      phone = p_response->>'phone',
      email = p_response->>'email',
      adults_count = v_adults,
      children_count = v_children,
      message = p_response->>'message',
      answers = coalesce(p_response->'answers', '{}'::jsonb),
      ip_hash = p_response->>'ip_hash',
      guest_id = coalesce(v_guest, guest_id),
      edit_token_hash = coalesce(v_new_hash, edit_token_hash),
      source = 'guest',
      extra_requested = nullif(least(v_extra, 99), 0)
    where id = v_id;
    delete from public.rsvp_attendees where response_id = v_id;
  else
    insert into public.rsvp_responses (
      invitation_id, attending, locale, primary_name, phone, email, adults_count, children_count,
      message, answers, edit_token_hash, ip_hash, guest_id, source, extra_requested
    ) values (
      p_invitation_id,
      v_attending,
      p_response->>'locale',
      p_response->>'primary_name',
      p_response->>'phone',
      p_response->>'email',
      v_adults,
      v_children,
      p_response->>'message',
      coalesce(p_response->'answers', '{}'::jsonb),
      p_new_token_hash,
      p_response->>'ip_hash',
      v_guest,
      'guest',
      nullif(least(v_extra, 99), 0)
    ) returning id into v_id;
  end if;

  -- the people counted (those beyond the invitation wait with the request, without their details)
  insert into public.rsvp_attendees (
    response_id, kind, position, first_name, last_name, full_name, age, phone, email, dietary, dietary_notes
  )
  select v_id, a.kind, a.position, a.first_name, a.last_name, a.full_name, a.age, a.phone, a.email,
         coalesce(a.dietary, '{}'), a.dietary_notes
  from jsonb_to_recordset(coalesce(p_attendees, '[]'::jsonb)) as a(
    kind text, position int, first_name text, last_name text, full_name text, age int,
    phone text, email text, dietary text[], dietary_notes text
  )
  where (a.kind = 'adult' and a.position < v_adults) or (a.kind = 'child' and a.position < v_children);

  return jsonb_build_object('id', v_id, 'replaced', v_replaced);
end $$;

