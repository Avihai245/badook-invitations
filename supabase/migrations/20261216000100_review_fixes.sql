-- Review fixes (2026-12):
--   · billing_tranzila_stuck: Tranzila purchases still pending some minutes after a card was charged
--     for them (a claim was taken): the charge may have gone through with nothing given. The daily run
--     lists them to support (features/billing/server/billing.ts, reportStuckTranzila).

-- Purchases (Tranzila) still pending though a charge was attempted for them: older than p_min_minutes,
-- newer than p_max_days. Server only.
create or replace function public.billing_tranzila_stuck(p_min_minutes int, p_max_days int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', b.id,
           'userId', b.user_id,
           'product', b.product,
           'amount', b.amount,
           'createdAt', b.created_at,
           'chargedAt', (select max(c.created_at) from public.billing_claims c
                         where c.id like 'tranzila:checkout:' || b.id::text || ':%')
         ) order by b.created_at), '[]'::jsonb)
  from public.billing_checkouts b
  where b.provider = 'tranzila'
    and b.status = 'pending'
    and b.created_at > now() - make_interval(days => p_max_days)
    and exists (
      select 1 from public.billing_claims c
      where c.id like 'tranzila:checkout:' || b.id::text || ':%'
        and c.created_at < now() - make_interval(mins => p_min_minutes)
    )
$$;

revoke execute on function public.billing_tranzila_stuck(int, int) from public, anon, authenticated;
grant execute on function public.billing_tranzila_stuck(int, int) to service_role;
