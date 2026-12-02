-- TTR Pulse security and test-environment hardening.
-- Apply after 20261202_pulse_foundation.sql. This migration is additive and scoped
-- to the TTR Pulse Test project; it does not modify the original live project.

create schema if not exists pulse_private;
revoke all on schema pulse_private from public;
grant usage on schema pulse_private to anon, authenticated;

-- Move SECURITY DEFINER helpers out of the exposed public API schema.
do $$
begin
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='pulse_is_admin' and p.prosecdef
  ) then
    execute 'alter function public.pulse_is_admin() set schema pulse_private';
  end if;
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='pulse_creator_is_verified' and p.prosecdef
  ) then
    execute 'alter function public.pulse_creator_is_verified(uuid) set schema pulse_private';
  end if;
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='pulse_refresh_my_verification' and p.prosecdef
  ) then
    execute 'alter function public.pulse_refresh_my_verification() set schema pulse_private';
  end if;
end
$$;

alter function pulse_private.pulse_is_admin() set search_path = '';
alter function pulse_private.pulse_creator_is_verified(uuid) set search_path = '';
alter function pulse_private.pulse_refresh_my_verification() set search_path = '';

create or replace function pulse_private.pulse_creator_is_verified(p_user_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select p_user_id = (select auth.uid())
    and exists (
      select 1 from public.creator_verifications v
      where v.user_id = p_user_id and v.status = 'verified'
    );
$$;

revoke all on function pulse_private.pulse_is_admin() from public;
grant execute on function pulse_private.pulse_is_admin() to anon, authenticated;
revoke all on function pulse_private.pulse_creator_is_verified(uuid) from public;
grant execute on function pulse_private.pulse_creator_is_verified(uuid) to authenticated;
revoke all on function pulse_private.pulse_refresh_my_verification() from public, anon;
grant execute on function pulse_private.pulse_refresh_my_verification() to authenticated;

-- Public wrappers are SECURITY INVOKER; privileged work remains private.
create or replace function public.pulse_is_admin()
returns boolean language sql stable security invoker set search_path = ''
as $$ select pulse_private.pulse_is_admin(); $$;

create or replace function public.pulse_creator_is_verified(p_user_id uuid)
returns boolean language sql stable security invoker set search_path = ''
as $$ select pulse_private.pulse_creator_is_verified(p_user_id); $$;

create or replace function public.pulse_refresh_my_verification()
returns void language plpgsql security invoker set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Authentication required.'; end if;
  perform pulse_private.pulse_refresh_my_verification();
end;
$$;

revoke all on function public.pulse_is_admin() from public;
grant execute on function public.pulse_is_admin() to anon, authenticated;
revoke all on function public.pulse_creator_is_verified(uuid) from public;
grant execute on function public.pulse_creator_is_verified(uuid) to authenticated;
revoke all on function public.pulse_refresh_my_verification() from public, anon;
grant execute on function public.pulse_refresh_my_verification() to authenticated;

-- Lock down internal SECURITY DEFINER and trigger functions.
alter function public.pulse_recalculate_creator_verification(uuid) set search_path = '';
alter function public.pulse_recalculate_from_profile() set search_path = '';
alter function public.pulse_recalculate_from_video() set search_path = '';
alter function public.pulse_recalculate_from_submission() set search_path = '';
alter function public.pulse_recalculate_from_restriction() set search_path = '';
alter function public.pulse_validate_participant() set search_path = '';
alter function public.pulse_validate_submission() set search_path = '';
alter function public.pulse_validate_vote() set search_path = '';
alter function public.pulse_set_updated_at() set search_path = '';

revoke all on function public.pulse_recalculate_creator_verification(uuid) from public, anon, authenticated;
revoke all on function public.pulse_recalculate_from_profile() from public, anon, authenticated;
revoke all on function public.pulse_recalculate_from_video() from public, anon, authenticated;
revoke all on function public.pulse_recalculate_from_submission() from public, anon, authenticated;
revoke all on function public.pulse_recalculate_from_restriction() from public, anon, authenticated;
revoke all on function public.pulse_validate_participant() from public, anon, authenticated;
revoke all on function public.pulse_validate_submission() from public, anon, authenticated;
revoke all on function public.pulse_validate_vote() from public, anon, authenticated;
revoke all on function public.pulse_set_updated_at() from public, anon, authenticated;

-- Optimize base-table RLS policies for the test environment.
drop policy if exists "profile self insert" on public.profiles;
create policy "profile self insert" on public.profiles
for insert with check ((select auth.uid()) = id);
drop policy if exists "profile self update" on public.profiles;
create policy "profile self update" on public.profiles
for update using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);
drop policy if exists "users publish own videos" on public.videos;
create policy "users publish own videos" on public.videos
for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "users delete own videos" on public.videos;
create policy "users delete own videos" on public.videos
for delete to authenticated using ((select auth.uid()) = user_id);

