-- WhatsApp, hardened end to end (docs/whatsapp-setup.md §22): what the review of 18 Dec 2026 found.
--
--  · a try a day later (Meta held the message back, 131049) is checked again before it goes: a guest
--    who answered or opened the invitation in the meantime doesn't get it (refunded), and nothing
--    automatic goes out at night or on Shabbat (whatsapp_quiet_until);
--  · a stage's message and audience are a pair the server checks (whatsapp_message_audience_ok): a
--    stage stored before the rules tightened can't send the wrong message to the wrong guests;
--  · a reminder sent by hand is charged only for guests it suits (the candidates check the audience);
--    a send says exactly what became of its messages (whatsapp_send_counts);
--  · the schedule follows its event: a new date or time moves the stages still to come
--    (whatsapp_schedule_shift); a stage that would run after the event has started is refused (TS);
--  · a stage follow-up keeps the 60-hour spacing per guest; the invitation rides on a follow-up only
--    when the sequence has its invitation; a follow-up whose extra invitations ran out of credits still ran;
--  · scheduled sends that expired are reported to the host (whatsapp_scheduled_expire);
--  · a guest's message is processed until it's done (processed_at): a failure is retried by Meta;
--  · a status Meta sends before our own record of the message is kept and applied later;
--  · one answer per guest (submit_rsvp locks the guest), "not sure yet" cleared by an answer, and the
--    personal link shows the guest's answer (guest_open).

-- ─── quiet hours ─────────────────────────────────────────────────────────────────────────────────

create or replace function public.whatsapp_quiet_until(p_at timestamptz, p_tz text) returns timestamptz
language plpgsql stable set search_path = '' as $$
declare
  tz text := coalesce(nullif(p_tz, ''), 'Asia/Jerusalem');
  l timestamp;
  d int;
begin
  -- the tests' clock is any hour: they turn the rule off for their session (and test it on its own)
  if current_setting('badook.quiet_hours', true) = 'off' then
    return p_at;
  end if;
  begin
    l := p_at at time zone tz;
  exception when others then
    tz := 'Asia/Jerusalem';
  end;
  for i in 1..3 loop
    l := p_at at time zone tz;
    d := extract(isodow from l)::int;
    if tz in ('Asia/Jerusalem', 'Israel', 'Asia/Tel_Aviv') and ((d = 5 and l::time >= time '16:00') or (d = 6 and l::time < time '20:00')) then
      -- Shabbat: Saturday evening, after it ends
      p_at := ((date_trunc('day', l) + case when d = 5 then interval '1 day' else interval '0' end)
               + time '20:30') at time zone tz;
    elsif l::time >= time '22:00' then
      p_at := (date_trunc('day', l) + interval '1 day' + time '08:30') at time zone tz;
    elsif l::time < time '08:00' then
      p_at := (date_trunc('day', l) + time '08:30') at time zone tz;
    else
      return p_at;
    end if;
  end loop;
  return p_at;
end $$;

