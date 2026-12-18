-- WhatsApp delivery, end to end (docs/whatsapp-setup.md §19):
--   · Meta's per-person cap on marketing messages (131049) is not the end of a message: it goes back to
--     the queue once, 24 hours later (Meta's own advice), still charged; a second 131049 fails it and
--     the credit goes back. The sender skips a retry whose event has started (features/whatsapp).
--   · A late "sent" or "delivered" never turns a failed message back into a sent one.
--   · Guests answer from WhatsApp itself: the invitation and the RSVP follow-up carry quick-reply
--     buttons (coming / not coming / not sure yet). A tap is the guest's own answer (source 'guest'),
--     recorded here; "not sure yet" marks the guest (rsvp_maybe_at) and keeps the follow-ups coming.
--   · What guests write to the system's number is kept (whatsapp_inbound): the host sees it, a tap is
--     handled once however often Meta delivers it, and the automatic reply goes once a day at most.
--   · An RSVP follow-up also sends the invitation to whoever doesn't have it yet (it failed, the guest
--     was added later): nobody falls out of the sequence because the first message didn't reach them.
--   · The WhatsApp section shows who didn't get a message and why, with what the host needs to send it
--     from their own WhatsApp, the guests' replies, and who isn't sure yet.

-- ─── columns ────────────────────────────────────────────────────────────────────────────────────

alter table public.whatsapp_messages add column if not exists limit_retry_at timestamptz;
alter table public.whatsapp_notices add column if not exists limit_retry_at timestamptz;
alter table public.invitation_guests add column if not exists rsvp_maybe_at timestamptz;
comment on column public.whatsapp_messages.limit_retry_at is
  'Meta held the message back (131049, its per-person marketing cap): queued again 24 hours later, once.';
comment on column public.invitation_guests.rsvp_maybe_at is
  'The guest tapped "not sure yet" in WhatsApp (shown to the host until they answer).';

-- ─── guests' messages to the system's number ───────────────────────────────────────────────────

