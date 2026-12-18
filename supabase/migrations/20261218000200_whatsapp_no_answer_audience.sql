-- A reminder the host sends by hand (now or set for later) goes to whoever hasn't answered — also a
-- guest the invitation never reached by WhatsApp (added later, invited by phone, a new number): the
-- reminder carries the personal link. 'unanswered' (the scheduled sequence's follow-ups) stays "had
-- the invitation and didn't answer"; 'no_answer' is just "didn't answer", checked again when it goes.

alter table public.whatsapp_notices drop constraint if exists whatsapp_notices_audience_check;
alter table public.whatsapp_notices add constraint whatsapp_notices_audience_check
  check (audience in ('not_received', 'unanswered', 'no_answer', 'attending', 'declined', 'all', 'arrived'));

create or replace function public.whatsapp_audience_match(g public.invitation_guests, p_audience text) returns boolean
language sql stable set search_path = '' as $$
  select case p_audience
    when 'all' then true
    when 'not_received' then not (g.send_status in ('sent', 'delivered', 'read') or g.opened_at is not null)
      and not exists (select 1 from public.rsvp_responses r where r.guest_id = g.id)
    when 'unanswered' then (g.send_status in ('sent', 'delivered', 'read') or g.opened_at is not null)
      and not exists (select 1 from public.rsvp_responses r where r.guest_id = g.id)
    when 'no_answer' then not exists (select 1 from public.rsvp_responses r where r.guest_id = g.id)
    when 'attending' then coalesce((
      select r.attending from public.rsvp_responses r where r.guest_id = g.id
      order by r.updated_at desc, r.created_at desc limit 1), false)
    when 'declined' then coalesce((
      select not r.attending from public.rsvp_responses r where r.guest_id = g.id
      order by r.updated_at desc, r.created_at desc limit 1), false)
    when 'arrived' then exists (
      select 1 from public.checkins c where c.guest_id = g.id and c.deleted_at is null)
    else false
  end
$$;
