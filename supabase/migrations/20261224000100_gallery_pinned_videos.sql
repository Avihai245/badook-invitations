-- A video of the hosts at the top of the event's gallery that stays where it is, in Google Drive: the
-- guests' page plays it from there, and nothing of it is uploaded or stored here. Kept apart from the
-- guests' items on purpose: it has no file of ours, so the ZIP, the screen in the hall, the album, the
-- likes and the counts have nothing to do with it. It goes with the gallery.

create table public.gallery_pinned_videos (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references public.galleries(invitation_id) on delete cascade,
  -- the file's id only, never an address: the page builds the player's address itself
  drive_file_id text not null check (drive_file_id ~ '^[A-Za-z0-9_-]{20,100}$'),
  title text not null default '' check (char_length(title) <= 120),
  position int not null default 0,
  created_at timestamptz not null default now(),
  unique (invitation_id, drive_file_id)
);
alter table public.gallery_pinned_videos enable row level security;
revoke all on public.gallery_pinned_videos from anon, authenticated;
