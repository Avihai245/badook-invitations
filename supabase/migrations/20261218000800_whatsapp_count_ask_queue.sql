-- Temporary (Avihai, Dec 18 2026): guests to ask in WhatsApp how many are coming, sent by the server
-- itself (the WhatsApp job, every minute) instead of from an owner's browser. A row is added by hand
-- (SQL); unset_too also asks a guest whose invited count isn't set. Each row is sent once.

create table if not exists public.whatsapp_count_ask_queue (
  guest_id uuid primary key references public.invitation_guests (id) on delete cascade,
  unset_too boolean not null default false,
  created_at timestamptz not null default now(),
  taken_at timestamptz,
  outcome text
);
alter table public.whatsapp_count_ask_queue enable row level security;
revoke all on public.whatsapp_count_ask_queue from anon, authenticated;

-- the rows not yet taken, taken now (each one once)
create or replace function public.whatsapp_count_ask_claim(p_limit int default 20)
returns table (guest_id uuid, unset_too boolean)
language sql security definer set search_path = '' as $$
  update public.whatsapp_count_ask_queue q set taken_at = now()
  where q.guest_id in (
    select x.guest_id from public.whatsapp_count_ask_queue x
    where x.taken_at is null order by x.created_at limit greatest(1, least(p_limit, 50))
    for update skip locked
  )
  returning q.guest_id, q.unset_too
$$;

create or replace function public.whatsapp_count_ask_result(p_guest_id uuid, p_outcome text)
returns void language sql security definer set search_path = '' as $$
  update public.whatsapp_count_ask_queue set outcome = left(p_outcome, 200) where guest_id = p_guest_id;
$$;

revoke all on function public.whatsapp_count_ask_claim(int) from public, anon, authenticated;
revoke all on function public.whatsapp_count_ask_result(uuid, text) from public, anon, authenticated;
grant execute on function public.whatsapp_count_ask_claim(int) to service_role;
grant execute on function public.whatsapp_count_ask_result(uuid, text) to service_role;
