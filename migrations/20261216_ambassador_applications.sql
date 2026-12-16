-- ============================================================================
-- The Rise — Campus Ambassador / Volunteer applications (prepared 2026-12-16,
-- cache 20261216-ambassador2)
--
-- *** DO NOT AUTO-RUN. ***
-- MANUAL / ANTIGRAVITY ONLY: review this file, take a local JSON backup of
-- the schema and key tables FIRST (Supabase Free Plan has no built-in
-- backup), then run it by hand in the Supabase SQL Editor. Nothing in the
-- website code runs this file, and no agent should run it against the live
-- project without the site owner's explicit say-so.
--
-- What it creates:
--   1. public.ambassador_applications — one row per Campus Ambassador /
--      Volunteer application, including Department / Subject, semester,
--      CGPA, location, club experience and the photo filename/note.
--      Status flow managed in the dashboard:
--        new -> shortlisted -> interview -> selected / rejected
--   2. RLS privacy: Admin and Editor may read / update status / delete.
--      Moderator gets NOTHING (these rows are personal data). anon gets
--      NOTHING on the table — applications enter only through the
--      rate-limited, service-role POST /api/submit { kind: "ambassador" }.
--   3. Legacy move: older "AMBASSADOR:..." rows in public.ad_inquiries are
--      copied into the new table (status new/contacted/active mapped to
--      new/interview/selected) and then deleted from ad_inquiries, so
--      Moderators can no longer reach them through that table either.
--      Rows whose id is not a UUID or whose message is not valid JSON are
--      left untouched in ad_inquiries for manual review.
--
-- Prerequisite: public.team_roles and public.newsroom_role() from
-- supabase-schema.sql + migrations/20261205_reliable_newsroom.sql (the role
-- helper is re-asserted below with the identical definition, so this file
-- also works if only team_roles exists).
--
-- Deploy order: the website code (cache 20261216-ambassador2) may be
-- deployed before or after this migration. Before it runs, the public form
-- honestly reports that online saving did not work and offers the prepared
-- Email/WhatsApp packet; the dashboard shows older applications and a
-- "not set up yet" note. After it runs, submissions save to the dashboard.
--
-- Idempotent where possible: safe to re-run. Re-running never deletes
-- ambassador_applications rows; the legacy move only touches ad_inquiries
-- rows that are not already in the new table.
-- ============================================================================

begin;

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 0. Role helper (identical to 20261205_reliable_newsroom.sql; re-asserted
--    so the policies below always have it).
-- ----------------------------------------------------------------------------
create or replace function public.newsroom_role() returns text
language sql stable security definer set search_path = public
as $$ select role from public.team_roles where lower(email) = lower(coalesce(auth.jwt()->>'email','')) limit 1 $$;
revoke all on function public.newsroom_role() from public;
grant execute on function public.newsroom_role() to authenticated;

