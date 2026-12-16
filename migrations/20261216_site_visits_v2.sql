-- The Rise visitor counter v2 (2026-12-16): add this-month + this-year
-- unique visitors to site_visit_stats. Big number stays LIFETIME total.
-- MANUAL / ANTIGRAVITY ONLY. Backup first. Safe to re-run, deletes nothing.
-- If 20261216_site_visits.sql was never run, run that first, then this.
--
-- Column order matters: CREATE OR REPLACE VIEW may only APPEND columns,
-- never insert/reorder them. v1's view is
--   (total_unique_visitors, today_unique_visitors, total_page_views)
-- so month/year MUST come after total_page_views (an earlier draft put
-- them before it and would have failed with "cannot change name of view
-- column"). Clients read these by name, so the order is invisible.
-- If a view with a different column order was ever created by hand, drop
-- it first (drop view public.site_visit_stats;) and then run this file.
-- Do not re-run v1 after v2: CREATE OR REPLACE cannot drop columns.
begin;
create or replace view public.site_visit_stats as
select
  (select count(distinct visitor_hash) from public.site_visits)
    as total_unique_visitors,
  (select count(distinct visitor_hash) from public.site_visits
    where visit_date = (now() at time zone 'Asia/Dhaka')::date)
    as today_unique_visitors,
  (select coalesce(sum(page_views), 0) from public.site_visits)
    as total_page_views,
  (select count(distinct visitor_hash) from public.site_visits
    where visit_date >= date_trunc('month', (now() at time zone 'Asia/Dhaka')::date)::date)
    as month_unique_visitors,
  (select count(distinct visitor_hash) from public.site_visits
    where visit_date >= date_trunc('year', (now() at time zone 'Asia/Dhaka')::date)::date)
    as year_unique_visitors;
revoke all on table public.site_visit_stats from public;
grant select on table public.site_visit_stats to anon, authenticated;
commit;
-- Verify: select * from public.site_visit_stats;
-- Anon GET /rest/v1/site_visit_stats?select=* -> 200 with month/year fields.
