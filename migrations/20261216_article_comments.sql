-- ============================================================================
-- The Rise — reader comments on articles & spotlights (prepared 2026-12-16)
--
-- *** DO NOT AUTO-RUN. ***
-- MANUAL / ANTIGRAVITY ONLY: review this file, take a database backup (or
-- confirm a restore point) FIRST, then run it by hand in the Supabase SQL
-- Editor. Nothing in the website code runs this file, and no agent should
-- run it against the live project without the site owner's explicit say-so.
--
-- Prerequisite: public.team_roles and public.newsroom_role() from
-- supabase-schema.sql + migrations/20261205_reliable_newsroom.sql (the role
-- helper is re-asserted below with the identical definition, so this file
-- also works if only team_roles exists).
--
-- What it creates:
--   1. public.article_comments — one row per reader comment. The email
--      column is PRIVATE (moderation only) and must never be published.
--   2. public.article_comments_public — the ONLY public read path: a view
--      over visible comments WITHOUT email / status / target_title.
--   3. RLS policies + a guard trigger implementing the dashboard roles:
--        Admin / Editor : select, hide/show, edit text, delete
--        Moderator      : select, hide/show only (cannot edit text/delete)
--        anon           : insert a visible comment; NO select on the table
--   4. updated_at maintenance, and (only if the earlier dashboard-sync
--      migration is present) a site_content_version bump so open public
--      pages refresh when comments change.
--
-- How comments get in (two supported paths, pick one in the public UI):
--   A. POST /api/submit { kind: "comment", id: <uuid v4>, payload: {...} }
--      — server-side validation + rate limit (10/hour/IP), service-role
--      insert. PREFERRED: it is the only rate-limited path.
--   B. Direct anon INSERT into article_comments (policy below). Works, but
--      has no rate limit beyond the column checks — spam is then only
--      stopped by hiding/deleting in the dashboard. Do not expose path B
--      in the public UI if path A is available.
-- Public reads must use article_comments_public, never the base table.
--
-- Idempotent where possible: safe to re-run. It never deletes comment rows.
-- ============================================================================

begin;

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 0. Role helper (identical to 20261205_reliable_newsroom.sql; re-asserted
--    so the policies below always have it). Reads the caller's team role
--    from their JWT email. SECURITY DEFINER so it can read team_roles
--    regardless of that table's own RLS.
-- ----------------------------------------------------------------------------
create or replace function public.newsroom_role() returns text
language sql stable security definer set search_path = public
as $$ select role from public.team_roles where lower(email) = lower(coalesce(auth.jwt()->>'email','')) limit 1 $$;
revoke all on function public.newsroom_role() from public;
grant execute on function public.newsroom_role() to authenticated;

