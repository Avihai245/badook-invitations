-- Seating and planning move from the free plan to Pro (features/flags/features.ts). A free event that
-- already has tables or a plan keeps the tool it uses: a grant on the event, as an admin gives one
-- (invitation_feature_grant). Insights get no grant.
--
-- APPLY THIS BEFORE deploying the code that locks them: while they are free the grant changes nothing.
-- Running it again is harmless (it also takes in events started since).

begin;

with free_events as (
  select i.id
  from public.invitations i
  join auth.users u on u.id = i.owner_id
  left join public.accounts a on a.user_id = i.owner_id
  where public.admin_effective_plan(
    a.plan, a.plan_status, a.plan_renews_at, a.billing_provider, public.admin_env_owner(u.email::text)
  ) = 'free'
), used as (
  select e.id, 'seating' as feature from free_events e
  where exists (select 1 from public.seating_tables t where t.invitation_id = e.id)
  union all
  select e.id, 'planning' from free_events e
  where exists (select 1 from public.plan_settings s where s.invitation_id = e.id)
), grants as (
  select id, bool_or(feature = 'seating') as seating, bool_or(feature = 'planning') as planning
  from used group by id
)
update public.invitations i
set features = jsonb_set(
  i.features, '{grant}',
  public.feature_list_set(
    public.feature_list_set(i.features -> 'grant', 'seating', g.seating or coalesce(i.features -> 'grant' ? 'seating', false)),
    'planning', g.planning or coalesce(i.features -> 'grant' ? 'planning', false)
  )
)
from grants g
where g.id = i.id;

commit;
