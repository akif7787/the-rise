-- ============================================================================
-- The Rise — dashboard sync fixes (prepared 2026-12-15)
--
-- *** DO NOT AUTO-RUN. ***
-- This file was prepared for MANUAL review and execution by the site owner
-- in the Supabase SQL Editor, after taking a database backup / confirming a
-- restore point. Nothing in the website code runs this file.
--
-- What it does (idempotent where possible, safe to re-run):
--   1. Creates public.site_content_version if missing. The public site
--      already polls this table (supabase-bridge.js contentVersion()) and
--      subscribes to its UPDATEs via Realtime, but neither
--      20261205_reliable_newsroom.sql nor 20261215_public_site_settings.sql
--      creates it. Without it, version polling errors and the client falls
--      back to backed-off full pulls.
--   2. Adds a revision-bump trigger on the public content tables so every
--      dashboard change increments site_content_version.revision and
--      visitors pick it up without a hard refresh.
--   3. Adds a partial unique index so at most ONE spotlight can be
--      is_featured at a time (skipped with a WARNING if duplicates already
--      exist — see step 3 below; it never deletes or un-features rows).
--   4. Re-asserts the complete public-read whitelist for site_settings
--      (same 15 keys as 20261215_public_site_settings.sql).
--
-- What it deliberately does NOT do:
--   * It does not recreate public.newsroom_apply_changes() to add an
--     expected-revision (optimistic concurrency) parameter. Changing that
--     function's signature risks breaking the deployed dashboard client
--     (PostgREST overload resolution / a live definition that may differ
--     from the copy in 20261205_reliable_newsroom.sql), and the client does
--     not send an expected revision yet. The revision trigger below is the
--     safe first half: once the client is updated to send the revision it
--     loaded, a follow-up migration can drop and recreate the RPC as
--     newsroom_apply_changes(operations jsonb, p_expected_revision bigint
--     default null), raise when p_expected_revision is not null and differs
--     from site_content_version.revision, and return the new revision.
--     Until then, two editors saving at the same moment is last-write-wins.
--   * It does not touch /api/submit. That endpoint lives in the deployment
--     (not in this repo/migrations); verify it manually — see the checklist
--     at the bottom of this file.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Content version table (single row, id = 1)
-- ----------------------------------------------------------------------------
create table if not exists public.site_content_version (
  id integer primary key check (id = 1),
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);

insert into public.site_content_version (id, revision)
values (1, 0)
on conflict (id) do nothing;

alter table public.site_content_version enable row level security;

-- Visitors only need to READ the revision. All writes happen through the
-- security-definer trigger function below; no client role may write.
drop policy if exists "Public can read content version" on public.site_content_version;
create policy "Public can read content version"
  on public.site_content_version
  for select
  to anon, authenticated
  using (true);

revoke insert, update, delete on public.site_content_version from anon, authenticated;
grant select on public.site_content_version to anon, authenticated;

-- Realtime: the client subscribes to UPDATEs on this table. Add it to the
-- Supabase realtime publication when that publication exists.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'site_content_version'
     ) then
    alter publication supabase_realtime add table public.site_content_version;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 2. Revision bump trigger on public content tables
--    Statement-level: one bump per statement, however many rows it touched.
--    Tables are checked for existence first so this file cannot fail on a
--    project where an optional table was never created.
-- ----------------------------------------------------------------------------
create or replace function public.bump_site_content_version() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.site_content_version (id, revision, updated_at)
  values (1, 1, now())
  on conflict (id) do update
    set revision = public.site_content_version.revision + 1,
        updated_at = now();
  return null;
end $$;

revoke all on function public.bump_site_content_version() from public, anon, authenticated;

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'news_articles',
    'spotlights',
    'authors',
    'ad_campaigns',
    'site_settings',
    'newsroom_settings'
  ] loop
    if to_regclass('public.' || tbl) is not null then
      execute format('drop trigger if exists bump_content_version on public.%I', tbl);
      execute format(
        'create trigger bump_content_version '
        'after insert or update or delete on public.%I '
        'for each statement execute function public.bump_site_content_version()',
        tbl
      );
    else
      raise notice 'Skipping revision trigger: table public.% does not exist.', tbl;
    end if;
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 3. At most one featured spotlight
--    newsroom_apply_changes() already un-features the previous spotlight
--    before featuring a new one, so this index should never block the
--    dashboard. If duplicates already exist, index creation would fail and
--    abort the whole migration, so they are detected first: the index is
--    SKIPPED with a warning and no rows are changed automatically.
--    To find duplicates manually before/after running this file:
--      select id, name from public.spotlights where is_featured;
--    Un-feature all but one in the dashboard (or by SQL), then re-run
--    this file to create the index.
-- ----------------------------------------------------------------------------
do $$
declare
  featured_count bigint;
