-- Apply after 20261205_reliable_newsroom.sql. Does not rewrite editorial content.
begin;
create table if not exists public.site_content_version (
  id integer primary key check (id = 1),
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);
insert into public.site_content_version(id) values(1) on conflict(id) do nothing;
alter table public.site_content_version enable row level security;
revoke all on public.site_content_version from anon, authenticated;
grant select on public.site_content_version to anon, authenticated;
drop policy if exists "Read public content version" on public.site_content_version;
create policy "Read public content version" on public.site_content_version for select to anon, authenticated using(true);

-- Publish only a revision number, never private submissions or recycle-bin contents.
-- The revision rolls back with the original editing transaction on failure.
create or replace function public.bump_site_content_version() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.site_content_version set revision = revision + 1, updated_at = clock_timestamp() where id = 1;
  return null;
end $$;
revoke all on function public.bump_site_content_version() from public, anon, authenticated;
do $$ declare tbl text; begin
  foreach tbl in array array['news_articles','spotlights','authors','ad_campaigns','site_settings'] loop
    execute format('drop trigger if exists rise_content_changed on public.%I', tbl);
    execute format('create trigger rise_content_changed after insert or update or delete on public.%I for each statement execute function public.bump_site_content_version()', tbl);
  end loop;
  if not exists(select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists(select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'site_content_version') then
    alter publication supabase_realtime add table public.site_content_version;
  end if;
end $$;
commit;