create table if not exists public.whatsapp_inbound (
  wa_message_id text primary key check (char_length(wa_message_id) <= 200),
  phone text not null check (phone ~ '^\+[1-9][0-9]{6,14}$'),
  invitation_id uuid references public.invitations(id) on delete cascade,
  guest_id uuid references public.invitation_guests(id) on delete set null,
  kind text not null check (kind in ('text', 'button', 'other')),
  body text check (body is null or char_length(body) <= 2000),
  payload text check (payload is null or char_length(payload) <= 200),
  replied_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists whatsapp_inbound_invitation on public.whatsapp_inbound (invitation_id, created_at desc);
create index if not exists whatsapp_inbound_phone on public.whatsapp_inbound (phone, created_at desc);
alter table public.whatsapp_inbound enable row level security;
revoke all on public.whatsapp_inbound from anon, authenticated;

-- Keeps a guest's message once (Meta may deliver it again: { new: false }), linked to the invitation
-- it answers — the message it replies to (p_context), else the latest the system sent that phone in
-- the last 30 days — with whether the phone got an automatic reply in the last day.
create or replace function public.whatsapp_inbound_record(
  p_wa_id text, p_phone text, p_kind text, p_body text, p_payload text, p_context text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_inv uuid;
  v_guest uuid;
begin
  insert into public.whatsapp_inbound (wa_message_id, phone, kind, body, payload)
  values (p_wa_id, p_phone, p_kind, left(p_body, 2000), left(p_payload, 200))
  on conflict (wa_message_id) do nothing;
  if not found then
    return jsonb_build_object('new', false);
  end if;
  select x.invitation_id, x.guest_id into v_inv, v_guest from (
    select m.invitation_id, m.guest_id, 0 as pri, m.created_at from public.whatsapp_messages m
    where p_context is not null and m.wa_message_id = p_context
    union all
    select n.invitation_id, n.guest_id, 0, n.created_at from public.whatsapp_notices n
    where p_context is not null and n.wa_message_id = p_context
    union all
    select m.invitation_id, m.guest_id, 1, m.created_at from public.whatsapp_messages m
    where m.to_phone = p_phone and m.created_at > now() - interval '30 days'
    union all
    select n.invitation_id, n.guest_id, 1, n.created_at from public.whatsapp_notices n
    where n.to_phone = p_phone and n.created_at > now() - interval '30 days'
  ) x
  order by x.pri, x.created_at desc
  limit 1;
  update public.whatsapp_inbound set invitation_id = v_inv, guest_id = v_guest where wa_message_id = p_wa_id;
  return jsonb_build_object(
    'new', true,
    'invitationId', v_inv,
    'guestId', v_guest,
    'repliedToday', exists (
      select 1 from public.whatsapp_inbound i
      where i.phone = p_phone and i.replied_at > now() - interval '24 hours'
    )
  );
end $$;

create or replace function public.whatsapp_inbound_replied(p_wa_id text) returns void
language sql security definer set search_path = '' as $$
  update public.whatsapp_inbound set replied_at = now() where wa_message_id = p_wa_id
$$;

-- ─── answers from WhatsApp's buttons ────────────────────────────────────────────────────────────

-- The guest a button's token names, with what the answer needs: their phone (the tap must come from
-- it), their party, their language, the invitation and its published document, and their answer now.
create or replace function public.whatsapp_rsvp_guest(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'guestId', g.id,
    'name', g.name,
    'phone', g.phone,
    'partySize', g.party_size,
    'language', g.preferred_language,
    'token', g.token,
    'invitationId', i.id,
    'slug', i.slug,
    'published', i.status = 'published',
    'document', i.published,
    'attending', (
      select r.attending from public.rsvp_responses r where r.guest_id = g.id
      order by r.updated_at desc, r.created_at desc limit 1
    ),
    'adults', (
      select r.adults_count + r.children_count from public.rsvp_responses r where r.guest_id = g.id
      order by r.updated_at desc, r.created_at desc limit 1
    )
  )
  from public.invitation_guests g
  join public.invitations i on i.id = g.invitation_id
  where g.token = p_token
$$;

-- The same, by the guest's id (a guest who wrote to the system's number).
create or replace function public.whatsapp_rsvp_guest_by_id(p_guest_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'guestId', g.id, 'name', g.name, 'token', g.token, 'language', g.preferred_language,
    'slug', i.slug, 'published', i.status = 'published', 'document', i.published
  )
  from public.invitation_guests g
  join public.invitations i on i.id = g.invitation_id
  where g.id = p_guest_id
$$;