-- ----------------------------------------------------------------------------
-- 1. Table
-- ----------------------------------------------------------------------------
create table if not exists public.ambassador_applications (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  email text not null check (
    char_length(email) <= 254
    and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  ),
  phone text not null default '' check (char_length(phone) <= 50),
  city text not null default '' check (char_length(city) <= 100),
  track text not null default '' check (char_length(track) <= 120),
  track_type text not null default 'ambassador'
    check (track_type in ('ambassador', 'volunteer', 'both')),
  university text not null default '' check (char_length(university) <= 300),
  department text not null default '' check (char_length(department) <= 200),
  semester text not null default '' check (char_length(semester) <= 100),
  cgpa text not null default '' check (char_length(cgpa) <= 50),
  location text not null default '' check (char_length(location) <= 200),
  experience text not null default '' check (char_length(experience) <= 5000),
  social_link text not null default '' check (char_length(social_link) <= 500),
  why_join text not null default '' check (char_length(why_join) <= 10000),
  photo_name text not null default '' check (char_length(photo_name) <= 250),
  photo_note text not null default '' check (char_length(photo_note) <= 500),
  attachments jsonb not null default '[]'::jsonb,
  status text not null default 'new'
    check (status in ('new', 'shortlisted', 'interview', 'rejected', 'selected')),
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- If an earlier draft created the table without a column, add it now.
alter table public.ambassador_applications add column if not exists phone text not null default '';
alter table public.ambassador_applications add column if not exists city text not null default '';
alter table public.ambassador_applications add column if not exists track text not null default '';
alter table public.ambassador_applications add column if not exists track_type text not null default 'ambassador';
alter table public.ambassador_applications add column if not exists university text not null default '';
alter table public.ambassador_applications add column if not exists department text not null default '';
alter table public.ambassador_applications add column if not exists semester text not null default '';
alter table public.ambassador_applications add column if not exists cgpa text not null default '';
alter table public.ambassador_applications add column if not exists location text not null default '';
alter table public.ambassador_applications add column if not exists experience text not null default '';
alter table public.ambassador_applications add column if not exists social_link text not null default '';
alter table public.ambassador_applications add column if not exists why_join text not null default '';
alter table public.ambassador_applications add column if not exists photo_name text not null default '';
alter table public.ambassador_applications add column if not exists photo_note text not null default '';
alter table public.ambassador_applications add column if not exists attachments jsonb not null default '[]'::jsonb;
alter table public.ambassador_applications add column if not exists status text not null default 'new';
alter table public.ambassador_applications add column if not exists submitted_at timestamptz not null default now();
alter table public.ambassador_applications add column if not exists updated_at timestamptz not null default now();

create index if not exists ambassador_applications_status_idx
  on public.ambassador_applications (status, submitted_at desc);
create index if not exists ambassador_applications_submitted_idx
  on public.ambassador_applications (submitted_at desc);

alter table public.ambassador_applications enable row level security;

-- updated_at maintenance
create or replace function public.touch_ambassador_application() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  return new;
end $$;
drop trigger if exists touch_ambassador_application on public.ambassador_applications;
create trigger touch_ambassador_application
  before update on public.ambassador_applications
  for each row execute function public.touch_ambassador_application();

-- ----------------------------------------------------------------------------
-- 2. Grants + RLS policies (Admin/Editor only; Moderator and anon: nothing)
--    Table privileges are the outer gate, RLS the inner one: both must pass.
--    No INSERT grant for authenticated/anon: applications enter only via
--    the service-role /api/submit path (rate limit + validation).
-- ----------------------------------------------------------------------------
revoke all on public.ambassador_applications from public, anon, authenticated;
grant select, update, delete on public.ambassador_applications to authenticated;
grant all on public.ambassador_applications to service_role;

drop policy if exists "Admin Editor can read ambassador applications" on public.ambassador_applications;
create policy "Admin Editor can read ambassador applications"
  on public.ambassador_applications
  for select
  to authenticated
  using (public.newsroom_role() in ('Admin', 'Editor'));

drop policy if exists "Admin Editor can update ambassador applications" on public.ambassador_applications;
create policy "Admin Editor can update ambassador applications"
  on public.ambassador_applications
  for update
  to authenticated
  using (public.newsroom_role() in ('Admin', 'Editor'))
  with check (public.newsroom_role() in ('Admin', 'Editor'));

drop policy if exists "Admin Editor can delete ambassador applications" on public.ambassador_applications;
create policy "Admin Editor can delete ambassador applications"
  on public.ambassador_applications
  for delete
  to authenticated
  using (public.newsroom_role() in ('Admin', 'Editor'));

-- Guard: even Admin/Editor may only change status (and nothing else) via
-- the dashboard, so an application record cannot be quietly rewritten.
-- Service role / manual SQL bypass the guard (session_user check, same
-- pattern as the comments guard).
create or replace function public.ambassador_applications_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.jwt()->>'role', '') = 'service_role'
     or session_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;
  if public.newsroom_role() not in ('Admin', 'Editor') then
    raise exception 'Only Admins and Editors can manage ambassador applications';
  end if;
  if new.id is distinct from old.id
     or new.name is distinct from old.name
     or new.email is distinct from old.email
     or new.phone is distinct from old.phone
     or new.city is distinct from old.city
     or new.track is distinct from old.track
     or new.track_type is distinct from old.track_type
     or new.university is distinct from old.university
     or new.department is distinct from old.department
     or new.semester is distinct from old.semester
     or new.cgpa is distinct from old.cgpa
     or new.location is distinct from old.location
     or new.experience is distinct from old.experience
     or new.social_link is distinct from old.social_link
     or new.why_join is distinct from old.why_join
     or new.photo_name is distinct from old.photo_name
     or new.photo_note is distinct from old.photo_note
     or new.attachments is distinct from old.attachments
     or new.submitted_at is distinct from old.submitted_at then
    raise exception 'Only the application status can be changed from the dashboard';
  end if;
  return new;
