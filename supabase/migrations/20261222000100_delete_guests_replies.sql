-- Deleting guests can take their replies with them. Without it a deleted guest's "coming" stays as a
-- reply with no guest, and the seating, the event day and the headcount go on counting it.
-- p_replies defaults to false: a caller that doesn't say keeps the replies, unlinked, as before.
drop function public.delete_guests(uuid, uuid, uuid[]);
create function public.delete_guests(
  p_id uuid, p_owner_id uuid, p_guest_ids uuid[], p_replies boolean default false
) returns int
language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  if not exists (select 1 from public.invitations where id = p_id and owner_id = p_owner_id) then
    return null;
  end if;
  -- the guests first, as everything that saves an answer does (submit_rsvp, owner_set_response, the
  -- WhatsApp buttons): an answer sent at this very moment waits, and never meets this in a deadlock or
  -- stays behind with no guest
  perform 1 from public.invitation_guests
    where invitation_id = p_id and id = any(p_guest_ids) order by id for update;
  -- their replies before them, while they still point at the guests
  if p_replies then
    delete from public.rsvp_responses where invitation_id = p_id and guest_id = any(p_guest_ids);
  end if;
  delete from public.invitation_guests where invitation_id = p_id and id = any(p_guest_ids);
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.delete_guests(uuid, uuid, uuid[], boolean) from public, anon, authenticated;
grant execute on function public.delete_guests(uuid, uuid, uuid[], boolean) to service_role;