-- A guest's answer from a button: 'yes' (coming — as many as they were invited with, or the count
-- they gave before), 'no', 'maybe' (marked; an answer they gave stays). The guest's row is locked, so
-- two taps at once make one reply. { ok, answer, attending, count, replaced }.
create or replace function public.whatsapp_rsvp_button(p_guest_id uuid, p_answer text, p_locale text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  g public.invitation_guests;
  r public.rsvp_responses;
  v_adults int;
  v_children int;
begin
  if p_answer not in ('yes', 'no', 'maybe') then
    raise exception 'invalid answer' using errcode = '22023';
  end if;
  select * into g from public.invitation_guests where id = p_guest_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  select * into r from public.rsvp_responses
    where guest_id = g.id order by updated_at desc, created_at desc limit 1 for update;

  if p_answer = 'maybe' then
    if r.id is null then
      update public.invitation_guests set rsvp_maybe_at = now() where id = g.id;
    end if;
    return jsonb_build_object('ok', true, 'answer', 'maybe', 'attending', r.attending,
      'count', case when r.attending then r.adults_count + r.children_count end, 'replaced', false);
  end if;

  if p_answer = 'yes' then
    if r.id is not null and r.attending and r.adults_count + r.children_count > 0 then
      v_adults := r.adults_count;
      v_children := r.children_count;
    else
      v_adults := greatest(coalesce(g.party_size, 1), 1);
      v_children := 0;
    end if;
  else
    v_adults := 0;
    v_children := 0;
  end if;

  if r.id is not null then
    update public.rsvp_responses set
      attending = (p_answer = 'yes'),
      adults_count = v_adults,
      children_count = v_children,
      source = 'guest',
      extra_requested = case when p_answer = 'yes' then extra_requested end
    where id = r.id;
    delete from public.rsvp_attendees a
    where a.response_id = r.id
      and ((a.kind = 'adult' and a.position >= v_adults) or (a.kind = 'child' and a.position >= v_children));
  else
    insert into public.rsvp_responses (
      invitation_id, attending, locale, primary_name, phone, email, adults_count, children_count,
      message, answers, edit_token_hash, guest_id, source
    ) values (
      g.invitation_id, p_answer = 'yes',
      case when p_locale ~ '^[a-z]{2}$' then p_locale else 'he' end,
      g.name, g.phone, g.email, v_adults, v_children, null, '{}'::jsonb,
      -- nobody holds this token: the guest's own link finds the reply by the guest
      encode(sha256(convert_to(gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), 'hex'),
      g.id, 'guest'
    );
  end if;
  update public.invitation_guests set rsvp_maybe_at = null where id = g.id and rsvp_maybe_at is not null;
  return jsonb_build_object('ok', true, 'answer', p_answer, 'attending', p_answer = 'yes',
    'count', v_adults + v_children, 'replaced', r.id is not null);
end $$;

-- ─── statuses: Meta's per-person cap, and no late "sent" over a failure ──────────────────────────

create or replace function public.whatsapp_status(p_wa_id text, p_status text, p_error text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  m public.whatsapp_messages;
  rank_of constant jsonb := '{"queued":0,"sending":1,"sent":2,"delivered":3,"read":4,"failed":1}';
begin
  select * into m from public.whatsapp_messages where wa_message_id = p_wa_id for update;
  if not found or p_status not in ('sent', 'delivered', 'read', 'failed') then
    return false;
  end if;
  if p_status = 'failed' then
    if m.status = 'read' then
      return false;
    end if;
  elsif m.status = 'failed' or (rank_of->>p_status)::int <= (rank_of->>m.status)::int then
    return false;
  end if;
  -- held back by Meta's per-person marketing cap: once more, a day later
  if p_status = 'failed' and p_error like '131049%' and m.status not in ('delivered', 'read')
     and m.limit_retry_at is null then
    update public.whatsapp_messages set
      status = 'queued', wa_message_id = null, claimed_at = null, error = left(p_error, 300),
      next_attempt_at = now() + interval '24 hours', limit_retry_at = now()
    where id = m.id;
    update public.invitation_guests set send_status = 'queued', send_error = left(p_error, 300)
    where id = m.guest_id and send_channel = 'whatsapp';
    return true;
  end if;
  update public.whatsapp_messages set status = p_status, error = left(p_error, 300) where id = m.id;
  update public.invitation_guests set send_status = p_status, send_error = left(p_error, 300)
  where id = m.guest_id and send_channel = 'whatsapp';
  if p_status = 'failed' then
    if m.status not in ('delivered', 'read') then
      perform public.whatsapp_refund(m.id);
    end if;
    if p_error like '131050%' then
      perform public.whatsapp_opt_out(m.to_phone, 'meta');
    end if;
  end if;
  return true;
end $$;

create or replace function public.whatsapp_notice_status(p_wa_id text, p_status text, p_error text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  m public.whatsapp_notices;
  rank_of constant jsonb := '{"queued":0,"sending":1,"sent":2,"delivered":3,"read":4,"failed":1,"skipped":1}';
begin
  select * into m from public.whatsapp_notices where wa_message_id = p_wa_id for update;
  if not found or p_status not in ('sent', 'delivered', 'read', 'failed') then
    return false;
  end if;
  if p_status = 'failed' then
    if m.status = 'read' then
      return false;
    end if;
  elsif m.status = 'failed' or (rank_of->>p_status)::int <= (rank_of->>m.status)::int then
    return false;
  end if;
  if p_status = 'failed' and p_error like '131049%' and m.status not in ('delivered', 'read')
     and m.limit_retry_at is null then
    update public.whatsapp_notices set
      status = 'queued', wa_message_id = null, claimed_at = null, error = left(p_error, 300),
      next_attempt_at = now() + interval '24 hours', limit_retry_at = now()
    where id = m.id;
    return true;
  end if;
  update public.whatsapp_notices set status = p_status, error = left(p_error, 300) where id = m.id;
  if p_status = 'failed' then
    if m.status not in ('delivered', 'read') then
      perform public.whatsapp_notice_refund(m.id);
    end if;
    if p_error like '131050%' then
      perform public.whatsapp_opt_out(m.to_phone, 'meta');
    end if;
  end if;
  return true;
end $$;

-- ─── claims: a retry says so (the sender skips it when the event has started) ──────────────────

create or replace function public.whatsapp_claim(p_id uuid, p_limit int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
  v_msg uuid;
begin
  for v_msg in
    select m.id from public.whatsapp_messages m
    where (p_id is null or m.invitation_id = p_id)
      and m.status = 'sending' and m.claimed_at < now() - interval '10 minutes'
    for update skip locked
  loop
    perform public.whatsapp_result(v_msg, null, 'timeout');
  end loop;
  for v_msg in
    select m.id from public.whatsapp_messages m
    where (p_id is null or m.invitation_id = p_id) and m.status = 'queued'
      and exists (select 1 from public.whatsapp_opt_outs o where o.phone = m.to_phone)
    for update skip locked
  loop
    update public.whatsapp_messages set status = 'sending', claimed_at = now() where id = v_msg;
    perform public.whatsapp_result(v_msg, null, 'opted_out');
  end loop;
  with picked as (
    select m.id from public.whatsapp_messages m
    where (p_id is null or m.invitation_id = p_id)
      and m.status = 'queued' and (m.next_attempt_at is null or m.next_attempt_at <= now())
    order by coalesce(m.next_attempt_at, m.created_at), m.created_at
    limit p_limit
    for update skip locked
  ), claimed as (
    update public.whatsapp_messages m set status = 'sending', claimed_at = now(), attempts = m.attempts + 1
    from picked where m.id = picked.id
    returning m.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id,
      'invitationId', c.invitation_id,
      'toPhone', c.to_phone,
      'attempts', c.attempts,
      'retried', c.limit_retry_at is not null,
      'guestName', g.name,
      'guestToken', g.token,
      'guestLanguage', g.preferred_language,
      'slug', i.slug,
      'document', i.published
    )), '[]'::jsonb) into v
  from claimed c
  join public.invitations i on i.id = c.invitation_id
  left join public.invitation_guests g on g.id = c.guest_id;
  return v;
end $$;

create or replace function public.whatsapp_notice_claim(p_id uuid, p_limit int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
  v_msg uuid;
begin
  for v_msg in
    select n.id from public.whatsapp_notices n
    where (p_id is null or n.invitation_id = p_id)
      and n.status = 'sending' and n.claimed_at < now() - interval '10 minutes'
    for update skip locked
  loop
    perform public.whatsapp_notice_result(v_msg, null, 'timeout');
  end loop;
  for v_msg in
    select n.id from public.whatsapp_notices n
    where (p_id is null or n.invitation_id = p_id) and n.status = 'queued'
      and exists (select 1 from public.whatsapp_opt_outs o where o.phone = n.to_phone)
    for update skip locked
  loop
    update public.whatsapp_notices set status = 'sending', claimed_at = now() where id = v_msg;
    perform public.whatsapp_notice_result(v_msg, null, 'opted_out');
  end loop;
  for v_msg in
    select n.id from public.whatsapp_notices n
    left join public.invitation_guests g on g.id = n.guest_id
    where (p_id is null or n.invitation_id = p_id) and n.status = 'queued'
      and (n.next_attempt_at is null or n.next_attempt_at <= now())
      and (g.id is null or (n.audience is not null and not public.whatsapp_audience_match(g, n.audience)))
    for update of n skip locked
  loop
    update public.whatsapp_notices set status = 'skipped', error = 'audience', next_attempt_at = null
    where id = v_msg;
    perform public.whatsapp_notice_refund(v_msg);
  end loop;
  with picked as (
    select n.id from public.whatsapp_notices n
    where (p_id is null or n.invitation_id = p_id)
      and n.status = 'queued' and (n.next_attempt_at is null or n.next_attempt_at <= now())
    order by coalesce(n.next_attempt_at, n.created_at), n.created_at
    limit p_limit
    for update skip locked
  ), claimed as (
    update public.whatsapp_notices n set status = 'sending', claimed_at = now(), attempts = n.attempts + 1
    from picked where n.id = picked.id
    returning n.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id,
      'invitationId', c.invitation_id,
      'template', c.template,
      'toPhone', c.to_phone,
      'attempts', c.attempts,
      'retried', c.limit_retry_at is not null,
      'guestName', g.name,
      'guestToken', g.token,
      'guestLanguage', g.preferred_language,
      'slug', i.slug,
      'document', coalesce(i.published, i.draft)
    )), '[]'::jsonb) into v
  from claimed c
  join public.invitations i on i.id = c.invitation_id
  left join public.invitation_guests g on g.id = c.guest_id;
  return v;
end $$;

-- ─── the WhatsApp section: who didn't get what, the guests' replies, who isn't sure yet ──────────

create or replace function public.whatsapp_hub_state(p_id uuid, p_owner uuid, p_limit int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.whatsapp_schedules;
begin
  if not exists (select 1 from public.invitations where id = p_id and owner_id = p_owner) then
    return null;
  end if;
  select * into s from public.whatsapp_schedules where invitation_id = p_id;
  return jsonb_build_object(
    'schedule', case when s.invitation_id is null then null else jsonb_build_object(
      'preset', s.preset, 'status', s.status, 'consentAt', s.consent_at, 'activatedAt', s.activated_at,
      'updatedAt', s.updated_at) end,
    'stages', coalesce((
      select jsonb_agg(public.whatsapp_stage_json(st) order by st.send_at, st.key)
      from public.whatsapp_stages st where st.invitation_id = p_id
    ), '[]'::jsonb),
    'album', exists (select 1 from public.gallery_albums where invitation_id = p_id and enabled),
    'checkins', exists (select 1 from public.checkins where invitation_id = p_id and deleted_at is null),
    'history', coalesce((
      select jsonb_agg(h.j order by h.at desc) from (
        select x.at, jsonb_build_object('id', x.id, 'kind', x.kind, 'guestId', x.guest_id, 'name', g.name,
                 'status', x.status, 'error', x.error, 'at', x.at, 'stageId', x.stage_id,
                 'retryAt', x.retry_at, 'phone', g.phone, 'token', g.token) as j
        from (
          select m.id, 'invitation' as kind, m.guest_id, m.status, m.error, m.created_at as at, m.stage_id,
                 case when m.status = 'queued' and m.limit_retry_at is not null then m.next_attempt_at end
                   as retry_at
          from public.whatsapp_messages m where m.invitation_id = p_id
          union all
          select a.id, 'album', a.guest_id, a.status, a.error, a.created_at, a.stage_id, null
          from public.album_notices a where a.invitation_id = p_id and a.channel = 'whatsapp'
          union all
          select n.id, n.template, n.guest_id, n.status, n.error, n.created_at, n.stage_id,
                 case when n.status = 'queued' and n.limit_retry_at is not null then n.next_attempt_at end
          from public.whatsapp_notices n where n.invitation_id = p_id
        ) x
        left join public.invitation_guests g on g.id = x.guest_id
        order by x.at desc
        limit greatest(1, least(coalesce(p_limit, 200), 500))
      ) h
    ), '[]'::jsonb),
    'replies', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.wa_message_id, 'guestId', r.guest_id, 'name', g.name,
               'phone', r.phone, 'kind', r.kind, 'body', r.body, 'at', r.created_at) order by r.created_at desc)
      from (
        select * from public.whatsapp_inbound i where i.invitation_id = p_id
        order by i.created_at desc limit 100
      ) r
      left join public.invitation_guests g on g.id = r.guest_id
    ), '[]'::jsonb),
    'maybe', coalesce((
      select jsonb_agg(g.id) from public.invitation_guests g
      where g.invitation_id = p_id and g.rsvp_maybe_at is not null
        and not exists (select 1 from public.rsvp_responses r where r.guest_id = g.id)
    ), '[]'::jsonb)
  );