end $$;
drop trigger if exists ambassador_applications_guard on public.ambassador_applications;
create trigger ambassador_applications_guard
  before update on public.ambassador_applications
  for each row execute function public.ambassador_applications_guard();

-- ----------------------------------------------------------------------------
-- 3. Legacy move: AMBASSADOR:% rows from ad_inquiries into the private
--    table, then delete the copied rows from ad_inquiries. Guarded so the
--    file still runs if ad_inquiries does not exist. Only rows with a UUID
--    id and valid JSON message are moved; anything else stays for review.
-- ----------------------------------------------------------------------------
do $$
declare
  moved integer := 0;
begin
  if to_regclass('public.ad_inquiries') is null then
    raise notice 'Skipping legacy move: public.ad_inquiries does not exist.';
    return;
  end if;

  with legacy as (
    select
      a.id::text as id_text,
      a.name,
      a.slot,
      a.status,
      a.submitted_at,
      case when a.message ~ '^\s*\{' then a.message::jsonb else null end as msg
    from public.ad_inquiries a
    where a.slot like 'AMBASSADOR:%'
      and a.id::text ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  ),
  inserted as (
    insert into public.ambassador_applications (
      id, name, email, phone, city, track, track_type, university,
      department, semester, cgpa, location, experience, social_link,
      why_join, photo_name, photo_note, status, submitted_at
    )
    select
      l.id_text::uuid,
      left(coalesce(nullif(btrim(l.name), ''), 'Applicant'), 200),
      case
        when coalesce(l.msg->>'Email Address', '') ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
          then lower(l.msg->>'Email Address')
        else 'unknown+' || left(l.id_text, 8) || '@example.invalid'
      end,
      left(coalesce(l.msg->>'WhatsApp Number', ''), 50),
      left(coalesce(l.msg->>'City / District', l.msg->>'City / Country', ''), 100),
      left(coalesce(nullif(l.msg->>'Program Track', ''),
                    regexp_replace(l.slot, '^AMBASSADOR:', '')), 120),
      case
        when coalesce(l.msg->>'Program Track', l.slot) ~* 'both' then 'both'
        when coalesce(l.msg->>'Program Track', l.slot) ~* 'volunteer' then 'volunteer'
        else 'ambassador'
      end,
      left(coalesce(l.msg->>'University / College / Workplace', ''), 300),
      left(coalesce(l.msg->>'Department / Subject', ''), 200),
      left(coalesce(l.msg->>'Current Semester / Year', ''), 100),
      left(coalesce(l.msg->>'CGPA', ''), 50),
      left(coalesce(l.msg->>'Current Location', ''), 200),
      left(coalesce(l.msg->>'Club / Campus Ambassador Experience', ''), 5000),
      left(coalesce(l.msg->>'LinkedIn / Facebook Profile', ''), 500),
      left(coalesce(l.msg->>'Motivation & Impact Plan', ''), 10000),
      left(coalesce(l.msg->>'Photo', ''), 250),
      'Moved from older applications (ad_inquiries).',
      case l.status
        when 'active' then 'selected'
        when 'contacted' then 'interview'
        else 'new'
      end,
      coalesce(l.submitted_at, now())
    from legacy l
    where l.msg is not null
    on conflict (id) do nothing
    returning id
  )
  delete from public.ad_inquiries a
  using inserted i
  where a.id::text = i.id::text;

  get diagnostics moved = row_count;
  raise notice 'Legacy ambassador applications moved and removed from ad_inquiries: %', moved;
end $$;

commit;

-- ============================================================================
-- Verification queries (run manually after the migration; do not paste
-- personal rows into chat):
--   select status, count(*) from public.ambassador_applications group by status;
--   select count(*) from public.ad_inquiries where slot like 'AMBASSADOR:%';
--     -- expect 0 movable rows left (non-UUID / non-JSON rows may remain)
--   -- As anon (publishable key, no login): select on
--   -- ambassador_applications must return an error / zero rows.
--   -- As a Moderator login: select must return zero rows.
--   -- As Admin/Editor: rows visible; status update works; editing any
--   -- other column is rejected by the guard trigger.
-- ============================================================================
