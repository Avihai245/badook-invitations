-- The agent chat (features/agent, docs/chat-agent/PLAN.md): a host talks to an assistant that acts in
-- their own account — creates and edits invitations, manages guests, seats tables, sends and schedules
-- messages — through the same host API the screens use.
--
-- What it keeps:
--   agent_threads   one conversation of a host (optionally on one event), with a short lease so two
--                   turns of the same thread never run at once;
--   agent_messages  the conversation as the model reads it (Messages API content blocks);
--   agent_actions   every write the agent made or proposed: the tool, its input and a hash of it, the
--                   risk level, who acted (a staff member acting as the host is recorded as themself),
--                   the result and how to undo it. A proposal (R2/R3) is single use: confirming claims
--                   it once, with the same input hash, before it expires. tool_use_id is unique per
--                   thread, so a retried model step never runs a tool twice;
--   agent_uploads   a table the host attached (a guest list file, parsed in the browser).
-- Kept: uploads 7 days, threads 90 days after their last activity (agent_purge, the daily run).
--
-- Same rules as the rest of the app: row level security on and no policies, SECURITY DEFINER functions
-- with an empty search_path that check the owner, service_role only. Additive only.

create table public.agent_threads (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  invitation_id uuid references public.invitations(id) on delete set null,
  title text check (title is null or char_length(title) <= 120),
  lease_token uuid,
  lease_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index agent_threads_owner on public.agent_threads (owner_id, updated_at desc);
create index agent_threads_invitation on public.agent_threads (invitation_id);
create trigger agent_threads_touch before update on public.agent_threads
  for each row execute function public.touch_updated_at();

create table public.agent_messages (
  id bigint generated always as identity primary key,
  thread_id uuid not null references public.agent_threads(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content jsonb not null,
  created_at timestamptz not null default now()
);
create index agent_messages_thread on public.agent_messages (thread_id, id);

create table public.agent_actions (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.agent_threads(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  -- who acted: the host, or the staff member acting as them
  actor_id uuid not null,
  invitation_id uuid references public.invitations(id) on delete set null,
  tool text not null check (char_length(tool) between 1 and 60),
  input jsonb not null,
  input_hash text not null check (char_length(input_hash) = 64),
  risk text not null check (risk in ('R0', 'R1', 'R2', 'R3')),
  tool_use_id text check (tool_use_id is null or char_length(tool_use_id) <= 100),
  status text not null check (status in ('pending', 'running', 'done', 'failed', 'canceled', 'expired', 'undone')),
  card jsonb,
  result jsonb,
  undo jsonb,
  error text check (error is null or char_length(error) <= 300),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create unique index agent_actions_tool_use on public.agent_actions (thread_id, tool_use_id)
  where tool_use_id is not null;
create index agent_actions_thread on public.agent_actions (thread_id, created_at);
create index agent_actions_owner on public.agent_actions (owner_id, created_at desc);

create table public.agent_uploads (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  thread_id uuid references public.agent_threads(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  headers jsonb not null,
  rows jsonb not null,
  created_at timestamptz not null default now()
);
create index agent_uploads_owner on public.agent_uploads (owner_id, created_at desc);

alter table public.agent_threads enable row level security;
alter table public.agent_messages enable row level security;
alter table public.agent_actions enable row level security;
alter table public.agent_uploads enable row level security;
revoke all on public.agent_threads from anon, authenticated;
revoke all on public.agent_messages from anon, authenticated;
revoke all on public.agent_actions from anon, authenticated;
revoke all on public.agent_uploads from anon, authenticated;

-- ─── threads ────────────────────────────────────────────────────────────────────────────────────

create function public.agent_thread_json(t public.agent_threads) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id, 'ownerId', t.owner_id, 'invitationId', t.invitation_id, 'title', t.title,
    'createdAt', t.created_at, 'updatedAt', t.updated_at
  )
$$;

-- The host's thread (p_thread), or a new one; an event the host doesn't own is ignored (null).
create function public.agent_thread_open(p_owner uuid, p_thread uuid, p_invitation uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t public.agent_threads;
  inv uuid;
begin
  select id into inv from public.invitations where id = p_invitation and owner_id = p_owner;
  if p_thread is not null then
    select * into t from public.agent_threads where id = p_thread and owner_id = p_owner;
    if not found then return null; end if;
    if inv is not null and t.invitation_id is distinct from inv then
      update public.agent_threads set invitation_id = inv where id = t.id returning * into t;
    end if;
    return public.agent_thread_json(t);
  end if;
  insert into public.agent_threads (owner_id, invitation_id) values (p_owner, inv) returning * into t;
  return public.agent_thread_json(t);
end $$;

-- A lease on the thread for p_seconds: true when this caller holds it now (free, expired, or its own).
create function public.agent_thread_lease(p_owner uuid, p_thread uuid, p_token uuid, p_seconds int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  update public.agent_threads
     set lease_token = p_token, lease_until = now() + make_interval(secs => least(greatest(p_seconds, 1), 120))
   where id = p_thread and owner_id = p_owner
     and (lease_token is null or lease_until < now() or lease_token = p_token);
  get diagnostics n = row_count;
  return n = 1;
end $$;

create function public.agent_thread_release(p_owner uuid, p_thread uuid, p_token uuid) returns void
language sql security definer set search_path = '' as $$
  update public.agent_threads set lease_token = null, lease_until = null
   where id = p_thread and owner_id = p_owner and lease_token = p_token
$$;

-- ─── messages ───────────────────────────────────────────────────────────────────────────────────

create function public.agent_messages_list(p_owner uuid, p_thread uuid, p_limit int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'role', m.role, 'content', m.content) order by m.id), '[]'::jsonb)
    from (
      select m.* from public.agent_messages m
        join public.agent_threads t on t.id = m.thread_id
       where m.thread_id = p_thread and t.owner_id = p_owner
       order by m.id desc
       limit least(greatest(p_limit, 1), 400)
    ) m
$$;

create function public.agent_message_add(p_owner uuid, p_thread uuid, p_role text, p_content jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  new_id bigint;
begin
  if not exists (select 1 from public.agent_threads where id = p_thread and owner_id = p_owner) then
    return null;
  end if;
  insert into public.agent_messages (thread_id, role, content) values (p_thread, p_role, p_content)
    returning id into new_id;
  update public.agent_threads set updated_at = now() where id = p_thread;
  return new_id;
end $$;

-- ─── actions ────────────────────────────────────────────────────────────────────────────────────

create function public.agent_action_json(a public.agent_actions) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', a.id, 'threadId', a.thread_id, 'ownerId', a.owner_id, 'actorId', a.actor_id,
    'invitationId', a.invitation_id, 'tool', a.tool, 'input', a.input, 'inputHash', a.input_hash,
    'risk', a.risk, 'toolUseId', a.tool_use_id, 'status', a.status, 'card', a.card,
    'result', a.result, 'undo', a.undo, 'error', a.error, 'expiresAt', a.expires_at,
    'createdAt', a.created_at, 'finishedAt', a.finished_at
  )
$$;

-- Records an action; the same tool_use_id in the same thread returns the one recorded before
-- (`existing`: true) instead of a second row.
create function public.agent_action_create(
  p_owner uuid, p_thread uuid, p_actor uuid, p_invitation uuid, p_tool text, p_input jsonb,
  p_hash text, p_risk text, p_tool_use_id text, p_status text, p_card jsonb, p_expires timestamptz
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a public.agent_actions;
begin
  if not exists (select 1 from public.agent_threads where id = p_thread and owner_id = p_owner) then
    return null;
  end if;
  if p_tool_use_id is not null then
    select * into a from public.agent_actions where thread_id = p_thread and tool_use_id = p_tool_use_id;
    if found then return public.agent_action_json(a) || jsonb_build_object('existing', true); end if;
  end if;
  insert into public.agent_actions (thread_id, owner_id, actor_id, invitation_id, tool, input, input_hash,
                                    risk, tool_use_id, status, card, expires_at)
  values (p_thread, p_owner, p_actor, p_invitation, p_tool, p_input, p_hash, p_risk, p_tool_use_id,
          p_status, p_card, p_expires)
  returning * into a;
  return public.agent_action_json(a) || jsonb_build_object('existing', false);
end $$;

create function public.agent_action_get(p_owner uuid, p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.agent_action_json(a) from public.agent_actions a where a.id = p_id and a.owner_id = p_owner
$$;

-- Claims a pending proposal to run it: once, with the same input hash, before it expires. A proposal
-- past its time becomes `expired`. Returns the action, or null when it can't run.
create function public.agent_action_claim(p_owner uuid, p_id uuid, p_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a public.agent_actions;
begin
  update public.agent_actions set status = 'expired', finished_at = now()
   where id = p_id and owner_id = p_owner and status = 'pending' and expires_at < now();
  update public.agent_actions set status = 'running'
   where id = p_id and owner_id = p_owner and status = 'pending' and input_hash = p_hash
     and (expires_at is null or expires_at >= now())
  returning * into a;
  if not found then return null; end if;
  return public.agent_action_json(a);
end $$;

-- Marks an action done/failed/canceled/undone with its result and undo step. `from` guards the
-- transition (a canceled proposal can't be finished; an action is undone only from done, once).
create function public.agent_action_finish(
  p_owner uuid, p_id uuid, p_from text[], p_status text, p_result jsonb, p_undo jsonb, p_error text
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  n int;
begin
  update public.agent_actions
     set status = p_status, result = coalesce(p_result, result), undo = coalesce(p_undo, undo),
         error = left(p_error, 300), finished_at = now()
   where id = p_id and owner_id = p_owner and status = any(p_from);
  get diagnostics n = row_count;
  return n = 1;
end $$;

create function public.agent_actions_list(p_owner uuid, p_thread uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(public.agent_action_json(a) order by a.created_at), '[]'::jsonb)
    from public.agent_actions a where a.thread_id = p_thread and a.owner_id = p_owner
$$;

-- ─── uploads ────────────────────────────────────────────────────────────────────────────────────

create function public.agent_upload_add(p_owner uuid, p_thread uuid, p_name text, p_headers jsonb, p_rows jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid;
begin
  if p_thread is not null and not exists (select 1 from public.agent_threads where id = p_thread and owner_id = p_owner) then
    return null;
  end if;
  insert into public.agent_uploads (owner_id, thread_id, name, headers, rows)
  values (p_owner, p_thread, left(p_name, 200), p_headers, p_rows) returning id into new_id;
  return new_id;
end $$;

create function public.agent_upload_get(p_owner uuid, p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', u.id, 'name', u.name, 'headers', u.headers, 'rows', u.rows)
    from public.agent_uploads u where u.id = p_id and u.owner_id = p_owner
     and u.created_at > now() - interval '7 days'
$$;

-- ─── keeping ────────────────────────────────────────────────────────────────────────────────────

create function public.agent_purge() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uploads int;
  threads int;
begin
  delete from public.agent_uploads where created_at < now() - interval '7 days';
  get diagnostics uploads = row_count;
  delete from public.agent_threads where updated_at < now() - interval '90 days';
  get diagnostics threads = row_count;
  update public.agent_actions set status = 'expired', finished_at = now()
   where status = 'pending' and expires_at < now();
  return jsonb_build_object('uploads', uploads, 'threads', threads);
end $$;

-- ─── privileges: service_role only ──────────────────────────────────────────────────────────────

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.agent_thread_json(public.agent_threads)',
    'public.agent_action_json(public.agent_actions)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
  foreach f in array array[
    'public.agent_thread_open(uuid, uuid, uuid)',
    'public.agent_thread_lease(uuid, uuid, uuid, int)',
    'public.agent_thread_release(uuid, uuid, uuid)',
    'public.agent_messages_list(uuid, uuid, int)',
    'public.agent_message_add(uuid, uuid, text, jsonb)',
    'public.agent_action_create(uuid, uuid, uuid, uuid, text, jsonb, text, text, text, text, jsonb, timestamptz)',
    'public.agent_action_get(uuid, uuid)',
    'public.agent_action_claim(uuid, uuid, text)',
    'public.agent_action_finish(uuid, uuid, text[], text, jsonb, jsonb, text)',
    'public.agent_actions_list(uuid, uuid)',
    'public.agent_upload_add(uuid, uuid, text, jsonb, jsonb)',
    'public.agent_upload_get(uuid, uuid)',
    'public.agent_purge()'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