end $$;

-- ─── stages: an RSVP follow-up also brings the invitation to who doesn't have it ─────────────────

create or replace function public.whatsapp_stage_run(
  p_stage_id uuid, p_approved text[], p_album boolean, p_price_usd numeric, p_unlimited boolean,
  p_plan_ok boolean default true
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  st public.whatsapp_stages;
  v_message text;
  v_ids uuid[];
  v_late uuid[] := '{}';
  v_need int;
  v_balance int;
  v_result jsonb;
  v_invites jsonb;
  v_status text;
  v_fallback text;
  v_outcome jsonb;
begin
  select st2.* into st from public.whatsapp_stages st2
  join public.whatsapp_schedules s on s.invitation_id = st2.invitation_id and s.status = 'active'
  where st2.id = p_stage_id and st2.status = 'scheduled' and st2.enabled and st2.send_at <= now()
  for update of st2 skip locked;
  if not found then
    return null;
  end if;
  v_message := st.message;
  if st.send_at < now() - interval '12 hours' then
    v_status := 'missed';
    v_outcome := jsonb_build_object('ok', false, 'code', 'late');
  elsif not p_plan_ok then
    v_status := 'failed';
    v_outcome := jsonb_build_object('ok', false, 'code', 'plan');
  elsif not exists (select 1 from public.invitations where id = st.invitation_id and status = 'published') then
    v_status := 'failed';
    v_outcome := jsonb_build_object('ok', false, 'code', 'not_published');
  else
    if v_message = 'album' and not (
      p_album and exists (select 1 from public.gallery_albums where invitation_id = st.invitation_id and enabled)
    ) then
      if 'thanks' = any(p_approved) then
        v_message := 'thanks';
        v_fallback := 'thanks';
      else
        v_status := 'failed';
        v_outcome := jsonb_build_object('ok', false, 'code', 'no_album');
      end if;
    end if;
    if v_status is null and not (v_message = any(p_approved)) then
      v_status := 'failed';
      v_outcome := jsonb_build_object('ok', false, 'code', 'template');
    end if;
  end if;
  if v_status is null then
    v_ids := public.whatsapp_audience(st.invitation_id, st.audience);
    -- a follow-up: who doesn't have the invitation yet gets the invitation itself (not a guest whose
    -- number isn't on WhatsApp: that won't change by trying again)
    if st.kind = 'followup' and 'invitation' = any(p_approved) then
      select coalesce(array_agg(g.id order by g.seq), '{}') into v_late
      from public.invitation_guests g
      where g.id = any(public.whatsapp_audience(st.invitation_id, 'not_received'))
        and coalesce(g.send_error, '') not like '131026%';
    end if;
    v_need := cardinality(v_ids) + cardinality(v_late);
    if p_unlimited and v_need > 0 then
      perform public.account_get(st.owner_id);
      select message_credits into v_balance from public.accounts where user_id = st.owner_id for update;
      if coalesce(v_balance, 0) < v_need then
        update public.accounts set message_credits = v_need where user_id = st.owner_id;
        insert into public.credit_ledger (user_id, delta, reason, ref)
        values (st.owner_id, v_need - coalesce(v_balance, 0), 'admin', 'whatsapp:' || st.invitation_id);
      end if;
    end if;
    if cardinality(v_ids) = 0 then
      v_result := jsonb_build_object('ok', false, 'code', 'nobody');
    elsif v_message = 'invitation' then
      -- the invitation's own queue: guests who already have it never get it twice
      v_result := public.whatsapp_queue(st.invitation_id, st.owner_id, v_ids, p_price_usd, false);
      update public.whatsapp_messages set stage_id = st.id
      where invitation_id = st.invitation_id and stage_id is null and created_at = now()
        and guest_id = any(v_ids);
    elsif v_message = 'album' then
      v_result := public.album_notice_queue(st.invitation_id, st.owner_id, v_ids, p_price_usd);
      update public.album_notices set stage_id = st.id
      where invitation_id = st.invitation_id and stage_id is null and created_at = now()
        and guest_id = any(v_ids);
    else
      v_result := public.whatsapp_notice_queue(
        st.invitation_id, st.owner_id, v_ids, p_price_usd, v_message, st.audience, st.id);
    end if;
    if cardinality(v_late) > 0 then
      v_invites := public.whatsapp_queue(st.invitation_id, st.owner_id, v_late, p_price_usd, false);
      update public.whatsapp_messages set stage_id = st.id
      where invitation_id = st.invitation_id and stage_id is null and created_at = now()
        and guest_id = any(v_late);
    end if;
    if v_result is null then
      v_status := 'failed';
      v_outcome := jsonb_build_object('ok', false, 'code', 'not_published');
    elsif ((v_result->>'ok')::boolean or v_result->>'code' = 'nobody')
       and (v_invites is null or (v_invites->>'ok')::boolean or v_invites->>'code' = 'nobody') then
      -- nobody to send to is done too: everyone answered, nobody is coming yet…
      v_status := 'done';
      v_outcome := v_result;
    elsif not ((v_result->>'ok')::boolean or v_result->>'code' = 'nobody') then
      v_status := 'failed';
      v_outcome := v_result;
    else
      v_status := 'failed';
      v_outcome := v_invites;
    end if;
    if v_invites is not null then
      v_outcome := v_outcome || jsonb_build_object('invitations', v_invites);
    end if;
  end if;
  if v_fallback is not null then
    v_outcome := v_outcome || jsonb_build_object('fallback', v_fallback);
  end if;
  update public.whatsapp_stages set status = v_status, ran_at = now(), outcome = v_outcome where id = st.id;
  return jsonb_build_object('id', st.id, 'invitationId', st.invitation_id, 'status', v_status, 'outcome', v_outcome);
