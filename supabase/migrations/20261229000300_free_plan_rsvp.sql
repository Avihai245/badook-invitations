-- The guests' replies move from the free plan to Pro (features/flags/features.ts, `rsvp`). A free event
-- whose guests may already have the form — it is published, or replies came in — keeps them: a grant on
-- the event, as an admin gives one (invitation_feature_grant).
--
-- APPLY THIS ONCE, BEFORE deploying the code that locks them: while they are free the grant changes
-- nothing. Run again later it would also open the replies to events published since, without them.

begin;

with free_events as (
  select i.id
  from public.invitations i
  join auth.users u on u.id = i.owner_id
  left join public.accounts a on a.user_id = i.owner_id
  where public.admin_effective_plan(
    a.plan, a.plan_status, a.plan_renews_at, a.billing_provider, public.admin_env_owner(u.email::text)
  ) = 'free'
  and (
    i.status = 'published'
    or exists (select 1 from public.rsvp_responses r where r.invitation_id = i.id)
  )
)
update public.invitations i
set features = jsonb_set(i.features, '{grant}', public.feature_list_set(i.features -> 'grant', 'rsvp', true))
from free_events e
where e.id = i.id;

commit;
