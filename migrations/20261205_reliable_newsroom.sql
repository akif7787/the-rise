-- Run AFTER supabase-schema.sql on an existing project. Safe to re-run.
-- This migration changes access policies but does not delete published content.
begin;

alter table public.article_submissions add column if not exists attachments jsonb not null default '[]';
alter table public.article_submissions add column if not exists image_url text not null default '';
alter table public.nomination_submissions add column if not exists attachments jsonb not null default '[]';
alter table public.nomination_submissions add column if not exists image_url text not null default '';

create table if not exists public.newsroom_settings (
  key text primary key, value jsonb not null default '{}', updated_at timestamptz not null default now()
);
alter table public.newsroom_settings enable row level security;
insert into public.newsroom_settings select * from public.site_settings where key = 'recycleBin'
on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;
delete from public.site_settings where key = 'recycleBin';

create or replace function public.newsroom_role() returns text
language sql stable security definer set search_path = public
as $$ select role from public.team_roles where lower(email) = lower(coalesce(auth.jwt()->>'email','')) limit 1 $$;
revoke all on function public.newsroom_role() from public;
grant execute on function public.newsroom_role() to authenticated;

-- Replace only policies supplied with this application.
drop policy if exists "Newsroom can manage articles" on public.news_articles;
drop policy if exists "Newsroom can manage spotlights" on public.spotlights;
drop policy if exists "Newsroom can manage authors" on public.authors;
drop policy if exists "Newsroom can manage ad campaigns" on public.ad_campaigns;
drop policy if exists "Newsroom can update site settings" on public.site_settings;
drop policy if exists "Public can read site settings" on public.site_settings;
drop policy if exists "Public can view active ad campaigns" on public.ad_campaigns;
drop policy if exists "Anyone can submit articles" on public.article_submissions;
drop policy if exists "Anyone can submit nominations" on public.nomination_submissions;
drop policy if exists "Anyone can submit inquiries" on public.ad_inquiries;
drop policy if exists "Anyone can subscribe" on public.newsletter_subscribers;

create policy "Newsroom can manage articles" on public.news_articles for all to authenticated
 using (public.newsroom_role() in ('Admin','Editor')) with check (public.newsroom_role() in ('Admin','Editor'));
create policy "Newsroom can manage spotlights" on public.spotlights for all to authenticated
 using (public.newsroom_role() in ('Admin','Editor')) with check (public.newsroom_role() in ('Admin','Editor'));
create policy "Newsroom can manage authors" on public.authors for all to authenticated
 using (public.newsroom_role() in ('Admin','Editor')) with check (public.newsroom_role() in ('Admin','Editor'));
create policy "Newsroom can manage ad campaigns" on public.ad_campaigns for all to authenticated
 using (public.newsroom_role() = 'Admin') with check (public.newsroom_role() = 'Admin');
create policy "Public can view active ad campaigns" on public.ad_campaigns for select to anon, authenticated
 using (status = 'active');
create policy "Public can read site settings" on public.site_settings for select to anon, authenticated
 using (key in ('socialLinks','popup','tickerItems','customSections','riseSelectIds','partnershipConfig','hideAdPlacements','aboutLeadershipConfig','articleCategories','maintenanceMode','jobCirculars','ambassadorCirculars','deletedArticleIds','deletedStoryIds','deletedAuthorIds'));
create policy "Newsroom can update site settings" on public.site_settings for all to authenticated
 using (public.newsroom_role() = 'Admin' or (public.newsroom_role() = 'Editor' and key in ('riseSelectIds','jobCirculars','ambassadorCirculars','deletedArticleIds','deletedStoryIds','deletedAuthorIds')))
 with check (key <> 'recycleBin' and (public.newsroom_role() = 'Admin' or (public.newsroom_role() = 'Editor' and key in ('riseSelectIds','jobCirculars','ambassadorCirculars','deletedArticleIds','deletedStoryIds','deletedAuthorIds'))));
drop policy if exists "Private newsroom settings" on public.newsroom_settings;
create policy "Private newsroom settings" on public.newsroom_settings for all to authenticated
 using (public.is_newsroom_member()) with check (public.is_newsroom_member());
grant select, insert, update, delete on public.newsroom_settings to authenticated;
revoke all on public.newsroom_settings from anon;