-- the invitation's time zone (its document's), for quiet hours
create or replace function public.whatsapp_invitation_tz(p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(i.published->>'timezone', i.draft->>'timezone', 'Asia/Jerusalem')
  from public.invitations i where i.id = p_id
$$;

-- ─── which audiences each message may go to ──────────────────────────────────────────────────────

create or replace function public.whatsapp_message_audience_ok(p_message text, p_audience text) returns boolean
language sql immutable set search_path = '' as $$
  select case p_message
    when 'invitation' then p_audience in ('not_received')
    when 'reminder' then p_audience in ('unanswered', 'no_answer')
    when 'event_reminder' then p_audience in ('attending')
    when 'event_update' then p_audience in ('all', 'attending', 'unanswered', 'no_answer')
    when 'thanks' then p_audience in ('attending', 'all', 'arrived')
    when 'album' then p_audience in ('attending', 'all', 'arrived')
    else false
  end
$$;

-- stages stored before the rules: not sent as they are (the host sees why and can fix them)
update public.whatsapp_stages set status = 'failed', ran_at = now(),
  outcome = jsonb_build_object('ok', false, 'code', 'audience')
where status = 'scheduled' and not public.whatsapp_message_audience_ok(message, audience);
alter table public.whatsapp_stages drop constraint if exists whatsapp_stages_message_audience;
alter table public.whatsapp_stages add constraint whatsapp_stages_message_audience
  check (status <> 'scheduled' or public.whatsapp_message_audience_ok(message, audience)) not valid;

-- ─── statuses: a try a day later starts its count of tries again ─────────────────────────────────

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
      return true;
    end if;
  elsif m.status = 'failed' or (rank_of->>p_status)::int <= (rank_of->>m.status)::int then
    return true;
  end if;
  if p_status = 'failed' and p_error like '131049%' and m.status not in ('delivered', 'read')
     and m.limit_retry_at is null then
    update public.whatsapp_messages set
      status = 'queued', wa_message_id = null, claimed_at = null, error = left(p_error, 300), attempts = 0,
      next_attempt_at = public.whatsapp_quiet_until(now() + interval '24 hours',
                                                    public.whatsapp_invitation_tz(m.invitation_id)),
      limit_retry_at = now()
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
      return true;
    end if;
  elsif m.status = 'failed' or (rank_of->>p_status)::int <= (rank_of->>m.status)::int then
    return true;
  end if;
  if p_status = 'failed' and p_error like '131049%' and m.status not in ('delivered', 'read')
     and m.limit_retry_at is null then
    update public.whatsapp_notices set
      status = 'queued', wa_message_id = null, claimed_at = null, error = left(p_error, 300), attempts = 0,
      next_attempt_at = public.whatsapp_quiet_until(now() + interval '24 hours',
                                                    public.whatsapp_invitation_tz(m.invitation_id)),
      limit_retry_at = now()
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

-- ─── the invitation queue: a retry checked again, kept out of quiet hours ───────────────────────

create or replace function public.whatsapp_claim(p_id uuid, p_limit int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
  v_msg uuid;
  v_guest uuid;
  v_inv uuid;
  v_until timestamptz;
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
  -- a try a day later for a guest who answered or opened the invitation since: not needed
  for v_msg, v_guest in
    select m.id, m.guest_id from public.whatsapp_messages m
    join public.invitation_guests g on g.id = m.guest_id
    where (p_id is null or m.invitation_id = p_id) and m.status = 'queued' and m.limit_retry_at is not null
      and (g.opened_at is not null or exists (select 1 from public.rsvp_responses r where r.guest_id = g.id))
    for update of m skip locked
  loop
    update public.whatsapp_messages set status = 'failed', error = 'not_needed', next_attempt_at = null
    where id = v_msg;
    perform public.whatsapp_refund(v_msg);
    -- they have it (they opened it, or answered): not "not reached"
    update public.invitation_guests set send_status = 'sent', send_error = null
    where id = v_guest and send_status in ('queued', 'failed');
  end loop;
  -- a try a day later, or a sequence's message still going, that falls at night or on Shabbat: when
  -- it's over
  for v_msg, v_inv in
    select m.id, m.invitation_id from public.whatsapp_messages m
    where (p_id is null or m.invitation_id = p_id) and m.status = 'queued'
      and (m.limit_retry_at is not null or m.stage_id is not null)
      and (m.next_attempt_at is null or m.next_attempt_at <= now())
    for update skip locked
  loop
    v_until := public.whatsapp_quiet_until(now(), public.whatsapp_invitation_tz(v_inv));
    if v_until > now() then
      update public.whatsapp_messages set next_attempt_at = v_until where id = v_msg;
    end if;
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
      'staged', c.stage_id is not null,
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

-- ─── the notices: spacing for the sequence's follow-ups, retries out of quiet hours ──────────────

create or replace function public.whatsapp_notice_claim(p_id uuid, p_limit int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
  v_msg uuid;
  v_inv uuid;
  v_until timestamptz;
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
  -- the sequence's RSVP follow-up to a guest who got a marketing message less than 56 hours ago: the
  -- stages are planned at least 60 hours apart (the screen, whatsapp_schedule_shift); the four hours
  -- between are for a stage's messages that go out over a while (the queue drains in batches)
  -- (Meta holds back the next one): not sent, refunded — the next follow-up reaches them
  for v_msg in
    select n.id from public.whatsapp_notices n
    where (p_id is null or n.invitation_id = p_id) and n.status = 'queued' and n.stage_id is not null
      and n.template = 'reminder' and n.limit_retry_at is null
      and (n.next_attempt_at is null or n.next_attempt_at <= now())
      and (
        exists (select 1 from public.whatsapp_messages m where m.guest_id = n.guest_id
                and m.status in ('sent', 'delivered', 'read')
                and greatest(m.created_at, m.claimed_at) > now() - interval '56 hours')
        or exists (select 1 from public.whatsapp_notices o where o.guest_id = n.guest_id and o.id <> n.id
                and o.template = 'reminder' and o.status in ('sent', 'delivered', 'read')
                and greatest(o.created_at, o.claimed_at) > now() - interval '56 hours'))
    for update of n skip locked
  loop
    update public.whatsapp_notices set status = 'skipped', error = 'spacing', next_attempt_at = null
    where id = v_msg;
    perform public.whatsapp_notice_refund(v_msg);
  end loop;
  -- a try a day later, or a sequence's message still going, that falls at night or on Shabbat: when
  -- it's over
  for v_msg, v_inv in
    select n.id, n.invitation_id from public.whatsapp_notices n
    where (p_id is null or n.invitation_id = p_id) and n.status = 'queued'
      and (n.limit_retry_at is not null or n.stage_id is not null)
      and (n.next_attempt_at is null or n.next_attempt_at <= now())
    for update skip locked
  loop
    v_until := public.whatsapp_quiet_until(now(), public.whatsapp_invitation_tz(v_inv));
    if v_until > now() then
      update public.whatsapp_notices set next_attempt_at = v_until where id = v_msg;
    end if;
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
      'staged', c.stage_id is not null,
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

-- ─── a notice is charged only for guests it suits ───────────────────────────────────────────────

create or replace function public.whatsapp_notice_candidates(
  p_id uuid, p_guest_ids uuid[], p_template text, p_stage_id uuid, p_audience text
) returns table (guest_id uuid, phone text, reason text)
language sql stable set search_path = '' as $$
  select g.id, g.phone,
    case
      when g.phone is null then 'noPhone'
      when not public.whatsapp_capable(g.phone) then 'landline'
      when exists (select 1 from public.whatsapp_opt_outs o where o.phone = g.phone) then 'optedOut'
      when p_audience is not null and not public.whatsapp_audience_match(g, p_audience) then 'audience'
      when p_stage_id is not null and exists (
        select 1 from public.whatsapp_notices n where n.stage_id = p_stage_id and n.guest_id = g.id
      ) then 'queued'
      when exists (
        select 1 from public.whatsapp_notices n
        where n.guest_id = g.id and n.template = p_template and n.status in ('queued', 'sending')
      ) then 'queued'
    end
  from public.invitation_guests g
  where g.invitation_id = p_id and g.id = any(p_guest_ids)
$$;
revoke all on function public.whatsapp_notice_candidates(uuid, uuid[], text, uuid, text) from public, anon, authenticated;

create or replace function public.whatsapp_notice_queue(
  p_id uuid, p_owner uuid, p_guest_ids uuid[], p_price_usd numeric, p_template text, p_audience text,
  p_stage_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  n int;
  v_balance int;
  v_skipped jsonb := '{}'::jsonb;
  v_ids jsonb;
  v_guests uuid[];
  v_phones text[];
begin
  if not exists (select 1 from public.invitations where id = p_id and owner_id = p_owner) then
    return null;
  end if;
  if p_template not in ('reminder', 'event_reminder', 'thanks', 'event_update') then
    raise exception 'invalid template' using errcode = '22023';
  end if;
  perform public.account_get(p_owner);
  perform 1 from public.invitation_guests where invitation_id = p_id and id = any(p_guest_ids) for update;
  -- worked out once: the guests charged are the guests queued
  select coalesce(array_agg(c.guest_id) filter (where c.reason is null), '{}'),
         coalesce(array_agg(c.phone) filter (where c.reason is null), '{}'),
         case when count(*) filter (where c.reason is not null) = 0 then '{}'::jsonb
              else jsonb_build_object('skipped', jsonb_build_object(
                'noPhone', count(*) filter (where c.reason = 'noPhone'),
                'landline', count(*) filter (where c.reason = 'landline'),
                'optedOut', count(*) filter (where c.reason = 'optedOut'),
                'audience', count(*) filter (where c.reason = 'audience'),
                'queued', count(*) filter (where c.reason = 'queued'))) end
  into v_guests, v_phones, v_skipped
  from public.whatsapp_notice_candidates(p_id, p_guest_ids, p_template, p_stage_id, p_audience) c;
  n := cardinality(v_guests);
  if n = 0 then
    return jsonb_build_object('ok', false, 'code', 'nobody') || v_skipped;
  end if;
  update public.accounts set message_credits = message_credits - n
  where user_id = p_owner and message_credits >= n
  returning message_credits into v_balance;
  if not found then
    select message_credits into v_balance from public.accounts where user_id = p_owner;
    return jsonb_build_object('ok', false, 'code', 'credits', 'needed', n, 'balance', coalesce(v_balance, 0))
      || v_skipped;
  end if;
  insert into public.credit_ledger (user_id, delta, reason, ref)
  values (p_owner, -n, 'whatsapp_send', p_id::text);
  with ins as (
    insert into public.whatsapp_notices
      (invitation_id, guest_id, owner_id, stage_id, template, audience, status, to_phone, price_usd)
    select p_id, x.guest_id, p_owner, p_stage_id, p_template, p_audience, 'queued', x.phone, p_price_usd
    from unnest(v_guests, v_phones) as x(guest_id, phone)
    returning id
  )
  select coalesce(jsonb_agg(id), '[]'::jsonb) into v_ids from ins;
  return jsonb_build_object('ok', true, 'queued', n, 'balance', v_balance, 'ids', v_ids) || v_skipped;
end $$;

-- What became of the messages of one send (the send dialog's numbers): sent, failed, left out when
-- they went (no longer suited, spacing — never charged), still going, waiting for a later try.
create or replace function public.whatsapp_send_counts(p_owner uuid, p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'sent', count(*) filter (where n.status in ('sent', 'delivered', 'read')),
    'failed', count(*) filter (where n.status = 'failed'),
    'skipped', count(*) filter (where n.status = 'skipped'),
    'pending', count(*) filter (where n.status = 'sending'
                                 or (n.status = 'queued' and (n.next_attempt_at is null or n.next_attempt_at <= now()))),
    'waiting', count(*) filter (where n.status = 'queued' and n.next_attempt_at > now()))
  from public.whatsapp_notices n
  where n.id = any(p_ids) and n.owner_id = p_owner
$$;

-- ─── stages: the due ones with what the server checks before they run ───────────────────────────

create or replace function public.whatsapp_stages_due(p_limit int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'invitationId', x.invitation_id, 'ownerId', x.owner_id, 'ownerEmail', x.email,
      'preset', x.preset, 'key', x.key, 'message', x.message, 'audience', x.audience, 'kind', x.kind,
      'sendAt', x.send_at, 'document', x.published)
    order by x.send_at), '[]'::jsonb)
  from (
    select st.id, st.invitation_id, st.owner_id, st.key, st.message, st.audience, st.kind, st.send_at,
           s.preset, u.email, i.published
    from public.whatsapp_stages st
    join public.whatsapp_schedules s on s.invitation_id = st.invitation_id and s.status = 'active'
    join public.invitations i on i.id = st.invitation_id
    left join auth.users u on u.id = st.owner_id
    where st.status = 'scheduled' and st.enabled and st.send_at <= now()
    order by st.send_at
    limit greatest(1, least(coalesce(p_limit, 20), 100))
  ) x
$$;

drop function if exists public.whatsapp_stage_run(uuid, text[], boolean, numeric, boolean, boolean);
create or replace function public.whatsapp_stage_run(
  p_stage_id uuid, p_approved text[], p_album boolean, p_price_usd numeric, p_unlimited boolean,
  p_plan_ok boolean default true, p_block text default null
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
  v_until timestamptz;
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
  elsif p_block is not null then
    v_status := 'failed';
    v_outcome := jsonb_build_object('ok', false, 'code', p_block);
  elsif not public.whatsapp_message_audience_ok(st.message, st.audience) then
    v_status := 'failed';
    v_outcome := jsonb_build_object('ok', false, 'code', 'audience');
  elsif not p_plan_ok then
    v_status := 'failed';
    v_outcome := jsonb_build_object('ok', false, 'code', 'plan');
  elsif not exists (select 1 from public.invitations where id = st.invitation_id and status = 'published') then
    v_status := 'failed';
    v_outcome := jsonb_build_object('ok', false, 'code', 'not_published');
  else
    -- night or Shabbat: the stage waits for the morning / Saturday night (it stays scheduled)
    v_until := public.whatsapp_quiet_until(now(), public.whatsapp_invitation_tz(st.invitation_id));
    if v_until > now() then
      update public.whatsapp_stages set send_at = v_until where id = st.id;
      return null;
    end if;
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
    -- a follow-up also brings the invitation to who it hasn't reached yet — when the sequence has
    -- its invitation (the host chose to invite through it)
    if st.kind = 'followup' and 'invitation' = any(p_approved) and exists (
      select 1 from public.whatsapp_stages i2
      where i2.invitation_id = st.invitation_id and i2.kind = 'invitation' and i2.enabled
    ) then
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
    elsif (v_result->>'ok')::boolean or v_result->>'code' = 'nobody' then
      v_result := v_result - 'ids';
      -- the stage's own messages went: it ran (its extra invitations say how they went, and the host
      -- hears when they couldn't go)
      v_status := 'done';
      v_outcome := v_result;
    else
      v_status := 'failed';
      v_outcome := v_result;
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

-- ─── the schedule follows its event ──────────────────────────────────────────────────────────────

alter table public.whatsapp_schedules add column if not exists event_start timestamptz;
alter table public.whatsapp_schedules add column if not exists event_checked_at timestamptz;

-- The schedules whose invitation changed since they were last compared with their event.
create or replace function public.whatsapp_schedules_to_check(p_limit int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'invitationId', s.invitation_id, 'ownerId', s.owner_id, 'status', s.status,
      'eventStart', s.event_start, 'document', coalesce(i.published, i.draft), 'email', u.email)), '[]'::jsonb)
  from (
    select s.* from public.whatsapp_schedules s
    join public.invitations i on i.id = s.invitation_id
    where s.status in ('draft', 'active', 'paused')
      and (s.event_checked_at is null or i.updated_at > s.event_checked_at)
    order by s.event_checked_at nulls first
    limit greatest(1, least(coalesce(p_limit, 20), 100))
  ) s
  join public.invitations i on i.id = s.invitation_id
  left join auth.users u on u.id = s.owner_id
$$;

-- Records the event's start the schedule was planned for (no stage moves).
create or replace function public.whatsapp_schedule_checked(p_id uuid, p_start timestamptz) returns void
language sql security definer set search_path = '' as $$
  update public.whatsapp_schedules set event_start = p_start, event_checked_at = now()
  where invitation_id = p_id
$$;

-- The event moved: every stage still to come moves with it (as many hours as the event did), then is
-- made sendable again — one now in the past goes soon; the marketing messages keep 60 hours from the one
-- before (the ones that ran included); one before the event that now falls after its start can't go
-- (failed, 'event_moved': the host is told). Returns how many moved.
create or replace function public.whatsapp_schedule_shift(p_id uuid, p_start timestamptz) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_old timestamptz;
  v_tz text;
  v_last timestamptz;
  v_at timestamptz;
  r record;
  n int := 0;
begin
  select event_start into v_old from public.whatsapp_schedules where invitation_id = p_id for update;
  if not found then
    return 0;
  end if;
  if v_old is not null and v_old <> p_start then
    v_tz := public.whatsapp_invitation_tz(p_id);
    update public.whatsapp_stages set send_at = send_at + (p_start - v_old)
    where invitation_id = p_id and status = 'scheduled';
    get diagnostics n = row_count;
    update public.whatsapp_stages
    set send_at = now() + interval '10 minutes'
    where invitation_id = p_id and status = 'scheduled' and send_at < now() + interval '10 minutes';
    -- each at the time it will actually go (the night and Shabbat wait): what the checks below see
    update public.whatsapp_stages set send_at = public.whatsapp_quiet_until(send_at, v_tz)
    where invitation_id = p_id and status = 'scheduled'
      and public.whatsapp_quiet_until(send_at, v_tz) <> send_at;
    select max(coalesce(ran_at, send_at)) into v_last from public.whatsapp_stages
    where invitation_id = p_id and status = 'done' and message in ('invitation', 'reminder');
    for r in
      select id, send_at from public.whatsapp_stages
      where invitation_id = p_id and status = 'scheduled' and enabled and message in ('invitation', 'reminder')
      order by send_at, (kind <> 'invitation'), key
    loop
      v_at := r.send_at;
      if v_last is not null and v_at < v_last + interval '60 hours' then
        v_at := public.whatsapp_quiet_until(v_last + interval '60 hours', v_tz);
        update public.whatsapp_stages set send_at = v_at where id = r.id;
      end if;
      v_last := v_at;
    end loop;
    update public.whatsapp_stages
    set status = 'failed', ran_at = now(), outcome = jsonb_build_object('ok', false, 'code', 'event_moved')
    where invitation_id = p_id and status = 'scheduled' and enabled
      and message in ('invitation', 'reminder', 'event_reminder') and send_at >= p_start;
  end if;
  update public.whatsapp_schedules set event_start = p_start, event_checked_at = now() where invitation_id = p_id;
  return n;
end $$;

-- A stage that can't run yet (a thank-you before the event ended): it waits until `p_at`.
create or replace function public.whatsapp_stage_defer(p_id uuid, p_at timestamptz) returns void
language sql security definer set search_path = '' as $$
  update public.whatsapp_stages set send_at = greatest(p_at, now() + interval '1 minute')
  where id = p_id and status = 'scheduled'
$$;

-- ─── scheduled sends: quiet hours, and the ones that expired reported ───────────────────────────

create or replace function public.whatsapp_scheduled_claim(p_limit int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
  r record;
  v_until timestamptz;
begin
  -- night or Shabbat: the send waits for the morning / Saturday night
  for r in
    select s.id, s.invitation_id from public.whatsapp_scheduled_sends s
    where s.status = 'scheduled' and s.send_at <= now() and s.send_at >= now() - interval '12 hours'
    for update skip locked
  loop
    v_until := public.whatsapp_quiet_until(now(), public.whatsapp_invitation_tz(r.invitation_id));
    if v_until > now() then
      update public.whatsapp_scheduled_sends set send_at = v_until where id = r.id;
    end if;
  end loop;
  with picked as (
    select s.id from public.whatsapp_scheduled_sends s
    where s.status = 'scheduled' and s.send_at <= now() and s.send_at >= now() - interval '12 hours'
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
      'kind', c.kind, 'guestIds', to_jsonb(c.guest_ids), 'resend', c.resend, 'sendAt', c.send_at,
      'document', i.published)), '[]'::jsonb)
    into v
  from claimed c
  join public.invitations i on i.id = c.invitation_id
  left join auth.users u on u.id = c.owner_id;
  return v;
end $$;

-- The sends that won't go anymore: more than 12 hours late (the scheduler was down) — marked failed and
-- returned for the host to be told (nothing went, nothing was charged); or stuck going for 15 minutes —
-- marked failed only: some of it may well have gone (the host isn't told to send it again).
create or replace function public.whatsapp_scheduled_expire() returns jsonb
language sql security definer set search_path = '' as $$
  with x as (
    update public.whatsapp_scheduled_sends s set status = 'failed', ran_at = coalesce(s.ran_at, now()),
      outcome = jsonb_build_object('code', case when s.status = 'running' then 'timeout' else 'late' end)
    where (s.status = 'scheduled' and s.send_at < now() - interval '12 hours')
       or (s.status = 'running' and s.ran_at < now() - interval '15 minutes')
    returning s.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('code', x.outcome->>'code', 'email', u.email,
      'invitationId', x.invitation_id, 'kind', x.kind, 'guests', cardinality(x.guest_ids), 'sendAt', x.send_at,
      'document', coalesce(i.published, i.draft))) filter (where x.outcome->>'code' = 'late'), '[]'::jsonb)
  from x
  join public.invitations i on i.id = x.invitation_id
  left join auth.users u on u.id = x.owner_id
$$;

-- ─── a guest's message: done only once handled ──────────────────────────────────────────────────

alter table public.whatsapp_inbound add column if not exists processed_at timestamptz;
-- who is handling it now: a copy Meta sends while the first is still being handled waits (a lease of
-- two minutes, released at once when the handling fails)
alter table public.whatsapp_inbound add column if not exists processing_at timestamptz;
-- how many times it was taken: one that keeps failing is let go after five (a reply never repeats for days)
alter table public.whatsapp_inbound add column if not exists attempts int not null default 0;
update public.whatsapp_inbound set processed_at = created_at where processed_at is null;

create or replace function public.whatsapp_inbound_record(
  p_wa_id text, p_phone text, p_kind text, p_body text, p_payload text, p_context text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_inv uuid;
  v_guest uuid;
  r public.whatsapp_inbound;
begin
  insert into public.whatsapp_inbound (wa_message_id, phone, kind, body, payload, processing_at, attempts)
  values (p_wa_id, p_phone, p_kind, left(p_body, 2000), left(p_payload, 200), now(), 1)
  on conflict (wa_message_id) do nothing;
  if not found then
    -- Meta delivered it before: handled already, being handled right now (a copy: left alone), or
    -- failed then — to handle again, by whoever takes it first
    update public.whatsapp_inbound set processing_at = now(), attempts = attempts + 1,
      processed_at = case when attempts >= 5 then now() end
    where wa_message_id = p_wa_id and processed_at is null
      and (processing_at is null or processing_at < now() - interval '2 minutes')
    returning * into r;
    if not found or r.processed_at is not null then
      -- busy: a copy of one still being handled (not done: the delivery fails, Meta comes back)
      return jsonb_build_object('new', false, 'retry', true, 'busy', exists (
        select 1 from public.whatsapp_inbound i where i.wa_message_id = p_wa_id and i.processed_at is null));
    end if;
    return jsonb_build_object('new', true, 'retry', true,
      'invitationId', r.invitation_id, 'guestId', r.guest_id,
      'repliedToday', exists (
        select 1 from public.whatsapp_inbound i
        where i.phone = p_phone and i.replied_at > now() - interval '24 hours'));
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

create or replace function public.whatsapp_inbound_done(p_wa_id text) returns void
language sql security definer set search_path = '' as $$
  update public.whatsapp_inbound set processed_at = coalesce(processed_at, now()) where wa_message_id = p_wa_id
$$;

-- its handling failed: the next delivery of it is handled at once
create or replace function public.whatsapp_inbound_release(p_wa_id text) returns void
language sql security definer set search_path = '' as $$
  update public.whatsapp_inbound set processing_at = null where wa_message_id = p_wa_id and processed_at is null
$$;

-- ─── statuses that came before our record of the message ────────────────────────────────────────

create table if not exists public.whatsapp_status_orphans (
  id bigserial primary key,
  wa_message_id text not null check (char_length(wa_message_id) <= 200),
  status text not null check (status in ('sent', 'delivered', 'read', 'failed')),
  error text check (error is null or char_length(error) <= 300),
  created_at timestamptz not null default now(),
  tried_at timestamptz
);
create index if not exists whatsapp_status_orphans_created on public.whatsapp_status_orphans (created_at);
alter table public.whatsapp_status_orphans enable row level security;
revoke all on public.whatsapp_status_orphans from anon, authenticated;

create or replace function public.whatsapp_status_orphan_add(p_wa_id text, p_status text, p_error text) returns void
language sql security definer set search_path = '' as $$
  insert into public.whatsapp_status_orphans (wa_message_id, status, error)
  select p_wa_id, p_status, left(p_error, 300)
  where p_status in ('sent', 'delivered', 'read', 'failed')
$$;

-- The orphans of the last 15 minutes, the least recently tried first, each at most once a minute
-- (older ones are gone: statuses of messages that aren't in our tables).
create or replace function public.whatsapp_status_orphans_take(p_limit int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  delete from public.whatsapp_status_orphans where created_at < now() - interval '15 minutes';
  with o as (
    update public.whatsapp_status_orphans x set tried_at = now()
    where x.id in (
      select id from public.whatsapp_status_orphans
      where created_at < now() - interval '20 seconds'
        and (tried_at is null or tried_at < now() - interval '50 seconds')
      order by tried_at nulls first, id
      limit greatest(1, least(coalesce(p_limit, 50), 200))
      for update skip locked)
    returning x.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'waId', o.wa_message_id, 'status', o.status,
      'error', o.error) order by o.id), '[]'::jsonb) into v
  from o;
  return v;
end $$;

create or replace function public.whatsapp_status_orphan_done(p_id bigint) returns void
language sql security definer set search_path = '' as $$
  delete from public.whatsapp_status_orphans where id = p_id
$$;

-- ─── answers ─────────────────────────────────────────────────────────────────────────────────────

-- an answer (form, button, host) clears "not sure yet"
create or replace function public.rsvp_clear_maybe() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.guest_id is not null then
    update public.invitation_guests set rsvp_maybe_at = null
    where id = new.guest_id and rsvp_maybe_at is not null;
  end if;
  return new;
end $$;
drop trigger if exists rsvp_responses_clear_maybe on public.rsvp_responses;
create trigger rsvp_responses_clear_maybe after insert or update of attending, guest_id on public.rsvp_responses
  for each row execute function public.rsvp_clear_maybe();

-- When the guest's answer last changed, on the clock of the guest's own taps (Meta's time of the tap);
-- a form or a host's edit: when it was made. A tap older than that is one Meta delivered late.
alter table public.invitation_guests add column if not exists rsvp_answer_at timestamptz;
create or replace function public.rsvp_answer_touch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.guest_id is not null then
    update public.invitation_guests set rsvp_answer_at = now() where id = new.guest_id;
  end if;
  return new;
end $$;
drop trigger if exists rsvp_responses_answer_touch on public.rsvp_responses;
drop trigger if exists rsvp_responses_answer_touch_ins on public.rsvp_responses;
drop trigger if exists rsvp_responses_answer_touch_upd on public.rsvp_responses;
create trigger rsvp_responses_answer_touch_ins after insert on public.rsvp_responses
  for each row execute function public.rsvp_answer_touch();
-- only an answer that really changed (an update that rewrites the same values leaves it be)
create trigger rsvp_responses_answer_touch_upd
  after update of attending, adults_count, children_count, guest_id on public.rsvp_responses
  for each row when (old.attending is distinct from new.attending
    or old.adults_count is distinct from new.adults_count
    or old.children_count is distinct from new.children_count
    or old.guest_id is distinct from new.guest_id)
  execute function public.rsvp_answer_touch();

-- the button's answer, with how many of each the guest is counted as; a tap older than the guest's
-- answer (Meta delivering again a tap that failed, after the guest answered otherwise) changes nothing
drop function if exists public.whatsapp_rsvp_button(uuid, text, text);
create function public.whatsapp_rsvp_button(
  p_guest_id uuid, p_answer text, p_locale text, p_at timestamptz default null
) returns jsonb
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
  if r.id is not null and p_at is not null and g.rsvp_answer_at is not null and g.rsvp_answer_at > p_at then
    return jsonb_build_object('ok', true, 'stale', true, 'answer', p_answer, 'attending', r.attending,
      'count', case when r.attending then r.adults_count + r.children_count end,
      'adults', case when r.attending then r.adults_count end,
      'children', case when r.attending then r.children_count end, 'replaced', false);
  end if;

  if p_answer = 'maybe' then
    if r.id is null then
      update public.invitation_guests set rsvp_maybe_at = now() where id = g.id;
    end if;
    return jsonb_build_object('ok', true, 'answer', 'maybe', 'attending', r.attending,
      'count', case when r.attending then r.adults_count + r.children_count end,
      'adults', case when r.attending then r.adults_count end,
      'children', case when r.attending then r.children_count end, 'replaced', false);
  end if;

  if p_answer = 'yes' then
    -- the count the guest gave before (form or an earlier tap), else the party they were invited with
    if r.id is not null and r.adults_count + r.children_count > 0 then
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
      encode(sha256(convert_to(gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), 'hex'),
      g.id, 'guest'
    );
  end if;
  update public.invitation_guests set rsvp_maybe_at = null, rsvp_answer_at = coalesce(p_at, now())
  where id = g.id;
  return jsonb_build_object('ok', true, 'answer', p_answer, 'attending', p_answer = 'yes',
    'count', v_adults + v_children, 'adults', v_adults, 'children', v_children, 'replaced', r.id is not null);
end $$;

-- the personal link shows the guest's answer (from a button, the form or the hosts)
create or replace function public.guest_open(p_slug text, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.invitation_guests;
  r public.rsvp_responses;
begin
  update public.invitation_guests g set
    opened_at = coalesce(g.opened_at, now()), last_opened_at = now(), open_count = g.open_count + 1
  from public.invitations i
  where g.token = p_token and g.invitation_id = i.id and i.slug = p_slug and i.status = 'published'
  returning g.* into v;
  if not found then
    return null;
  end if;
  select * into r from public.rsvp_responses where guest_id = v.id
    order by updated_at desc, created_at desc limit 1;
  return jsonb_build_object(
    'name', v.name, 'phone', v.phone, 'partySize', v.party_size, 'language', v.preferred_language,
    'answer', case when r.id is null then null else jsonb_build_object(
      'attending', r.attending, 'adults', r.adults_count, 'children', r.children_count) end
  );
end $$;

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

-- ─── privileges: service_role only ──────────────────────────────────────────────────────────────

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.whatsapp_quiet_until(timestamptz, text)',
    'public.whatsapp_invitation_tz(uuid)',
    'public.whatsapp_status(text, text, text)',
    'public.whatsapp_notice_status(text, text, text)',
    'public.whatsapp_claim(uuid, int)',
    'public.whatsapp_notice_claim(uuid, int)',
    'public.whatsapp_notice_queue(uuid, uuid, uuid[], numeric, text, text, uuid)',
    'public.whatsapp_send_counts(uuid, uuid[])',
    'public.whatsapp_stages_due(int)',
    'public.whatsapp_stage_run(uuid, text[], boolean, numeric, boolean, boolean, text)',
    'public.whatsapp_schedules_to_check(int)',
    'public.whatsapp_schedule_checked(uuid, timestamptz)',
    'public.whatsapp_schedule_shift(uuid, timestamptz)',
    'public.whatsapp_scheduled_claim(int)',
    'public.whatsapp_scheduled_expire()',
    'public.whatsapp_inbound_record(text, text, text, text, text, text)',
    'public.whatsapp_inbound_done(text)',
    'public.whatsapp_status_orphan_add(text, text, text)',
    'public.whatsapp_status_orphans_take(int)',
    'public.whatsapp_status_orphan_done(bigint)',
    'public.whatsapp_rsvp_button(uuid, text, text, timestamptz)',
    'public.whatsapp_inbound_release(text)',
    'public.whatsapp_stage_defer(uuid, timestamptz)',
    'public.rsvp_answer_touch()',
    'public.guest_open(text, text)',
    'public.rsvp_clear_maybe()',
    'public.whatsapp_message_audience_ok(text, text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
