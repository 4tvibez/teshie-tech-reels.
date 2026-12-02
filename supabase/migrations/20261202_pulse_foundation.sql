-- TTR Pulse foundation
-- Additive migration: does not alter or drop existing TTR tables.
-- Apply only after reviewing this migration in Supabase SQL Editor.

create extension if not exists pgcrypto;

-- Administrators are provisioned manually by the project owner using the SQL Editor.
-- No client-side policy permits users to add themselves.
create table if not exists public.pulse_admins (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.pulse_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.pulse_admins a where a.user_id = auth.uid()
  );
$$;

create table if not exists public.pulse_creator_restrictions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null,
  active boolean not null default true,
  expires_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.pulse_events (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 3 and 120),
  description text not null default '',
  event_type text not null check (event_type in ('global','creator','community')),
  creator_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('draft','pending','approved','scheduled','live','completed','rejected','archived')),
  starts_at timestamptz,
  ends_at timestamptz,
  voting_starts_at timestamptz,
  voting_ends_at timestamptz,
  featured boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at),
  check (voting_ends_at is null or voting_starts_at is null or voting_ends_at > voting_starts_at)
);

create table if not exists public.pulse_missions (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 3 and 120),
  description text not null default '',
  mission_type text not null default 'daily' check (mission_type in ('daily','weekly','event')),
  creator_id uuid not null references public.profiles(id) on delete cascade,
  event_id uuid references public.pulse_events(id) on delete set null,
  requires_video boolean not null default true,
  status text not null default 'pending'
    check (status in ('draft','pending','approved','scheduled','active','completed','rejected','archived')),
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

create table if not exists public.pulse_participants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_id uuid references public.pulse_events(id) on delete cascade,
  mission_id uuid references public.pulse_missions(id) on delete cascade,
  joined_at timestamptz not null default now(),
  check ((event_id is not null)::integer + (mission_id is not null)::integer = 1)
);
create unique index if not exists pulse_participants_event_user_uq
  on public.pulse_participants(event_id,user_id) where event_id is not null;
create unique index if not exists pulse_participants_mission_user_uq
  on public.pulse_participants(mission_id,user_id) where mission_id is not null;

create table if not exists public.pulse_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  video_id uuid not null references public.videos(id) on delete cascade,
  event_id uuid references public.pulse_events(id) on delete cascade,
  mission_id uuid references public.pulse_missions(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  review_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  check ((event_id is not null)::integer + (mission_id is not null)::integer = 1)
);
create unique index if not exists pulse_submissions_event_video_uq
  on public.pulse_submissions(event_id,video_id) where event_id is not null;
create unique index if not exists pulse_submissions_mission_video_uq
  on public.pulse_submissions(mission_id,video_id) where mission_id is not null;
create index if not exists pulse_submissions_user_status_idx
  on public.pulse_submissions(user_id,status);

create table if not exists public.pulse_votes (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.pulse_events(id) on delete cascade,
  submission_id uuid not null references public.pulse_submissions(id) on delete cascade,
  voter_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique(event_id,voter_id)
);