begin
  if to_regclass('public.spotlights') is null then
    raise notice 'Skipping featured-spotlight index: public.spotlights does not exist.';
    return;
  end if;

  select count(*) into featured_count
  from public.spotlights
  where is_featured;

  if featured_count > 1 then
    raise warning
      'Skipping spotlights_one_featured_idx: % spotlights are is_featured. '
      'Un-feature all but one, then re-run this migration.',
      featured_count;
  else
    create unique index if not exists spotlights_one_featured_idx
      on public.spotlights ((true))
      where is_featured;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 4. Public-read whitelist for site_settings (complete list, re-asserted)
--    Every key the public website consumes must be here, or anonymous
--    visitors silently never receive that setting (the hideAdPlacements /
--    maintenanceMode bug). Private keys such as recycleBin must NEVER be
--    added to this list.
-- ----------------------------------------------------------------------------
drop policy if exists "Public can read site settings" on public.site_settings;

create policy "Public can read site settings"
  on public.site_settings
  for select
  to anon, authenticated
  using (
    key in (
      'socialLinks',
      'popup',
      'tickerItems',
      'customSections',
      'riseSelectIds',
      'partnershipConfig',
      'hideAdPlacements',
      'aboutLeadershipConfig',
      'articleCategories',
      'maintenanceMode',
      'jobCirculars',
      'ambassadorCirculars',
      'deletedArticleIds',
      'deletedStoryIds',
      'deletedAuthorIds'
    )
  );

commit;

-- ============================================================================
-- MANUAL VERIFICATION CHECKLIST (after running the above by hand)
--
-- A. Version / polling
--    1. select * from public.site_content_version;  -- exactly one row, id=1
--    2. Save any dashboard change, then re-run the select: revision must
--       have increased. Open the public site in a private window, make
--       another dashboard change, and confirm the open page updates within
--       a few seconds without a manual refresh.
--    3. Browser console on the public site must show no repeated
--       site_content_version 404/PGRST errors.
--
-- B. Featured spotlight
--    1. select id, name from public.spotlights where is_featured;
--       -- at most one row; if the WARNING above fired, fix and re-run.
--    2. Feature a different spotlight in the dashboard and confirm the
--       save succeeds and only the new one is featured.
--
-- C. Live RLS (test as anonymous, e.g. private window / anon key)
--    1. Anon can SELECT the 15 whitelisted site_settings keys above.
--    2. Anon CANNOT select site_settings where key = 'recycleBin', cannot
--       read public.newsroom_settings, team_roles, or submission queues.
--    3. Anon can SELECT public.site_content_version but cannot INSERT,
--       UPDATE or DELETE it.
--    4. Hide ads + maintenance mode toggles in the dashboard are visible
--       to a private-window visitor (and turning them off removes them).
--
-- D. /api/submit (deployment endpoint — NOT covered by this migration)
--    1. Confirm the deployed site actually serves POST /api/submit (not a
--       404 HTML page): submit a test article/nomination/enquiry/newsletter
--       signup and confirm a row appears in article_submissions /
--       nomination_submissions / ad_inquiries / newsletter_subscribers.
--    2. Confirm it returns JSON { "ok": true } only after the row is
--       saved, and a JSON error with a non-200 status on invalid input —
--       the client now treats anything else as "not saved".
--    3. Confirm the same submission id sent twice does not create two rows
--       (client retries reuse the id after a failure), and that rate
--       limiting (public.consume_public_request from
--       20261205_reliable_newsroom.sql) is enforced server-side.
--    4. Delete the test rows afterwards.
--
-- Rollback notes: dropping the bump_content_version triggers and
-- spotlights_one_featured_idx returns behaviour to before this file; the
-- site_content_version table can be left in place harmlessly (the client
-- already expects it).
-- ============================================================================
