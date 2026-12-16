-- ============================================================================
-- The Rise — Ambassador/Volunteer occupation column (prepared 2026-12-17,
-- cache 20261217-ambvol1)
--
-- *** DO NOT AUTO-RUN. ***
-- MANUAL / ANTIGRAVITY ONLY: take a local JSON backup of the schema and key
-- tables FIRST (Supabase Free Plan has no built-in backup), then run this by
-- hand in the Supabase SQL Editor. Nothing in the website code runs this
-- file, and no agent should run it against the live project without the
-- site owner's explicit say-so.
--
-- What it does:
--   1. Adds public.ambassador_applications.occupation (Current Occupation /
--      Status: Student, Job holder, Freelancer, Graduate, ...). Volunteers
--      who are not students use this instead of study details; their
--      university/department/semester/cgpa are stored as 'N/A'.
--   2. Re-asserts the guard trigger so occupation, like every other
--      applicant field, cannot be rewritten from the dashboard (status only).
--
-- Deploy order: code may deploy before this runs. Until it runs,
-- POST /api/submit retries without the occupation column and notes the
-- occupation at the top of the experience text, so no application is lost.
-- Idempotent: safe to re-run.
-- ============================================================================

begin;

alter table public.ambassador_applications
  add column if not exists occupation text not null default ''
  check (char_length(occupation) <= 120);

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
     or new.occupation is distinct from old.occupation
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

commit;

-- Verification (manual, counts only — no personal rows in chat):
--   select column_name from information_schema.columns
--    where table_name = 'ambassador_applications' and column_name = 'occupation';
--   -- expect 1 row. Then submit a TEST volunteer application from the site
--   -- (occupation: Job holder, study fields blank) and confirm the dashboard
--   -- Recruitment card shows the occupation; delete the test row after.
