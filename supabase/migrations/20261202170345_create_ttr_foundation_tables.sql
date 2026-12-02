-- Minimal TTR Pulse test foundation.
-- This schema mirrors the profiles/videos fields used by the existing TTR app.
-- It is intended only for the isolated TTR Pulse Test project.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique,
  display_name text,
  bio text default '',
  avatar_url text,
  created_at timestamptz default now()
);

create table if not exists public.videos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  video_url text not null,
  caption text default '',
  tags text[] default '{}',
  created_at timestamptz default now()
);

alter table public.profiles enable row level security;
alter table public.videos enable row level security;

create policy "profiles readable" on public.profiles
for select using (true);
create policy "profile self insert" on public.profiles
for insert with check (auth.uid() = id);
create policy "profile self update" on public.profiles
for update using (auth.uid() = id);

create policy "videos readable" on public.videos
for select using (true);
create policy "users publish own videos" on public.videos
for insert to authenticated with check (auth.uid() = user_id);
create policy "users delete own videos" on public.videos
for delete to authenticated using (auth.uid() = user_id);