create table if not exists public.pulse_achievements (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  description text not null default '',
  icon text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.user_achievements (
  user_id uuid not null references public.profiles(id) on delete cascade,
  achievement_id uuid not null references public.pulse_achievements(id) on delete cascade,
  awarded_by uuid references public.profiles(id) on delete set null,
  awarded_at timestamptz not null default now(),
  primary key(user_id,achievement_id)
);

create table if not exists public.creator_verifications (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  status text not null default 'not_verified' check (status in ('verified','not_verified')),
  verified_at timestamptz,
  checked_at timestamptz not null default now(),
  check ((status = 'verified' and verified_at is not null) or (status = 'not_verified' and verified_at is null))
);

create or replace function public.pulse_creator_is_verified(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.creator_verifications v
    where v.user_id = p_user_id and v.status = 'verified'
  );
$$;

-- Verification is recalculated by trusted database triggers.
-- The current videos table has no visibility column and its SELECT policy is public,
-- so all existing video rows are treated as public until private-video support exists.
create or replace function public.pulse_recalculate_creator_verification(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  account_created timestamptz;
  public_video_count integer;
  approved_submission_count integer;
  has_active_restriction boolean;
  eligible boolean;
begin
  if p_user_id is null then return; end if;

  select created_at into account_created
  from public.profiles where id = p_user_id;

  if account_created is null then
    delete from public.creator_verifications where user_id = p_user_id;
    return;
  end if;

  select count(*) into public_video_count
  from public.videos where user_id = p_user_id;

  select count(*) into approved_submission_count
  from public.pulse_submissions where user_id = p_user_id and status = 'approved';

  select exists (
    select 1 from public.pulse_creator_restrictions r
    where r.user_id = p_user_id
      and r.active = true
      and (r.expires_at is null or r.expires_at > now())
  ) into has_active_restriction;

  eligible := account_created <= now() - interval '30 days'
    and public_video_count >= 10
    and approved_submission_count >= 5
    and not has_active_restriction;

  insert into public.creator_verifications(user_id,status,verified_at,checked_at)
  values (
    p_user_id,
    case when eligible then 'verified' else 'not_verified' end,
    case when eligible then now() else null end,
    now()
  )
  on conflict(user_id) do update set
    status = excluded.status,
    verified_at = case
      when public.creator_verifications.status = 'verified' and excluded.status = 'verified'
        then public.creator_verifications.verified_at
      else excluded.verified_at
    end,
    checked_at = now();
end;
$$;

-- Refresh eligibility when the signed-in creator opens Creator Hub.
-- This handles the 30-day age threshold even if no new content is uploaded that day.
create or replace function public.pulse_refresh_my_verification()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required.';
  end if;
  perform public.pulse_recalculate_creator_verification(auth.uid());
end;
$$;
revoke all on function public.pulse_refresh_my_verification() from public;
grant execute on function public.pulse_refresh_my_verification() to authenticated;

create or replace function public.pulse_recalculate_from_profile()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  perform public.pulse_recalculate_creator_verification(new.id);
  return new;
end; $$;

create or replace function public.pulse_recalculate_from_video()
returns trigger language plpgsql security definer set search_path=public as $$
declare affected_user uuid;
begin
  if tg_op = 'DELETE' then affected_user := old.user_id; else affected_user := new.user_id; end if;
  perform public.pulse_recalculate_creator_verification(affected_user);
  if tg_op = 'DELETE' then return old; else return new; end if;
end; $;

create or replace function public.pulse_recalculate_from_submission()
returns trigger language plpgsql security definer set search_path=public as $$
declare affected_user uuid;
begin
  if tg_op = 'DELETE' then affected_user := old.user_id; else affected_user := new.user_id; end if;
  perform public.pulse_recalculate_creator_verification(affected_user);
  if tg_op = 'DELETE' then return old; else return new; end if;
end; $;

create or replace function public.pulse_recalculate_from_restriction()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if tg_op = 'DELETE' then
    perform public.pulse_recalculate_creator_verification(old.user_id);
    return old;
  elsif tg_op = 'UPDATE' then
    if old.user_id is distinct from new.user_id then
      perform public.pulse_recalculate_creator_verification(old.user_id);
    end if;
    perform public.pulse_recalculate_creator_verification(new.user_id);
    return new;
  else
    perform public.pulse_recalculate_creator_verification(new.user_id);
    return new;
  end if;
end; $$;

drop trigger if exists pulse_profile_verification_check on public.profiles;
create trigger pulse_profile_verification_check after insert or update of created_at on public.profiles
for each row execute function public.pulse_recalculate_from_profile();

drop trigger if exists pulse_video_verification_check on public.videos;
create trigger pulse_video_verification_check after insert or delete on public.videos
for each row execute function public.pulse_recalculate_from_video();

drop trigger if exists pulse_submission_verification_check on public.pulse_submissions;
create trigger pulse_submission_verification_check after insert or update of status or delete on public.pulse_submissions
for each row execute function public.pulse_recalculate_from_submission();

drop trigger if exists pulse_restriction_verification_check on public.pulse_creator_restrictions;
create trigger pulse_restriction_verification_check after insert or update or delete on public.pulse_creator_restrictions
for each row execute function public.pulse_recalculate_from_restriction();

-- Ensure participants can only join events/missions that are open.
create or replace function public.pulse_validate_participant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare target_open boolean;
begin
  if new.event_id is not null then
    select status in ('approved','scheduled','live')
      and (starts_at is null or starts_at <= now())
      and (ends_at is null or ends_at >= now())
      into target_open from public.pulse_events where id = new.event_id;
  else
    select status in ('approved','scheduled','active')
      and (starts_at is null or starts_at <= now())
      and (ends_at is null or ends_at >= now())
      into target_open from public.pulse_missions where id = new.mission_id;
  end if;
  if not coalesce(target_open,false) then
    raise exception 'This event or mission is not currently open for joining.';
  end if;
  return new;
end;
$$;
drop trigger if exists pulse_participant_validate on public.pulse_participants;
create trigger pulse_participant_validate before insert on public.pulse_participants
for each row execute function public.pulse_validate_participant();

-- Ensure a submission references a video owned by the submitting user and an active target.
create or replace function public.pulse_validate_submission()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  video_owner uuid;
  target_active boolean;
  joined boolean;
begin
  -- Review updates may change only moderation fields. Submission identity is immutable.
  if tg_op = 'UPDATE' then
    if new.user_id <> old.user_id or new.video_id <> old.video_id
        or new.event_id is distinct from old.event_id
        or new.mission_id is distinct from old.mission_id then
      raise exception 'Submission ownership, video and target cannot be changed.';
    end if;
    return new;
  end if;

  select user_id into video_owner from public.videos where id = new.video_id;
  if video_owner is distinct from new.user_id then
    raise exception 'You can only submit your own video.';
  end if;

  if new.event_id is not null then
    select status = 'live' and (ends_at is null or ends_at >= now())
      into target_active from public.pulse_events where id = new.event_id;
    select exists(select 1 from public.pulse_participants
      where event_id = new.event_id and user_id = new.user_id) into joined;
  else
    select status = 'active' and (ends_at is null or ends_at >= now())
      into target_active from public.pulse_missions where id = new.mission_id;
    select exists(select 1 from public.pulse_participants
      where mission_id = new.mission_id and user_id = new.user_id) into joined;
  end if;

  if coalesce(target_active,false) is not true then
    raise exception 'This event or mission is not accepting submissions.';
  end if;
  if not coalesce(joined,false) then
    raise exception 'Join the event or mission before submitting.';
  end if;
  return new;
end;
$$;
drop trigger if exists pulse_submission_validate on public.pulse_submissions;
create trigger pulse_submission_validate before insert or update on public.pulse_submissions
for each row execute function public.pulse_validate_submission();

-- Validate every vote in the database, not in browser code.
create or replace function public.pulse_validate_vote()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  event_row public.pulse_events%rowtype;
  entry public.pulse_submissions%rowtype;
begin
  select * into event_row from public.pulse_events where id = new.event_id;
  select * into entry from public.pulse_submissions where id = new.submission_id;

  if event_row.id is null or event_row.status <> 'live'
    or event_row.voting_starts_at is null or event_row.voting_ends_at is null
    or now() < event_row.voting_starts_at or now() > event_row.voting_ends_at then
    raise exception 'Voting is not open for this event.';
  end if;
  if entry.id is null or entry.event_id <> new.event_id or entry.status <> 'approved' then
    raise exception 'This entry is not eligible for voting.';
  end if;
  if entry.user_id = new.voter_id then
    raise exception 'You cannot vote for your own submission.';
  end if;
  return new;
end;
$$;
drop trigger if exists pulse_vote_validate on public.pulse_votes;
create trigger pulse_vote_validate before insert on public.pulse_votes
for each row execute function public.pulse_validate_vote();

-- Keep updated_at current for event and mission records.
create or replace function public.pulse_set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end; $$;
drop trigger if exists pulse_events_updated_at on public.pulse_events;
create trigger pulse_events_updated_at before update on public.pulse_events
for each row execute function public.pulse_set_updated_at();
drop trigger if exists pulse_missions_updated_at on public.pulse_missions;
create trigger pulse_missions_updated_at before update on public.pulse_missions
for each row execute function public.pulse_set_updated_at();

-- Enable RLS on all Pulse tables.
alter table public.pulse_admins enable row level security;
alter table public.pulse_creator_restrictions enable row level security;
alter table public.pulse_events enable row level security;
alter table public.pulse_missions enable row level security;
alter table public.pulse_participants enable row level security;
alter table public.pulse_submissions enable row level security;
alter table public.pulse_votes enable row level security;
alter table public.pulse_achievements enable row level security;
alter table public.user_achievements enable row level security;
alter table public.creator_verifications enable row level security;

-- Admin membership is readable only by the member; no client insert/update/delete policies.
create policy pulse_admins_read_self on public.pulse_admins
for select to authenticated using (user_id = auth.uid());

create policy pulse_restrictions_admin_all on public.pulse_creator_restrictions
for all to authenticated using (public.pulse_is_admin())
with check (public.pulse_is_admin());

create policy pulse_events_public_read on public.pulse_events
for select to anon, authenticated
using (status in ('approved','scheduled','live','completed','archived')
  or creator_id = auth.uid() or public.pulse_is_admin());
create policy pulse_events_creator_insert on public.pulse_events
for insert to authenticated
with check (
  creator_id = auth.uid()
  and (public.pulse_is_admin() or (public.pulse_creator_is_verified(auth.uid()) and status = 'pending'))
);
create policy pulse_events_creator_update on public.pulse_events
for update to authenticated
using (public.pulse_is_admin() or (creator_id = auth.uid() and status in ('draft','pending')))
with check (public.pulse_is_admin() or (creator_id = auth.uid() and status in ('draft','pending')));

create policy pulse_missions_public_read on public.pulse_missions
for select to anon, authenticated
using (status in ('approved','scheduled','active','completed','archived')
  or creator_id = auth.uid() or public.pulse_is_admin());
create policy pulse_missions_creator_insert on public.pulse_missions
for insert to authenticated
with check (
  creator_id = auth.uid()
  and (public.pulse_is_admin() or (public.pulse_creator_is_verified(auth.uid()) and status = 'pending'))
);
create policy pulse_missions_creator_update on public.pulse_missions
for update to authenticated
using (public.pulse_is_admin() or (creator_id = auth.uid() and status in ('draft','pending')))
with check (public.pulse_is_admin() or (creator_id = auth.uid() and status in ('draft','pending')));

create policy pulse_participants_read_self_or_admin on public.pulse_participants
for select to authenticated using (user_id = auth.uid() or public.pulse_is_admin());
create policy pulse_participants_join_self on public.pulse_participants
for insert to authenticated with check (user_id = auth.uid());
create policy pulse_participants_leave_self on public.pulse_participants
for delete to authenticated using (user_id = auth.uid() or public.pulse_is_admin());

create policy pulse_submissions_read_approved_or_owner on public.pulse_submissions
for select to anon, authenticated
using (status = 'approved' or user_id = auth.uid() or public.pulse_is_admin());
create policy pulse_submissions_insert_self on public.pulse_submissions
for insert to authenticated
with check (user_id = auth.uid() and status = 'pending');
create policy pulse_submissions_admin_update on public.pulse_submissions
for update to authenticated
using (public.pulse_is_admin()) with check (public.pulse_is_admin());

create policy pulse_votes_insert_self on public.pulse_votes
for insert to authenticated with check (voter_id = auth.uid());
create policy pulse_votes_read_admin on public.pulse_votes
for select to authenticated using (public.pulse_is_admin());

create policy pulse_achievements_read_active on public.pulse_achievements
for select to anon, authenticated using (active = true or public.pulse_is_admin());
create policy pulse_achievements_admin_all on public.pulse_achievements
for all to authenticated using (public.pulse_is_admin())
with check (public.pulse_is_admin());

create policy user_achievements_read_public on public.user_achievements
for select to anon, authenticated using (true);
create policy user_achievements_admin_all on public.user_achievements
for all to authenticated using (public.pulse_is_admin())
with check (public.pulse_is_admin());

create policy creator_verifications_read_public on public.creator_verifications
for select to anon, authenticated using (true);
-- No client write policy exists for creator_verifications: only trusted triggers/functions can update it.

-- Recalculate current users so the table starts consistent with existing data.
do $$
declare p record;
begin
  for p in select id from public.profiles loop
    perform public.pulse_recalculate_creator_verification(p.id);
  end loop;
end;
$$;

-- NOTE: Current videos schema has no visibility field, and no moderation/restriction
-- system was present in the inspected schema. Restrictions are therefore represented
-- by pulse_creator_restrictions, controlled by provisioned Pulse administrators.
-- To bootstrap an administrator, the project owner must insert their own profile UUID
-- into public.pulse_admins using the Supabase SQL Editor.