-- Recreate Pulse policies with stable auth.uid() evaluation.
drop policy if exists pulse_admins_read_self on public.pulse_admins;
create policy pulse_admins_read_self on public.pulse_admins
for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists pulse_restrictions_admin_all on public.pulse_creator_restrictions;
create policy pulse_restrictions_admin_all on public.pulse_creator_restrictions
for all to authenticated using (public.pulse_is_admin())
with check (public.pulse_is_admin());

drop policy if exists pulse_events_public_read on public.pulse_events;
create policy pulse_events_public_read on public.pulse_events
for select to anon, authenticated
using (status in ('approved','scheduled','live','completed','archived')
  or creator_id = (select auth.uid()) or public.pulse_is_admin());
drop policy if exists pulse_events_creator_insert on public.pulse_events;
create policy pulse_events_creator_insert on public.pulse_events
for insert to authenticated
with check (creator_id = (select auth.uid())
  and (public.pulse_is_admin() or (public.pulse_creator_is_verified((select auth.uid())) and status = 'pending')));
drop policy if exists pulse_events_creator_update on public.pulse_events;
create policy pulse_events_creator_update on public.pulse_events
for update to authenticated
using (public.pulse_is_admin() or (creator_id = (select auth.uid()) and status in ('draft','pending')))
with check (public.pulse_is_admin() or (creator_id = (select auth.uid()) and status in ('draft','pending')));

drop policy if exists pulse_missions_public_read on public.pulse_missions;
create policy pulse_missions_public_read on public.pulse_missions
for select to anon, authenticated
using (status in ('approved','scheduled','active','completed','archived')
  or creator_id = (select auth.uid()) or public.pulse_is_admin());
drop policy if exists pulse_missions_creator_insert on public.pulse_missions;
create policy pulse_missions_creator_insert on public.pulse_missions
for insert to authenticated
with check (creator_id = (select auth.uid())
  and (public.pulse_is_admin() or (public.pulse_creator_is_verified((select auth.uid())) and status = 'pending')));
drop policy if exists pulse_missions_creator_update on public.pulse_missions;
create policy pulse_missions_creator_update on public.pulse_missions
for update to authenticated
using (public.pulse_is_admin() or (creator_id = (select auth.uid()) and status in ('draft','pending')))
with check (public.pulse_is_admin() or (creator_id = (select auth.uid()) and status in ('draft','pending')));

drop policy if exists pulse_participants_read_self_or_admin on public.pulse_participants;
create policy pulse_participants_read_self_or_admin on public.pulse_participants
for select to authenticated using (user_id = (select auth.uid()) or public.pulse_is_admin());
drop policy if exists pulse_participants_join_self on public.pulse_participants;
create policy pulse_participants_join_self on public.pulse_participants
for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists pulse_participants_leave_self on public.pulse_participants;
create policy pulse_participants_leave_self on public.pulse_participants
for delete to authenticated using (user_id = (select auth.uid()) or public.pulse_is_admin());

drop policy if exists pulse_submissions_read_approved_or_owner on public.pulse_submissions;
create policy pulse_submissions_read_approved_or_owner on public.pulse_submissions
for select to anon, authenticated
using (status = 'approved' or user_id = (select auth.uid()) or public.pulse_is_admin());
drop policy if exists pulse_submissions_insert_self on public.pulse_submissions;
create policy pulse_submissions_insert_self on public.pulse_submissions
for insert to authenticated with check (user_id = (select auth.uid()) and status = 'pending');
drop policy if exists pulse_submissions_admin_update on public.pulse_submissions;
create policy pulse_submissions_admin_update on public.pulse_submissions
for update to authenticated using (public.pulse_is_admin())
with check (public.pulse_is_admin());

drop policy if exists pulse_votes_insert_self on public.pulse_votes;
create policy pulse_votes_insert_self on public.pulse_votes
for insert to authenticated with check (voter_id = (select auth.uid()));
drop policy if exists pulse_votes_read_admin on public.pulse_votes;
create policy pulse_votes_read_admin on public.pulse_votes
for select to authenticated using (public.pulse_is_admin());

