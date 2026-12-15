-- The Rise: allow public visitors to read the site settings that the public
-- website already consumes. Without hideAdPlacements in this whitelist, the
-- Admin "Hide All Ad Placements" toggle saved successfully but anonymous
-- visitors could never read it, so ads stayed visible on therisebd.com.
-- Safe to run more than once in the Supabase SQL Editor.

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
