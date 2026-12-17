-- ============================================================================
-- The Rise — CV / Portfolio for applications (prepared 2026-12-18,
-- cache 20261218-cvfield1)
--
-- *** DO NOT AUTO-RUN. ***
-- MANUAL / ANTIGRAVITY ONLY: take a local JSON backup of the schema and key
-- tables FIRST (Supabase Free Plan has no built-in backup), then run this by
-- hand in the Supabase SQL Editor. Nothing in the website code runs this
-- file, and no agent should run it against the live project without the
-- site owner's explicit say-so.
--
-- What it does:
--   1. public.ambassador_applications gains cv_link / cv_name / cv_note
--      (Volunteer + Campus Ambassador CV / Portfolio: pasted link and/or
--      uploaded file name + honest upload note).
--   2. public.ad_inquiries gains attachments jsonb, so JOB applications
--      (CAREER: rows) can carry their uploaded photo + CV file references
--      the same way ambassador applications already do.
--   3. The private 'submission-files' bucket (created 20261205, images
--      only, 2 MB) is widened: per-file limit 5 MB and PDF / Word MIME
--      types added, so a CV file can be stored. The bucket stays PRIVATE;
--      files are served only through short-lived signed links from
--      POST /api/submission-files (Admin/Editor for applications).
--   4. Re-asserts the ambassador guard trigger so the new CV columns,
--      like every other applicant field, cannot be rewritten from the
--      dashboard (status only).
--
-- Deploy order: code may deploy before this runs. Until it runs:
--   * CV LINK + file name/note still reach the dashboard — /api/submit
--     retries without the cv_* columns and notes them at the top of the
--     experience text.
--   * A CV FILE that is a PDF/Word document or over 2 MB cannot enter the
--     bucket yet, so that submission honestly fails online saving and the
--     page offers the prepared Email/WhatsApp packet (attach the file
--     there) — never a fake success. An image CV up to 2 MB already
--     uploads through the existing photo pipeline.
--   * Job applications with an uploaded photo/CV file fail online saving
--     the same honest way (no attachments column yet) and fall back to
--     Email/WhatsApp; job applications with only a CV link save normally.
-- After it runs, all of the above save to the dashboard directly.
-- Idempotent: safe to re-run.
-- ============================================================================

begin;

-- 1. CV columns on ambassador / volunteer applications
alter table public.ambassador_applications
  add column if not exists cv_link text not null default ''
  check (char_length(cv_link) <= 1000);
alter table public.ambassador_applications
  add column if not exists cv_name text not null default ''
  check (char_length(cv_name) <= 250);
alter table public.ambassador_applications
  add column if not exists cv_note text not null default ''
  check (char_length(cv_note) <= 500);

-- 2. Attachments for job applications (ad_inquiries CAREER: rows)
alter table public.ad_inquiries
  add column if not exists attachments jsonb not null default '[]'::jsonb;

-- 3. Widen the private submission-files bucket for CV files (stays private)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'submission-files', 'submission-files', false, 5242880,
  array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 4. Guard: CV columns are applicant data — dashboard may change status only
--    (same definition as 20261217, plus cv_link / cv_name / cv_note).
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
     or new.cv_link is distinct from old.cv_link
     or new.cv_name is distinct from old.cv_name
     or new.cv_note is distinct from old.cv_note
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
--    where table_name = 'ambassador_applications'
--      and column_name in ('cv_link', 'cv_name', 'cv_note');
--   -- expect 3 rows.
--   select column_name from information_schema.columns
--    where table_name = 'ad_inquiries' and column_name = 'attachments';
--   -- expect 1 row.
--   select id, public, file_size_limit, allowed_mime_types
--     from storage.buckets where id = 'submission-files';
--   -- expect public = false, file_size_limit = 5242880, PDF/Word types listed.
--   Then submit a TEST volunteer application with a small PDF CV + a link,
--   and a TEST job application with a CV file; confirm the dashboard
--   Recruitment cards show the link, the file name and a working
--   "View uploaded photo / CV" button; delete the test rows after.
