-- ============================================================================
-- The Rise — live visitor counter (prepared 2026-12-16)
--
-- *** DO NOT AUTO-RUN. ***
-- MANUAL / ANTIGRAVITY ONLY: review this file, take a database backup FIRST,
-- then run it by hand in the Supabase SQL Editor. Nothing in the website
-- code runs this file.
--
-- Privacy-light by design: the browser stores a RANDOM 64-hex visitor id in
-- localStorage (no fingerprinting, no IP address, no personal data) and
-- sends only that hash. One row per visitor per Asia/Dhaka day.
--
-- What it creates:
--   1. public.site_visits — one row per (visitor_hash, visit_date).
--      RLS enabled, NO anon/authenticated policies: raw rows (hashes) are
--      never readable through the API.
--   2. public.record_visit(p_visitor_hash) — SECURITY DEFINER RPC, the
--      ONLY write path. Validates the hash format, upserts today's row
--      (Asia/Dhaka), increments page_views. Anon may EXECUTE only.
--   3. public.site_visit_stats — aggregate view (total unique visitors,
--      today's unique visitors, total page views). Anon may SELECT only.
--
-- Counting starts from zero when this migration runs; past visitors cannot
-- be recovered. Idempotent where possible: safe to re-run, never deletes.
-- ============================================================================

begin;

-- 1. Table -------------------------------------------------------------------
create table if not exists public.site_visits (
  id bigint generated always as identity primary key,
  visitor_hash text not null check (visitor_hash ~ '^[a-f0-9]{64}$'),
  visit_date date not null,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  page_views integer not null default 1 check (page_views >= 1),
  unique (visitor_hash, visit_date)
);

create index if not exists site_visits_date_idx
  on public.site_visits (visit_date);

-- Raw rows are private: RLS on, and deliberately NO policies, so neither
-- anon nor authenticated API users can select/insert/update/delete rows.
-- Only the SECURITY DEFINER function below (table owner) writes, and only
-- the aggregate view below is readable.
alter table public.site_visits enable row level security;
revoke all on table public.site_visits from anon, authenticated;

-- 2. Record RPC (only write path) ---------------------------------------------
create or replace function public.record_visit(p_visitor_hash text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_visitor_hash is null or p_visitor_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'invalid visitor hash';
  end if;
  insert into public.site_visits (visitor_hash, visit_date)
  values (p_visitor_hash, (now() at time zone 'Asia/Dhaka')::date)
  on conflict (visitor_hash, visit_date) do update
    set page_views = public.site_visits.page_views + 1,
        last_seen = now();
end;
$$;

revoke all on function public.record_visit(text) from public;
grant execute on function public.record_visit(text) to anon, authenticated;

-- 3. Aggregate stats view (only read path) -------------------------------------
-- security_invoker = false (default for views): runs as the view owner, so
-- anon can read the AGGREGATES without any access to the raw table.
create or replace view public.site_visit_stats as
select
  (select count(distinct visitor_hash) from public.site_visits)
    as total_unique_visitors,
  (select count(distinct visitor_hash) from public.site_visits
    where visit_date = (now() at time zone 'Asia/Dhaka')::date)
    as today_unique_visitors,
  (select coalesce(sum(page_views), 0) from public.site_visits)
    as total_page_views;

revoke all on table public.site_visit_stats from public;
grant select on table public.site_visit_stats to anon, authenticated;

commit;

-- ============================================================================
-- Verification checklist (run after, read-only + one test visit):
--   1. select * from public.site_visit_stats;          -- zeros at first
--   2. As anon (publishable key):
--        POST /rest/v1/rpc/record_visit {"p_visitor_hash":"<64 hex>"}
--          -> 204; again -> page_views 2, still 1 unique visitor today.
--        GET  /rest/v1/site_visit_stats?select=*       -> 200, aggregates.
--        GET  /rest/v1/site_visits?select=*            -> 401/403 blocked.
--        POST /rest/v1/rpc/record_visit {"p_visitor_hash":"bad"}
--          -> error (invalid visitor hash).
--   3. Delete the test row afterwards if a fake hash was used:
--        delete from public.site_visits where visitor_hash = '<test hash>';
-- Rollback (only if ever needed):
--   drop view if exists public.site_visit_stats;
--   drop function if exists public.record_visit(text);
--   drop table if exists public.site_visits;
-- ============================================================================
