-- ============================================================================
-- The Rise — dashboard/website sync fixes (prepared 2026-12-16)
-- Fixes the HIGH findings of the 2026-12-16 dashboard<->website sync audit
-- that live in the database: slug persistence, author-email exposure,
-- recycle-bin/campaign privilege escalation, optimistic-concurrency RPC,
-- and the comment spam bypass.
--
-- *** DO NOT AUTO-RUN. ***
-- MANUAL / ANTIGRAVITY ONLY: review this file, take a database backup (or
-- confirm a restore point) FIRST, then run it by hand in the Supabase SQL
-- Editor. Nothing in the website code runs this file, and no agent should
-- run it against the live project without the site owner's explicit say-so.
-- Run it in a quiet moment: it is one transaction and its DDL briefly
-- locks the content tables, so dashboard saves/comments pause until it
-- commits (seconds on this dataset).
--
-- RUN ORDER (exact):
--   1. Deploy the website code first and verify it live:
--        - public bridge selects authors with EXPLICIT columns (no email,
--          no select=*) — after step 3 below, anon select=* on authors
--          FAILS by design;
--        - POST /api/submit kind=comment works (target-exists check,
--          honeypot, rate limit) and the comment UI no longer falls back
--          to direct anon inserts — after step 3, direct inserts FAIL;
--        - dashboard still on newsroom_apply_changes (v1) for now.
--   2. Run, in order, any of these not yet run:
--        migrations/20261205_reliable_newsroom.sql
--        migrations/20261215_public_site_settings.sql
--        migrations/20261215_dashboard_sync_fixes.sql
--        migrations/20261216_article_comments.sql
--        migrations/20261216_site_visits.sql
--        migrations/20261216_site_visits_v2.sql
--      (This file re-asserts the pieces it depends on, so a missing
--      dashboard-sync/comments file degrades gracefully, but 20261205's
--      tables/policies are assumed.)
--   3. Run THIS file (one transaction; safe to re-run).
--   4. Deploy the dashboard build that (a) writes slug on article/spotlight
--      upserts and (b) calls newsroom_apply_changes_v2(operations,
--      expected_revision). Before this file, (a) fails with
--      "Unknown field: slug" and (b) fails because v2 does not exist.
--      After this file, the OLD dashboard (v1, no slug) keeps working.
--   If an older migration is ever re-run, re-run this file afterwards:
--   20261205 would restore the unguarded v1 RPC and the all-member
--   newsroom_settings policy.
--
-- What it does:
--   1. news_articles.slug + spotlights.slug (text), backfilled from
--      headline / name with the same slugify rule as the client, duplicate
--      bases suffixed with -<first 6 alnum of id> (then -2, -3, ...),
--      unique partial indexes. sources jsonb ensured on both tables.
--   2. Public-read policies for news_articles/spotlights/authors (all rows
--      in these tables are published content; a missing spotlights policy
--      is the likely cause of zero /story/ URLs in the sitemap).
--   3. authors_public view (id,name,role,institution,photo_url,bio,links,
--      history — NO email) + column-level privileges: anon may SELECT
--      only those columns on authors (explicit-column bridge keeps
--      working, select=* fails); authenticated keeps full access for the
--      dashboard (which needs email); anon write access revoked.
--   4. newsroom_settings policies split (select/insert/update: members;
--      delete: Admin only) + a guard trigger: 'campaigns' is Admin-only,
--      and removing/altering recycleBin entries is Admin-only UNLESS the
--      removed entry's item has been restored to its home table/settings
--      (so Editor/Moderator restore keeps working, purge does not).
--   5. newsroom_apply_changes (v1) re-asserted with the same guards, and
--      newsroom_apply_changes_v2(operations jsonb, expected_revision
--      bigint): serialises on an advisory lock, raises REVISION_CONFLICT
--      when expected_revision is null or stale, otherwise applies via v1
--      and returns {"results": [...], "revision": <new revision>}.
--   6. article_comments: anon/authenticated INSERT revoked and the public
--      insert policy dropped (server service-role only); the public view
--      stays readable. Skipped with a NOTICE if comments not installed.
--   7. site_content_version + revision-bump triggers ensured (including
--      article_comments), and the revision bumped once so open pages and
--      the dashboard resync onto the new slugs/policies.
--
-- Idempotent where possible: safe to re-run. It never deletes content
-- rows. Backfill only fills/normalises slugs; an already-clean unique
-- slug is never rewritten.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 0. Role helpers (re-asserted; identical definitions to earlier files)
-- ----------------------------------------------------------------------------
create or replace function public.newsroom_role() returns text
language sql stable security definer set search_path = public
as $$ select role from public.team_roles where lower(email) = lower(coalesce(auth.jwt()->>'email','')) limit 1 $$;
revoke all on function public.newsroom_role() from public;
grant execute on function public.newsroom_role() to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'is_newsroom_member'
      and p.pronargs = 0
  ) then
    execute $fn$
      create function public.is_newsroom_member() returns boolean
      language sql stable security definer set search_path = public
      as $body$ select exists (
        select 1 from public.team_roles
        where lower(email) = lower(coalesce(auth.jwt()->>'email',''))
      ) $body$
    $fn$;
  end if;
