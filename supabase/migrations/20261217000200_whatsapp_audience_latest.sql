-- Who a guest is to a message follows their latest reply: when two replies share the same moment
-- (two submits at once), the newer row decides — as the seating and the head count already do.
create or replace function public.whatsapp_audience_match(g public.invitation_guests, p_audience text) returns boolean
language sql stable set search_path = '' as $$
  select case p_audience
    when 'all' then true
    when 'not_received' then not (g.send_status in ('sent', 'delivered', 'read') or g.opened_at is not null)
      and not exists (select 1 from public.rsvp_responses r where r.guest_id = g.id)
    when 'unanswered' then (g.send_status in ('sent', 'delivered', 'read') or g.opened_at is not null)
      and not exists (select 1 from public.rsvp_responses r where r.guest_id = g.id)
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
