-- Templates to submit to Meta from the server (the WhatsApp job, every minute) instead of from an
-- owner's browser (Avihai, Dec 18 2026). A row is added by hand (SQL) with a template name the code
-- builds (features/whatsapp/meta-templates.ts); it is submitted once, and Meta's answer kept.

create table if not exists public.whatsapp_template_submit_queue (
  name text primary key check (name ~ '^[a-z0-9_]{1,100}$'),
  created_at timestamptz not null default now(),
  taken_at timestamptz,
  result jsonb
);
alter table public.whatsapp_template_submit_queue enable row level security;
revoke all on public.whatsapp_template_submit_queue from anon, authenticated;

create or replace function public.whatsapp_template_submit_claim()
returns setof text
language sql security definer set search_path = '' as $$
  update public.whatsapp_template_submit_queue q set taken_at = now()
  where q.name in (
    select x.name from public.whatsapp_template_submit_queue x
    where x.taken_at is null order by x.created_at limit 10 for update skip locked
  )
  returning q.name
$$;

create or replace function public.whatsapp_template_submit_result(p_name text, p_result jsonb)
returns void language sql security definer set search_path = '' as $$
  update public.whatsapp_template_submit_queue set result = p_result where name = p_name;
$$;

revoke all on function public.whatsapp_template_submit_claim() from public, anon, authenticated;
revoke all on function public.whatsapp_template_submit_result(text, jsonb) from public, anon, authenticated;
grant execute on function public.whatsapp_template_submit_claim() to service_role;
grant execute on function public.whatsapp_template_submit_result(text, jsonb) to service_role;