drop policy if exists pulse_achievements_read_active on public.pulse_achievements;
create policy pulse_achievements_read_active on public.pulse_achievements
for select to anon, authenticated using (active = true or public.pulse_is_admin());
drop policy if exists pulse_achievements_admin_all on public.pulse_achievements;
drop policy if exists pulse_achievements_admin_insert on public.pulse_achievements;
drop policy if exists pulse_achievements_admin_update on public.pulse_achievements;
drop policy if exists pulse_achievements_admin_delete on public.pulse_achievements;
create policy pulse_achievements_admin_insert on public.pulse_achievements
for insert to authenticated with check (public.pulse_is_admin());
create policy pulse_achievements_admin_update on public.pulse_achievements
for update to authenticated using (public.pulse_is_admin()) with check (public.pulse_is_admin());
create policy pulse_achievements_admin_delete on public.pulse_achievements
for delete to authenticated using (public.pulse_is_admin());

drop policy if exists user_achievements_read_public on public.user_achievements;
create policy user_achievements_read_public on public.user_achievements
for select to anon, authenticated using (true);
drop policy if exists user_achievements_admin_all on public.user_achievements;
drop policy if exists user_achievements_admin_insert on public.user_achievements;
drop policy if exists user_achievements_admin_update on public.user_achievements;
drop policy if exists user_achievements_admin_delete on public.user_achievements;
create policy user_achievements_admin_insert on public.user_achievements
for insert to authenticated with check (public.pulse_is_admin());
create policy user_achievements_admin_update on public.user_achievements
for update to authenticated using (public.pulse_is_admin()) with check (public.pulse_is_admin());
create policy user_achievements_admin_delete on public.user_achievements
for delete to authenticated using (public.pulse_is_admin());

drop policy if exists creator_verifications_read_public on public.creator_verifications;
create policy creator_verifications_read_public on public.creator_verifications
for select to anon, authenticated using (true);

-- Create profiles automatically when test users sign up.
create or replace function pulse_private.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare base_username text;
begin
  base_username := lower(regexp_replace(split_part(coalesce(new.email,''),'@',1),'[^a-z0-9_]+','_','g'));
  if base_username = '' then base_username := 'creator'; end if;
  insert into public.profiles(id,username,display_name,created_at)
  values (new.id,base_username||'_'||substr(new.id::text,1,6),
    coalesce(new.raw_user_meta_data->>'display_name',base_username),coalesce(new.created_at,now()))
  on conflict(id) do nothing;
  return new;
end;
$$;
revoke all on function pulse_private.handle_new_user() from public, anon, authenticated;
drop trigger if exists pulse_create_profile_after_signup on auth.users;
create trigger pulse_create_profile_after_signup after insert on auth.users
for each row execute function pulse_private.handle_new_user();

-- Isolated public media buckets for Pulse testing.
insert into storage.buckets(id,name,public)
values ('reels','reels',true),('avatars','avatars',true)
on conflict(id) do update set public=excluded.public;

drop policy if exists "Pulse public read reels" on storage.objects;
create policy "Pulse public read reels" on storage.objects
for select to anon, authenticated using (bucket_id='reels');
drop policy if exists "Pulse users upload own reels" on storage.objects;
create policy "Pulse users upload own reels" on storage.objects
for insert to authenticated with check (bucket_id='reels' and (storage.foldername(name))[1]=(select auth.uid())::text);
drop policy if exists "Pulse users delete own reels" on storage.objects;
create policy "Pulse users delete own reels" on storage.objects
for delete to authenticated using (bucket_id='reels' and (storage.foldername(name))[1]=(select auth.uid())::text);
drop policy if exists "Pulse public read avatars" on storage.objects;
create policy "Pulse public read avatars" on storage.objects
for select to anon, authenticated using (bucket_id='avatars');
drop policy if exists "Pulse users upload own avatars" on storage.objects;
create policy "Pulse users upload own avatars" on storage.objects
for insert to authenticated with check (bucket_id='avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);
drop policy if exists "Pulse users update own avatars" on storage.objects;
create policy "Pulse users update own avatars" on storage.objects
for update to authenticated
using (bucket_id='avatars' and (storage.foldername(name))[1]=(select auth.uid())::text)
with check (bucket_id='avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);
