-- WhatsApp: the answer buttons only for a guest invited alone (features/whatsapp/rsvp-buttons.ts
-- withAnswerButtons). A guest invited with more than one person gets the invitation and the RSVP
-- follow-up without them (badook_invitation_link, badook_rsvp_reminder_link) and gives the count on
-- their personal link, so the claims now say how many each guest is invited with: guestPartySize.
-- Only that field is added; both functions are otherwise as in 20261218000400_whatsapp_hardening.sql.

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
      'guestPartySize', g.party_size,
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
      'guestPartySize', g.party_size,
      'slug', i.slug,
      'document', coalesce(i.published, i.draft)
    )), '[]'::jsonb) into v
  from claimed c
  join public.invitations i on i.id = c.invitation_id
  left join public.invitation_guests g on g.id = c.guest_id;
  return v;
end $$;