-- ----------------------------------------------------------------------------
-- 1. Table
-- ----------------------------------------------------------------------------
create table if not exists public.article_comments (
  id uuid primary key default gen_random_uuid(),
  target_type text not null check (target_type in ('article', 'spotlight')),
  target_id text not null check (char_length(btrim(target_id)) between 1 and 200),
  target_title text check (target_title is null or char_length(target_title) <= 500),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  email text not null check (
    char_length(email) <= 254
    and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  ),
  comment text not null check (char_length(btrim(comment)) between 2 and 2000),
  status text not null default 'visible' check (status in ('visible', 'hidden')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Public list per article/spotlight, newest first; moderation queue by status.
create index if not exists article_comments_target_idx
  on public.article_comments (target_type, target_id, created_at desc);
create index if not exists article_comments_status_idx
  on public.article_comments (status, created_at desc);

alter table public.article_comments enable row level security;

-- ----------------------------------------------------------------------------
-- 2. Grants + RLS policies
--    Table privileges are the outer gate, RLS the inner one: both must pass.
--    anon gets INSERT only — no SELECT, so commenter emails (and hidden
--    comments) cannot be read with the publishable key, even by guessing ids.
-- ----------------------------------------------------------------------------
revoke all on public.article_comments from public, anon, authenticated;
grant insert on public.article_comments to anon, authenticated;
grant select, update, delete on public.article_comments to authenticated;
grant all on public.article_comments to service_role;

-- Public submission: anyone may add a comment, but only a VISIBLE one that
-- satisfies the same length/format rules as the column checks (stated again
-- here so the policy is readable on its own). Nobody can insert a pre-hidden
-- comment, backdate it, or set updated_at to something else meaningful —
-- created_at/updated_at are still client-suppliable columns, so treat the
-- displayed date as approximate for path-B (direct anon) inserts; the
-- /api/submit path does not forward client timestamps.
drop policy if exists "Anyone can submit a comment" on public.article_comments;
create policy "Anyone can submit a comment"
  on public.article_comments
  for insert
  to anon, authenticated
  with check (
    status = 'visible'
    and target_type in ('article', 'spotlight')
    and char_length(btrim(target_id)) between 1 and 200
    and (target_title is null or char_length(target_title) <= 500)
    and char_length(btrim(name)) between 2 and 80
    and char_length(email) <= 254
    and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    and char_length(btrim(comment)) between 2 and 2000
  );

-- Moderation read: any signed-in team member sees all comments, including
-- hidden ones and emails. A signed-in NON-team account gets nothing.
drop policy if exists "Newsroom can read comments" on public.article_comments;
create policy "Newsroom can read comments"
  on public.article_comments
  for select
  to authenticated
  using (public.newsroom_role() in ('Admin', 'Editor', 'Moderator'));

-- Moderation update: all team roles may UPDATE, but the guard trigger in
-- section 4 restricts WHAT each role may change (Moderator: status only;
-- nobody on the team may rewrite name/email/target). RLS alone cannot
-- restrict columns, which is why the trigger exists.
drop policy if exists "Newsroom can moderate comments" on public.article_comments;
create policy "Newsroom can moderate comments"
  on public.article_comments
  for update
  to authenticated
  using (public.newsroom_role() in ('Admin', 'Editor', 'Moderator'))
  with check (public.newsroom_role() in ('Admin', 'Editor', 'Moderator'));

-- Delete is permanent (comments have no Recycle Bin): Admin/Editor only,
-- matching who may delete published articles in the dashboard.
drop policy if exists "Editors can delete comments" on public.article_comments;
create policy "Editors can delete comments"
  on public.article_comments
  for delete
  to authenticated
  using (public.newsroom_role() in ('Admin', 'Editor'));

-- ----------------------------------------------------------------------------
-- 3. Public view — the only anonymous read path.
--    security_invoker = false (the default) means the view runs with its
--    OWNER's rights and therefore bypasses RLS on the base table. That is
--    intentional and safe ONLY because the WHERE clause pins status =
--    'visible' and the column list omits email/status/target_title.
--    *** Never add email (or any private column) to this view, and never
--    drop the status filter. *** security_barrier stops user-supplied
--    functions in a query from being evaluated before the filter.
-- ----------------------------------------------------------------------------
create or replace view public.article_comments_public
  with (security_invoker = false, security_barrier = true) as
  select id, target_type, target_id, name, comment, created_at
  from public.article_comments
  where status = 'visible';

revoke all on public.article_comments_public from public;
grant select on public.article_comments_public to anon, authenticated;
grant all on public.article_comments_public to service_role;

-- ----------------------------------------------------------------------------
-- 4. Guard + updated_at trigger (BEFORE UPDATE, per row)
--    * updated_at is always refreshed server-side.
--    * Team members may change only status and comment text; id, target,
--      name, email and created_at are immutable through the dashboard.
--    * Moderators may change status only — editing the words of a reader's
--      comment is an Admin/Editor action.
--    * service_role / direct SQL (postgres) bypass the column guard so
--      server code and manual fixes still work; they still get updated_at.
-- ----------------------------------------------------------------------------
create or replace function public.article_comments_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  caller_role text;
begin
  new.updated_at := now();

  -- NOTE: session_user, not current_user — inside a SECURITY DEFINER
  -- function current_user is the function owner (postgres) for EVERY
  -- caller, which would silently disable this guard. session_user stays
  -- 'authenticator' for PostgREST requests and 'postgres' in SQL Editor.
  if coalesce(auth.jwt()->>'role', '') = 'service_role'
     or session_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;

  caller_role := public.newsroom_role();
  if caller_role is null or caller_role not in ('Admin', 'Editor', 'Moderator') then
    raise exception 'Newsroom membership required to moderate comments.';
  end if;

  if new.id is distinct from old.id
     or new.target_type is distinct from old.target_type
     or new.target_id is distinct from old.target_id
     or new.target_title is distinct from old.target_title
     or new.name is distinct from old.name
     or new.email is distinct from old.email
     or new.created_at is distinct from old.created_at then
    raise exception 'Only a comment''s status and text can be changed.';
  end if;

  if caller_role = 'Moderator' and new.comment is distinct from old.comment then
    raise exception 'Moderators can hide or show comments, but cannot edit comment text.';
  end if;

  return new;
end $$;

revoke all on function public.article_comments_guard() from public, anon, authenticated;

drop trigger if exists article_comments_guard on public.article_comments;
create trigger article_comments_guard
  before update on public.article_comments
  for each row execute function public.article_comments_guard();

-- ----------------------------------------------------------------------------
-- 5. Live-refresh bump (only when the dashboard-sync migration is present).
--    Reuses public.bump_site_content_version() from
--    20261215_dashboard_sync_fixes.sql — note the trigger NAME there is
--    bump_content_version but the FUNCTION is bump_site_content_version.
--    Guarded on BOTH the function and its table existing, so this file
--    still succeeds on a project where that migration was never run.
--    Trade-off: every new/hidden/edited comment bumps the content
--    revision, so open public pages refresh — that is what makes comments
--    appear live, but it is also why the rate-limited /api/submit path is
--    preferred over direct anon inserts (spam would churn every visitor).
-- ----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.site_content_version') is not null
     and exists (
       select 1 from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'bump_site_content_version'
     ) then
    drop trigger if exists bump_content_version on public.article_comments;
    create trigger bump_content_version
      after insert or update or delete on public.article_comments
      for each statement execute function public.bump_site_content_version();
  else
    raise notice 'Skipping comment revision bump: site_content_version / bump_site_content_version() not present (run 20261215_dashboard_sync_fixes.sql first for live comment refresh).';
  end if;
end $$;

commit;

-- ============================================================================
-- MANUAL VERIFICATION CHECKLIST (after running the above by hand)
--
-- A. Structure
--    1. select column_name from information_schema.columns
--       where table_schema = 'public' and table_name = 'article_comments_public';
--       -- exactly: id, target_type, target_id, name, comment, created_at
--       -- (NO email, NO status, NO target_title, NO updated_at)
--    2. select relrowsecurity from pg_class where relname = 'article_comments';
--       -- true
--
-- B. Anonymous access (private window / publishable key, no sign-in)
--    1. CAN select from article_comments_public and sees only visible rows.
--    2. CANNOT select from article_comments at all (permission denied /
--       empty), including by id, and cannot see a hidden comment anywhere.
--    3. CAN insert one visible comment (path B) but CANNOT insert with
--       status = 'hidden', a 1-character or 2001-character comment, or a
--       malformed email.
--    4. CANNOT update or delete any comment.
--
-- C. Dashboard moderation (newsroom-secret.html -> Comments tab)
--    1. Admin/Editor: list loads with name, email, target title, date,
--       status; Hide removes it from the public page, Show restores it;
--       Edit saves new text; Delete asks first and is permanent.
--    2. Moderator: list loads, Hide/Show works, Edit/Delete buttons absent;
--       a direct REST PATCH of the comment text as Moderator is rejected
--       by the guard trigger, and DELETE affects 0 rows.
--    3. Search and the Visible/Hidden filter narrow the list; Refresh
--       reloads it. Before this migration is run, the tab shows the
--       "not set up yet" message and the rest of the dashboard still works.
--
-- D. Submission path
--    1. POST /api/submit kind=comment with a fresh uuid v4 returns
--       { ok: true } and the row appears in the Comments tab; resending
--       the same id does not create a second row.
--    2. Invalid targetType, short/long comment, bad email -> JSON error,
--       no row. 11th comment within an hour from one IP -> 429.
--    3. Delete the test comments afterwards.
--
-- Rollback: drop view public.article_comments_public;
--           drop table public.article_comments;  -- destroys all comments
--           drop function public.article_comments_guard();
--           (newsroom_role() is shared with the rest of the dashboard —
--           do NOT drop it.)
-- ============================================================================