end $$;

-- ─── a stage that didn't go out: whom to tell, and how ─────────────────────────────────────────

-- The host of a stage that failed or was missed: their email, the phone on their account and whether
-- the system's number may write to it, and the stage as it ran.
create or replace function public.whatsapp_stage_alert_target(p_stage_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'email', u.email,
    'phone', a.phone,
    'reach', case
      when a.phone is null or a.phone = '' then 'none'
      when not public.whatsapp_capable(a.phone) then 'landline'
      when exists (select 1 from public.whatsapp_opt_outs o where o.phone = a.phone) then 'opted_out'
      else 'ok' end,
    'invitationId', st.invitation_id,
    'key', st.key,
    'kind', st.kind,
    'label', st.label,
    'sendAt', st.send_at,
    'status', st.status,
    'outcome', st.outcome,
    'document', coalesce(i.published, i.draft)
  )
  from public.whatsapp_stages st
  join public.invitations i on i.id = st.invitation_id
  left join auth.users u on u.id = st.owner_id
  left join public.accounts a on a.user_id = st.owner_id
  where st.id = p_stage_id
$$;

-- ─── privileges: service_role only ──────────────────────────────────────────────────────────────

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.whatsapp_inbound_record(text, text, text, text, text, text)',
    'public.whatsapp_inbound_replied(text)',
    'public.whatsapp_rsvp_guest(text)',
    'public.whatsapp_rsvp_guest_by_id(uuid)',
    'public.whatsapp_stage_alert_target(uuid)',
    'public.whatsapp_rsvp_button(uuid, text, text)',
    'public.whatsapp_status(text, text, text)',
    'public.whatsapp_notice_status(text, text, text)',
    'public.whatsapp_claim(uuid, int)',
    'public.whatsapp_notice_claim(uuid, int)',
    'public.whatsapp_hub_state(uuid, uuid, int)',
    'public.whatsapp_stage_run(uuid, text[], boolean, numeric, boolean, boolean)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