end $$;
revoke all on function public.is_newsroom_member() from public;
grant execute on function public.is_newsroom_member() to authenticated;

-- Slugify matching the client (script.js RiseSlugify / lib/og-data.js):
-- lowercase, strip diacritics, drop apostrophes, non-alnum -> '-', trim
-- '-', cap at 80 chars on a word boundary, empty -> 'story'.
-- Diacritics use the unaccent extension when available (installed below
-- on a best-effort basis); without it, accented letters become '-'.
do $$
begin
  begin
    execute 'create extension if not exists unaccent';
  exception when others then
    raise notice 'unaccent extension unavailable (%); slug backfill will hyphenate accented letters.', sqlerrm;
  end;
end $$;

create or replace function public.rise_slugify(p_value text) returns text
language plpgsql stable set search_path = public as $$
declare
  s text := lower(coalesce(p_value, ''));
  unaccent_schema text;
begin
  -- unaccent may live in public or in Supabase's extensions schema.
  select n.nspname into unaccent_schema
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where p.proname = 'unaccent' and p.pronargs = 1
   limit 1;
  if unaccent_schema is not null then
    execute format('select %I.unaccent($1)', unaccent_schema) into s using s;
  end if;
  s := replace(replace(s, '''', ''), '’', '');
  s := regexp_replace(s, '[^a-z0-9]+', '-', 'g');
  s := regexp_replace(s, '^-+|-+$', '', 'g');
  if length(s) > 80 then
    s := regexp_replace(left(s, 80), '-[^-]*$', '');
  end if;
  if s = '' then
    s := 'story';
  end if;
  return s;
end $$;
revoke all on function public.rise_slugify(text) from public, anon, authenticated;
grant execute on function public.rise_slugify(text) to service_role;

-- ----------------------------------------------------------------------------
-- 1. Content version (ensured; same shape as 20261215_dashboard_sync_fixes)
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
drop policy if exists "Public can read content version" on public.site_content_version;
create policy "Public can read content version"
  on public.site_content_version
  for select
  to anon, authenticated
  using (true);
revoke insert, update, delete on public.site_content_version from anon, authenticated;
grant select on public.site_content_version to anon, authenticated;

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

-- The advisory lock serialises every revision bump with
-- newsroom_apply_changes_v2's check-then-apply (same lock key there), so
-- a concurrent v1/direct/comment write cannot slip between v2's revision
-- check and its writes. Re-entrant within one transaction.
create or replace function public.bump_site_content_version() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(871261206);
  insert into public.site_content_version (id, revision, updated_at)
  values (1, 1, now())
  on conflict (id) do update
    set revision = public.site_content_version.revision + 1,
        updated_at = now();
  return null;
end $$;
revoke all on function public.bump_site_content_version() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Slug columns + backfill + dedupe + unique partial indexes
--    Newest row keeps the plain slug (matches the sitemap's current
--    assignment order: created_at desc, id asc); older duplicates get
--    -<id6>. Already-clean slugs are left untouched, so re-runs and
--    dashboard-written slugs are stable.
-- ----------------------------------------------------------------------------
create or replace function public.rise_backfill_slugs(p_table text, p_title_expr text)
returns void
language plpgsql set search_path = public as $$
declare
  attempt integer;
  dup_count bigint;
  order_expr text;
begin
  execute format('alter table public.%I add column if not exists slug text', p_table);
  execute format(
    'alter table public.%I add column if not exists sources jsonb not null default ''[]''::jsonb',
    p_table);

  -- Normalise malformed existing slugs (uppercase/spaces/punctuation).
  -- Clean-format slugs are untouched even when longer than 80 chars
  -- (a dedupe suffix must survive re-runs).
  execute format($q$
    update public.%I
       set slug = public.rise_slugify(slug)
     where slug is not null
       and btrim(slug) <> ''
       and slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  $q$, p_table);

  -- Fill missing slugs from the title.
  execute format($q$
    update public.%I
       set slug = public.rise_slugify(%s)
     where slug is null or btrim(slug) = ''
  $q$, p_table, p_title_expr);

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = p_table
      and column_name = 'created_at'
  ) then
    order_expr := 'created_at desc nulls first, id asc';
  else
    order_expr := 'id asc';
  end if;

  for attempt in 1..10 loop
    execute format($q$
      select count(*) from (
        select slug from public.%I
         where slug is not null and slug <> ''
         group by slug having count(*) > 1
      ) d
    $q$, p_table) into dup_count;
    exit when dup_count = 0;

    execute format($q$
      update public.%I t
         set slug = t.slug || '-' || case
               when %s = 1 then coalesce(
                 nullif(left(regexp_replace(lower(t.id::text), '[^a-z0-9]', '', 'g'), 6), ''),
                 '2')
               else %s::text
             end
       where t.id in (
         select id from (
           select id,
                  row_number() over (partition by slug order by %s) as rn
             from public.%I
            where slug is not null and slug <> ''
         ) ranked
         where rn > 1
       )
    $q$, p_table, attempt, attempt, order_expr, p_table);
  end loop;

  execute format($q$
    select count(*) from (
      select slug from public.%I
       where slug is not null and slug <> ''
       group by slug having count(*) > 1
    ) d
  $q$, p_table) into dup_count;
  if dup_count > 0 then
    raise exception 'Could not dedupe slugs in public.% (% duplicate groups left); resolve manually and re-run.',
      p_table, dup_count;
  end if;

  execute format(
    'create unique index if not exists %I on public.%I (slug) where slug is not null and slug <> ''''',
    p_table || '_slug_key', p_table);
end $$;
revoke all on function public.rise_backfill_slugs(text, text) from public, anon, authenticated;

do $$
begin
  if to_regclass('public.news_articles') is not null then
    perform public.rise_backfill_slugs('news_articles', 'headline');
  else
    raise notice 'Skipping news_articles slug backfill: table does not exist.';
  end if;
  if to_regclass('public.spotlights') is not null then
    perform public.rise_backfill_slugs(
      'spotlights', 'coalesce(nullif(btrim(name), ''''), headline)');
  else
    raise notice 'Skipping spotlights slug backfill: table does not exist.';
  end if;
end $$;

drop function public.rise_backfill_slugs(text, text);

-- ----------------------------------------------------------------------------
-- 3. Public read for published-content tables + authors email protection
--    news_articles/spotlights/authors hold only published rows (deletion
--    removes the row), so anon SELECT using(true) is the intended policy.
--    Permissive policies OR together, so this also repairs a missing
--    spotlights policy (zero /story/ sitemap URLs) without weakening the
--    Admin/Editor write policies.
-- ----------------------------------------------------------------------------
do $$
declare
  tbl text;
begin
  foreach tbl in array array['news_articles', 'spotlights'] loop
    if to_regclass('public.' || tbl) is not null then
      execute format('alter table public.%I enable row level security', tbl);
      execute format('drop policy if exists "Public can read %s" on public.%I', tbl, tbl);
      execute format(
        'create policy "Public can read %s" on public.%I for select to anon, authenticated using (true)',
        tbl, tbl);
      execute format('grant select on public.%I to anon, authenticated', tbl);
      execute format('grant all on public.%I to service_role', tbl);
    else
      raise notice 'Skipping public-read policy: public.% does not exist.', tbl;
    end if;
  end loop;
end $$;

-- Authors: public view without email + column-level anon privileges.
-- Guarded on which of the contract columns actually exist, so a project
-- missing e.g. history still gets a working view/grant for the rest.
do $$
declare
  cols text;
begin
  if to_regclass('public.authors') is null then
    raise notice 'Skipping authors protection: public.authors does not exist.';
    cols := null;
  else
    select string_agg(format('%I', d.c), ', ' order by d.ord) into cols
      from unnest(array['id','name','role','institution','photo_url','bio','links','history'])
           with ordinality as d(c, ord)
     where exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'authors'
         and column_name = d.c
     );
    if cols is null
       or not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'authors'
                        and column_name = 'id')
       or not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'authors'
                        and column_name = 'name') then
      raise notice 'Skipping authors protection: authors.id/name not found.';
      cols := null;
    end if;
  end if;

  if cols is not null then
  execute 'alter table public.authors enable row level security';
  execute 'drop policy if exists "Public can read authors" on public.authors';
  execute 'create policy "Public can read authors" '
          'on public.authors for select to anon, authenticated using (true)';

  -- security_invoker=false: the view reads as its owner, so anon can use
  -- it without base-table access; safe only because the column list has
  -- no email (or any other private column). Never add email here.
  execute 'drop view if exists public.authors_public';
  execute format(
    'create view public.authors_public '
    'with (security_invoker = false, security_barrier = true) as '
    'select %s from public.authors', cols);
  execute 'revoke all on public.authors_public from public';
  execute 'grant select on public.authors_public to anon, authenticated';
  execute 'grant all on public.authors_public to service_role';

  -- Column-level gate on the base table: anon loses table-wide SELECT
  -- (so select=* and select=email fail) and gains SELECT on exactly the
  -- public columns (so the bridge's explicit-column pull keeps working).
  -- PUBLIC must be revoked too, or anon would inherit through it.
  -- Authenticated (dashboard) keeps full access including email; RLS
  -- still restricts writes to Admin/Editor.
  execute 'revoke select, insert, update, delete, truncate, references, trigger '
          'on public.authors from public, anon';
  execute format('grant select (%s) on public.authors to anon', cols);
  execute 'grant select, insert, update, delete on public.authors to authenticated';
  execute 'grant all on public.authors to service_role';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 4. newsroom_settings: split policies + Admin-only purge/campaigns guard
--    Policies alone cannot express "members may add to the Recycle Bin and
--    restore from it, but only Admins may purge it", because add/restore/
--    purge are all whole-array UPDATEs of one row. The trigger compares
--    old vs new arrays: entries may be added freely; an entry may be
--    removed by a non-Admin only when its item is back in its home
--    table/settings (a restore — the dashboard upserts the item first,
--    in the same RPC transaction); altering a retained entry, removing
--    an unrestored entry, touching 'campaigns', or deleting a settings
--    row all require Admin. This closes both the RPC path and direct
--    REST writes by Editor/Moderator.
-- ----------------------------------------------------------------------------
create table if not exists public.newsroom_settings (
  key text primary key, value jsonb not null default '{}', updated_at timestamptz not null default now()
);
alter table public.newsroom_settings enable row level security;

drop policy if exists "Private newsroom settings" on public.newsroom_settings;
drop policy if exists "Newsroom can read private settings" on public.newsroom_settings;
drop policy if exists "Newsroom can create private settings" on public.newsroom_settings;
drop policy if exists "Newsroom can update private settings" on public.newsroom_settings;
drop policy if exists "Admins can delete private settings" on public.newsroom_settings;

create policy "Newsroom can read private settings"
  on public.newsroom_settings
  for select
  to authenticated
  using (public.is_newsroom_member());
create policy "Newsroom can create private settings"
  on public.newsroom_settings
  for insert
  to authenticated
  with check (
    public.is_newsroom_member()
    and (key <> 'campaigns' or public.newsroom_role() = 'Admin')
  );
create policy "Newsroom can update private settings"
  on public.newsroom_settings
  for update
  to authenticated
  using (public.is_newsroom_member())
  with check (
    public.is_newsroom_member()
    and (key <> 'campaigns' or public.newsroom_role() = 'Admin')
  );
create policy "Admins can delete private settings"
  on public.newsroom_settings
  for delete
  to authenticated
  using (public.newsroom_role() = 'Admin');

revoke all on public.newsroom_settings from public, anon;
grant select, insert, update, delete on public.newsroom_settings to authenticated;
grant all on public.newsroom_settings to service_role;

-- Has this Recycle Bin entry's item been restored to its home?
create or replace function public.rise_recycle_entry_restored(entry jsonb)
returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  kind text := entry->>'kind';
  item jsonb := coalesce(entry->'item', '{}'::jsonb);
  item_id text := item->>'id';
  item_email text := lower(coalesce(item->>'email', ''));
  tbl text;
  found boolean;
begin
  tbl := case kind
    when 'article' then 'news_articles'
    when 'story' then 'spotlights'
    when 'author' then 'authors'
    when 'adCampaign' then 'ad_campaigns'
    when 'subscriber' then 'newsletter_subscribers'
    when 'submission' then 'article_submissions'
    when 'articleSubmission' then 'article_submissions'
    when 'nomination' then 'nomination_submissions'
    when 'nominationSubmission' then 'nomination_submissions'
    when 'applicant' then 'ad_inquiries'
    when 'teamMember' then 'team_roles'
    else null
  end;

  if tbl is not null then
    if to_regclass('public.' || tbl) is null then
      return false;
    end if;
    if coalesce(item_id, '') <> '' then
      execute format(
        'select exists (select 1 from public.%I where id::text = $1)', tbl)
        into found using item_id;
      if found then
        return true;
      end if;
    end if;
    if kind in ('subscriber', 'teamMember') and item_email <> '' then
      execute format(
        'select exists (select 1 from public.%I where lower(email) = $1)', tbl)
        into found using item_email;
      return coalesce(found, false);
    end if;
    return false;
  end if;

  -- Settings-backed kinds restore into site_settings arrays/objects.
  if to_regclass('public.site_settings') is null
     or coalesce(item_id, '') = '' then
    return false;
  end if;
  if kind in ('customSection', 'jobCircular', 'ambassadorCircular') then
    select exists (
      select 1
        from public.site_settings s,
             jsonb_array_elements(
               case when jsonb_typeof(s.value) = 'array'
                    then s.value else '[]'::jsonb end) as e(elem)
       where s.key = case kind
               when 'customSection' then 'customSections'
               when 'jobCircular' then 'jobCirculars'
               else 'ambassadorCirculars'
             end
         and e.elem->>'id' = item_id
    ) into found;
    return coalesce(found, false);
  end if;
  if kind = 'collab' then
    select exists (
      select 1
        from public.site_settings s,
             jsonb_array_elements(
               case when jsonb_typeof(s.value->'collabs') = 'array'
                    then s.value->'collabs' else '[]'::jsonb end) as e(elem)
       where s.key = 'partnershipConfig'
         and e.elem->>'id' = item_id
    ) into found;
    return coalesce(found, false);
  end if;
  return false;
end $$;
revoke all on function public.rise_recycle_entry_restored(jsonb)
  from public, anon, authenticated;

create or replace function public.newsroom_settings_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  caller_role text;
  entry jsonb;
begin
  -- Server code and manual SQL fixes bypass the guard. session_user, not
  -- current_user: inside SECURITY DEFINER, current_user is the owner for
  -- every caller (same note as the comments guard).
  if coalesce(auth.jwt()->>'role', '') = 'service_role'
     or session_user in ('postgres', 'service_role', 'supabase_admin') then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  caller_role := public.newsroom_role();
  if caller_role is null then
    raise exception 'Newsroom membership required.'
      using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then
    if caller_role <> 'Admin' then
      raise exception 'Only Admins can delete newsroom settings.'
        using errcode = '42501';
    end if;
    return old;
  end if;

  if new.key in ('recycleBin', 'campaigns')
     and jsonb_typeof(new.value) <> 'array' then
    raise exception '% must be a JSON array.', new.key;
  end if;

  -- Newsletter campaign history is Admin-only (insert, update, and
  -- renaming the row away from 'campaigns' alike). Note: this also
  -- fires on the INSERT leg of an upsert, which is what we want.
  if (new.key = 'campaigns'
      or (tg_op = 'UPDATE' and old.key = 'campaigns'))
     and caller_role <> 'Admin' then
    raise exception 'Only Admins can change newsletter campaigns.'
      using errcode = '42501';
  end if;

  if tg_op = 'UPDATE' and old.key = 'recycleBin' and caller_role <> 'Admin' then
    if new.key <> 'recycleBin' then
      raise exception 'Only Admins can permanently delete Recycle Bin items.'
        using errcode = '42501';
    end if;
    for entry in
      select e.value from jsonb_array_elements(
        case when jsonb_typeof(old.value) = 'array'
             then old.value else '[]'::jsonb end) as e(value)
    loop
      -- Unchanged entry still present: fine (adds/reorders are allowed).
      if exists (
        select 1 from jsonb_array_elements(new.value) as n(value)
         where n.value = entry
      ) then
        continue;
      end if;
      -- Same id, different content: tampering with a binned item.
      if coalesce(entry->>'id', '') <> '' and exists (
        select 1 from jsonb_array_elements(new.value) as n(value)
         where n.value->>'id' = entry->>'id'
      ) then
        raise exception 'Only Admins can modify Recycle Bin items.'
          using errcode = '42501';
      end if;
      -- Removed entry: allowed only as a restore.
      if not public.rise_recycle_entry_restored(entry) then
        raise exception
          'Only Admins can permanently delete Recycle Bin items. Restore the item first, reload if your Recycle Bin is stale, or ask an Admin.'
          using errcode = '42501';
      end if;
    end loop;
  end if;

  return new;
end $$;
revoke all on function public.newsroom_settings_guard()
  from public, anon, authenticated;

drop trigger if exists newsroom_settings_guard on public.newsroom_settings;
create trigger newsroom_settings_guard
  before insert or update or delete on public.newsroom_settings
  for each row execute function public.newsroom_settings_guard();

-- ----------------------------------------------------------------------------
-- 5. Change RPCs
--    v1 is re-asserted from 20261205_reliable_newsroom.sql with three
--    additions, so the old dashboard keeps working and cannot be used to
--    bypass the new guards:
--      * newsroom_settings DELETE and 'campaigns' writes require Admin
--        (recycleBin purge is enforced by the trigger above, which can
--        tell a restore from a purge; the RPC cannot);
--      * DELETE/PATCH on the settings tables address rows by key (they
--        have no id column, so those verbs previously always errored).
--    v2 adds optimistic concurrency on top of v1.
--    Both are SECURITY INVOKER: RLS and the guard trigger still apply.
-- ----------------------------------------------------------------------------
create or replace function public.newsroom_apply_changes(operations jsonb) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare op jsonb; tbl text; verb text; payload jsonb; cols text; vals text; updates text;
 conflict_col text; field text; row_result jsonb; results jsonb := '[]'; affected bigint;
begin
 if not public.is_newsroom_member() then raise exception 'Newsroom membership required'; end if;
 if jsonb_typeof(operations) <> 'array' or jsonb_array_length(operations) not between 1 and 50 then raise exception 'Invalid change set'; end if;
 for op in select value from jsonb_array_elements(operations) loop
  tbl := op->>'table'; verb := op->>'method'; payload := coalesce(op->'data','{}');
  if tbl not in ('news_articles','spotlights','authors','ad_campaigns','site_settings','newsroom_settings','team_roles','newsletter_subscribers','ad_inquiries','article_submissions','nomination_submissions') then raise exception 'Unsupported table'; end if;
  if verb not in ('POST','PATCH','DELETE') then raise exception 'Unsupported operation'; end if;
  if tbl in ('news_articles','spotlights','authors') and public.newsroom_role() not in ('Admin','Editor') then raise exception 'Editor permission required'; end if;
  if tbl in ('team_roles','ad_campaigns') and public.newsroom_role() <> 'Admin' then raise exception 'Admin permission required'; end if;
  if tbl = 'newsroom_settings' and verb = 'DELETE' and public.newsroom_role() <> 'Admin' then raise exception 'Admin permission required to delete newsroom settings'; end if;
  if tbl = 'newsroom_settings' and verb in ('POST','PATCH')
     and coalesce(payload->>'key', op->>'id') = 'campaigns'
     and public.newsroom_role() <> 'Admin' then raise exception 'Admin permission required for newsletter campaigns'; end if;
  if jsonb_typeof(payload) <> 'object' then raise exception 'Invalid record'; end if;
  if tbl = 'site_settings' and payload->>'key' in ('recycleBin','campaigns') then raise exception 'Recycle Bin must remain private'; end if;
  if tbl = 'spotlights' and payload->>'is_featured' = 'true' then
    update public.spotlights set is_featured = false where is_featured;
  end if;
  if verb = 'DELETE' then
    if op->>'id' is null then raise exception 'Missing record ID'; end if;
    if tbl in ('site_settings','newsroom_settings') then
      execute format('delete from public.%I where key = $1 returning to_jsonb(%I.*)', tbl,tbl) into row_result using op->>'id';
    else
      execute format('delete from public.%I where id::text = $1 returning to_jsonb(%I.*)', tbl,tbl) into row_result using op->>'id';
    end if;
    get diagnostics affected = row_count;
    -- Seed content may not have a database row; its public tombstone still commits.
    if affected = 0 and tbl not in ('news_articles','spotlights','authors') then raise exception 'Record no longer exists or access was denied'; end if;
  else
    cols := ''; vals := ''; updates := '';
    for field in select jsonb_object_keys(payload) loop
      if not exists(select 1 from information_schema.columns where table_schema='public' and table_name=tbl and column_name=field) then raise exception 'Unknown field: %',field; end if;
      if cols <> '' then cols := cols || ', '; vals := vals || ', '; updates := updates || ', '; end if;
      cols := cols || format('%I',field); vals := vals || format('r.%I',field); updates := updates || format('%I = excluded.%I',field,field);
    end loop;
    if cols = '' then raise exception 'Empty change'; end if;
    if verb = 'POST' then
      conflict_col := coalesce(op->>'conflict','id');
      if (tbl in ('site_settings','newsroom_settings') and conflict_col <> 'key') or
         (tbl in ('team_roles','newsletter_subscribers') and conflict_col not in ('id','email')) or
         (tbl not in ('site_settings','newsroom_settings','team_roles','newsletter_subscribers') and conflict_col <> 'id') then raise exception 'Invalid conflict key'; end if;
      execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1) r on conflict (%I) do update set %s returning to_jsonb(%I.*)',tbl,cols,vals,tbl,conflict_col,updates,tbl) into row_result using payload;
    else
      if payload ? 'id' then raise exception 'Invalid update ID'; end if;
      select string_agg(format('%I = r.%I', k,k),', ') into updates from jsonb_object_keys(payload) k;
      if tbl in ('site_settings','newsroom_settings') then
        if coalesce(op->>'id', payload->>'key') is null then raise exception 'Invalid update ID'; end if;
        execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I,$1) r where t.key = $2 returning to_jsonb(t.*)',tbl,updates,tbl) into row_result using payload, coalesce(op->>'id', payload->>'key');
      else
        if op->>'id' is null then raise exception 'Invalid update ID'; end if;
        execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I,$1) r where t.id::text = $2 returning to_jsonb(t.*)',tbl,updates,tbl) into row_result using payload,op->>'id';
      end if;
      get diagnostics affected = row_count;
      if affected <> 1 then raise exception 'Record no longer exists or access was denied'; end if;
    end if;
  end if;
  results := results || jsonb_build_array(row_result);
 end loop;
 return results;
end $$;
revoke all on function public.newsroom_apply_changes(jsonb) from public, anon;
grant execute on function public.newsroom_apply_changes(jsonb) to authenticated;

-- v2: optimistic concurrency. An advisory transaction lock (the same
-- key bump_site_content_version() takes) is held for the whole change
-- set, so a concurrent save (v2, v1, a direct write, or a comment) cannot
-- slip between the revision check and the writes — the old client-side
-- check could. (SELECT ... FOR UPDATE on the version row is not usable
-- here: authenticated deliberately has no UPDATE privilege on it.)
-- expected_revision NULL is a conflict, not a free pass: the dashboard
-- must have synced (and hold a revision) before it may save.
-- Returns {"results": <v1 result array>, "revision": <revision after>}.
-- On conflict the error message starts with REVISION_CONFLICT so the
-- client can reload and ask the editor to retry.
create or replace function public.newsroom_apply_changes_v2(
  operations jsonb,
  expected_revision bigint
) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  current_revision bigint;
  new_revision bigint;
  results jsonb;
begin
  if not public.is_newsroom_member() then
    raise exception 'Newsroom membership required';
  end if;

  perform pg_advisory_xact_lock(871261206);

  select revision into current_revision
    from public.site_content_version
   where id = 1;

  if current_revision is null then
    raise exception 'REVISION_CONFLICT: content version is not initialised; reload the Newsroom and try again.';
  end if;
  if expected_revision is null or expected_revision <> current_revision then
    raise exception 'REVISION_CONFLICT: expected revision %, current revision %; reload the Newsroom and try again.',
      expected_revision, current_revision;
  end if;

  results := public.newsroom_apply_changes(operations);

  select revision into new_revision
    from public.site_content_version
   where id = 1;

  return jsonb_build_object(
    'results', results,
    'revision', coalesce(new_revision, current_revision)
  );
end $$;
revoke all on function public.newsroom_apply_changes_v2(jsonb, bigint)
  from public, anon;
grant execute on function public.newsroom_apply_changes_v2(jsonb, bigint)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Comments: server-only insert (spam bypass closure)
--    Direct anon/authenticated INSERT bypassed /api/submit's rate limit,
--    honeypot and target check. Revoke it; the service-role submit path
--    is unaffected, moderation grants stay, and the public view (visible
--    comments, no email) stays readable by anon.
-- ----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.article_comments') is not null then
    execute 'revoke insert on public.article_comments from public, anon, authenticated';
    execute 'drop policy if exists "Anyone can submit a comment" on public.article_comments';
    execute 'grant select, update, delete on public.article_comments to authenticated';
    execute 'grant all on public.article_comments to service_role';
  else
    raise notice 'Skipping comment insert revocation: public.article_comments does not exist (run 20261216_article_comments.sql, then re-run this file).';
  end if;
  if to_regclass('public.article_comments_public') is not null then
    execute 'revoke all on public.article_comments_public from public';
    execute 'grant select on public.article_comments_public to anon, authenticated';
    execute 'grant all on public.article_comments_public to service_role';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 7. Revision-bump triggers ensured + one bump so clients resync
--    Statement-level, one bump per statement. article_comments included
--    so new/hidden comments refresh open public pages (a dashboard save
--    racing a fresh comment gets REVISION_CONFLICT and reloads — by
--    design; see the comments migration). site_visits deliberately NOT
--    included: visitor counting must not churn the content revision.
-- ----------------------------------------------------------------------------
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
    'newsroom_settings',
    'article_comments'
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

insert into public.site_content_version (id, revision, updated_at)
values (1, 1, now())
on conflict (id) do update
  set revision = public.site_content_version.revision + 1,
      updated_at = now();

commit;

-- ============================================================================
-- MANUAL VERIFICATION CHECKLIST (after running the above by hand)
--
-- A. Slugs
--    1. select id, headline, slug from public.news_articles;
--       select id, name, slug from public.spotlights;
--       -- every slug non-empty, ^[a-z0-9]+(-[a-z0-9]+)*$, no duplicates
--    2. Rename an article headline in the dashboard, save, reload:
--       slug unchanged, old /article/<slug> link still opens it.
--    3. https://www.therisebd.com/sitemap.xml contains /story/ URLs
--       (if spotlights rows exist) and /article/ URLs with stored slugs.
--
-- B. Author email (publishable key, no sign-in)
--    1. GET /rest/v1/authors?select=id,name,role,institution,photo_url,
--       bio,links,history -> 200, no email anywhere.
--    2. GET /rest/v1/authors?select=* and ?select=email -> 400/403.
--    3. GET /rest/v1/authors_public?select=* -> 200, no email column.
--    4. Dashboard Authors tab still shows/edits email (authenticated).
--
-- C. Recycle Bin / campaigns (sign in as Editor or Moderator)
--    1. Delete an article to the bin, restore it: both succeed.
--    2. "Delete Forever" / "Empty Bin" via UI is gated; a direct REST
--       upsert shrinking recycleBin, any campaigns write, and any
--       newsroom_settings DELETE are rejected (42501 / policy).
--    3. As Admin, purge and campaign-history saves still succeed.
--    4. Moderator sending a newsletter: if the campaign-history save is
--       rejected, that is this guard — campaigns are Admin-only now.
--
-- D. Concurrency
--    1. Two browsers, two editors, same setting: second save shows a
--       REVISION_CONFLICT / reload message, first save is not lost.
--    2. select * from public.site_content_version; -- revision grows
--       after each dashboard save; public page updates without refresh.
--
-- E. Comments
--    1. Post a comment on the 2nd-oldest article via its pretty link:
--       appears on that article only; dashboard shows correct title.
--    2. Direct anon INSERT into article_comments -> permission denied.
--    3. Comment with a non-existent targetId -> 404 JSON, no row.
--       Filled honeypot field -> 400, no row. 11th in an hour -> 429.
--    4. Hide the test comment in the dashboard: disappears publicly.
--
-- Rollback notes: this file is additive/guarding; there is no single
-- undo. Dropping newsroom_apply_changes_v2, the newsroom_settings_guard
-- trigger, authors_public, and the *_slug_key indexes, plus re-granting
-- anon SELECT on authors / INSERT on article_comments, returns to the
-- pre-fix behaviour (and reopens the audit findings). Slug columns and
-- backfilled values can be left in place harmlessly.
-- ============================================================================
