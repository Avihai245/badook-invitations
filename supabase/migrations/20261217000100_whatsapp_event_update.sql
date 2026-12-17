-- The update to the guests when the event's details changed (badook_event_update,
-- docs/whatsapp-setup.md §15): one more template of the notices' queue, sent from the screen like
-- the reminders — a credit each, refunded when it isn't delivered, never sent twice.

alter table public.whatsapp_notices drop constraint if exists whatsapp_notices_template_check;
alter table public.whatsapp_notices add constraint whatsapp_notices_template_check
  check (template in ('reminder', 'event_reminder', 'thanks', 'event_update'));

-- As 20261011000300_whatsapp_schedule.sql, with 'event_update' among the templates.
create or replace function public.whatsapp_notice_queue(
  p_id uuid, p_owner uuid, p_guest_ids uuid[], p_price_usd numeric, p_template text, p_audience text,
  p_stage_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  n int;
  v_balance int;
  v_skipped jsonb := '{}'::jsonb;
begin
  if not exists (select 1 from public.invitations where id = p_id and owner_id = p_owner) then
    return null;
  end if;
  if p_template not in ('reminder', 'event_reminder', 'thanks', 'event_update') then
    raise exception 'invalid template' using errcode = '22023';
  end if;
  perform public.account_get(p_owner);
  perform 1 from public.invitation_guests where invitation_id = p_id and id = any(p_guest_ids) for update;
  select count(*) filter (where c.reason is null),
         case when count(*) filter (where c.reason is not null) = 0 then '{}'::jsonb
              else jsonb_build_object('skipped', jsonb_build_object(
                'noPhone', count(*) filter (where c.reason = 'noPhone'),
                'landline', count(*) filter (where c.reason = 'landline'),
                'optedOut', count(*) filter (where c.reason = 'optedOut'),
                'queued', count(*) filter (where c.reason = 'queued'))) end
  into n, v_skipped
  from public.whatsapp_notice_candidates(p_id, p_guest_ids, p_template, p_stage_id) c;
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
  insert into public.whatsapp_notices
    (invitation_id, guest_id, owner_id, stage_id, template, audience, status, to_phone, price_usd)
  select p_id, c.guest_id, p_owner, p_stage_id, p_template, p_audience, 'queued', c.phone, p_price_usd
  from public.whatsapp_notice_candidates(p_id, p_guest_ids, p_template, p_stage_id) c
  where c.reason is null;
  return jsonb_build_object('ok', true, 'queued', n, 'balance', v_balance) || v_skipped;
end $$;