-- Serialise admin removal/demotion and prevent locking every admin out.
create or replace function public.protect_last_newsroom_admin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(871261205);
  if old.role = 'Admin' and (tg_op = 'DELETE' or new.role <> 'Admin' or lower(new.email) <> lower(old.email))
    and not exists (select 1 from public.team_roles where role = 'Admin' and id <> old.id) then
    raise exception 'The last administrator cannot be removed or demoted.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists protect_last_newsroom_admin on public.team_roles;
create trigger protect_last_newsroom_admin before delete or update on public.team_roles
 for each row execute function public.protect_last_newsroom_admin();

-- All writes for one UI action commit or roll back together. RLS remains active.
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
  if jsonb_typeof(payload) <> 'object' then raise exception 'Invalid record'; end if;
  if tbl = 'site_settings' and payload->>'key' in ('recycleBin','campaigns') then raise exception 'Recycle Bin must remain private'; end if;
  if tbl = 'spotlights' and payload->>'is_featured' = 'true' then
    update public.spotlights set is_featured = false where is_featured;
  end if;
  if verb = 'DELETE' then
    if op->>'id' is null then raise exception 'Missing record ID'; end if;
    execute format('delete from public.%I where id::text = $1 returning to_jsonb(%I.*)', tbl,tbl) into row_result using op->>'id';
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
      if payload ? 'id' or op->>'id' is null then raise exception 'Invalid update ID'; end if;
      select string_agg(format('%I = r.%I', k,k),', ') into updates from jsonb_object_keys(payload) k;
      execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I,$1) r where t.id::text = $2 returning to_jsonb(t.*)',tbl,updates,tbl) into row_result using payload,op->>'id';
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

-- Private evidence files are served only through short-lived authenticated links.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values ('submission-files','submission-files',false,2097152,array['image/jpeg','image/png','image/webp','image/gif'])
 on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

-- Shared database-backed request limits, usable only by the server.
create table if not exists public.public_request_limits (
 key text primary key, window_start timestamptz not null, requests integer not null
);
alter table public.public_request_limits enable row level security;
revoke all on public.public_request_limits from anon,authenticated;
create or replace function public.consume_public_request(bucket text, max_requests integer, window_seconds integer) returns boolean
language plpgsql security definer set search_path=public as $$
declare n integer;
begin
 if max_requests < 1 or window_seconds < 1 then raise exception 'Invalid request limit'; end if;
 insert into public.public_request_limits as l values(bucket,now(),1)
 on conflict(key) do update set
 requests = case when l.window_start < now()-make_interval(secs=>window_seconds) then 1 else l.requests+1 end,
 window_start = case when l.window_start < now()-make_interval(secs=>window_seconds) then now() else l.window_start end
 returning requests into n;
 return n <= max_requests;
end $$;
revoke all on function public.consume_public_request(text,integer,integer) from public,anon,authenticated;
grant execute on function public.consume_public_request(text,integer,integer) to service_role;
grant all on public.public_request_limits to service_role;
grant all on public.newsroom_settings to service_role;
-- Move the existing author profile into the database without overwriting an edited profile.
alter table public.authors add column if not exists history jsonb not null default '[]';
insert into public.authors(id,name,role,institution,photo_url,bio,links,history)
select id,name,role,institution,photo_url,bio,links,history from jsonb_populate_recordset(null::public.authors,$profile$[{"id":"akif","name":"Mohammed Ahanaf Akif Rahman","role":"MSc in Cyber Security, Daffodil International University","institution":"Dhaka, Bangladesh","photo_url":"akif-profile.jpg","bio":"Mohammed Ahanaf Akif Rahman is a Dhaka-based researcher and MSc candidate in Cyber Security at Daffodil International University. Alongside his work in cybersecurity and digital systems, he collaborates with interdisciplinary teams across Bangladeshi universities on climate governance, institutional policy, and sustainable development research.","links":[{"label":"View Published Paper (DOI)","url":"https://doi.org/10.34104/bjah.02608190833"},{"label":"Journal Homepage (UniversePG)","url":"https://www.universepg.com/journal/bjah"}],"history":["Co-Author — \"Climate Governance and Local Sustainable Development: Institutional Capacity and Policy Implementation in Bangladesh\" (British Journal of Arts and Humanities, 8(5), 819–833, 2026)","MSc in Cyber Security — Daffodil International University, Dhaka, Bangladesh","Editorial Contributor & Research Writer — The Rise Newsroom"]}]$profile$::jsonb) a
where not exists(select 1 from public.site_settings s where s.key='deletedAuthorIds' and s.value ? a.id)
on conflict(id) do nothing;

commit;
