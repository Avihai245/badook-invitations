-- The free plan keeps the files a host uploads to an invitation (photos, videos, music) for two months
-- after the event; the app's daily run then deletes them from storage (features/invitations/server/
-- free-media). The invitation, its guests and its replies stay.
--
-- APPLYING THIS FILE TURNS THE DELETION ON: until free_media_due exists the daily run does nothing.
-- Apply it only when the privacy policy in force says so (version 2 does; version 1 is frozen and doesn't).
-- To see first what would go, run on its own:  select * from public.free_media_due(2, 1000);

begin;

-- The date the event is over: the later of what guests see and what the host is editing. null when
-- neither has a proper date (such an invitation is never touched).
create function public.free_media_event_date(i public.invitations) returns date
language sql stable set search_path = '' as $$
  select max(d::date) from (values (i.draft#>>'{event,date}'), (i.published#>>'{event,date}')) v(d)
  where d ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$'
$$;

-- The uploaded files whose time has come. All of these must hold:
--   · the owner is on the free plan, and a paid plan they had ended p_months ago or more
--   · the event was more than p_months ago, and so was the upload
--   · no other invitation of theirs, still within its time, uses the file (a copy, a save-the-date)
-- The invitation read aloud (invitation_voice) keeps its own files.
create function public.free_media_due(p_months int, p_limit int)
returns table (invitation_id uuid, owner_email text, path text)
language sql stable security definer set search_path = '' as $$
  select i.id, u.email::text, o.name
  from storage.objects o
  join public.invitations i
    on i.owner_id::text = split_part(o.name, '/', 1) and i.id::text = split_part(o.name, '/', 2)
  join auth.users u on u.id = i.owner_id
  left join public.accounts a on a.user_id = i.owner_id
  where o.bucket_id = 'invitation-media'
    and p_months >= 1
    and o.created_at < now() - make_interval(months => p_months)
    and public.free_media_event_date(i) < (now() - make_interval(months => p_months))::date
    and public.admin_effective_plan(
      a.plan, a.plan_status, a.plan_renews_at, a.billing_provider, public.admin_env_owner(u.email::text)
    ) = 'free'
    and (a.plan_renews_at is null or a.plan_renews_at < now() - make_interval(months => p_months))
    and not exists (select 1 from public.invitation_voice v where v.path = o.name)
    and not exists (
      select 1 from public.invitations x
      where x.owner_id = i.owner_id and x.id <> i.id
        and coalesce(public.free_media_event_date(x) >= (now() - make_interval(months => p_months))::date, true)
        and (position('upload:' || o.name in x.draft::text) > 0
          or position('upload:' || o.name in coalesce(x.published::text, '')) > 0)
    )
  order by o.created_at
  limit greatest(p_limit, 0)
$$;

-- The files are gone: wherever the owner's invitations showed one, the design's own art shows instead
-- of a broken picture ('template:removed' names no file of any design).
create function public.free_media_forget(p_invitation uuid, p_paths text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  p text;
begin
  foreach p in array p_paths loop
    update public.invitations x set
      draft = replace(x.draft::text, '"upload:' || p || '"', '"template:removed"')::jsonb,
      published = replace(x.published::text, '"upload:' || p || '"', '"template:removed"')::jsonb
    where x.owner_id = (select owner_id from public.invitations where id = p_invitation)
      and (position('"upload:' || p || '"' in x.draft::text) > 0
        or position('"upload:' || p || '"' in coalesce(x.published::text, '')) > 0);
  end loop;
end $$;

revoke all on function public.free_media_event_date(public.invitations),
  public.free_media_due(int, int), public.free_media_forget(uuid, text[])
  from public, anon, authenticated;
grant execute on function public.free_media_event_date(public.invitations),
  public.free_media_due(int, int), public.free_media_forget(uuid, text[]) to service_role;

commit;
