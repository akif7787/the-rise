-- ============================================================================
-- The Rise — Admin Activity Log (prepared 2026-12-16)
-- Dashboard tab "Log", visible ONLY to the Admin role. Records who entered
-- the dashboard (name/email/role), when (session start), how long they
-- stayed (heartbeat last-seen + logout/tab-close end; approximate when the
-- browser closed without a clean end), and everything done in the
-- dashboard (posts, settings, submissions, comments, team, recycle bin,
-- force sync, …) as human-readable action rows.
--
-- *** DO NOT AUTO-RUN. ***
-- MANUAL / ANTIGRAVITY ONLY: review this file, take a database backup (or
-- confirm a restore point) FIRST, then run it by hand in the Supabase SQL
-- Editor. Nothing in the website code runs this file, and no agent should
-- run it against the live project without the site owner's explicit say-so.
--
-- RUN ORDER:
--   1. Prerequisites already run: migrations/20261205_reliable_newsroom.sql
--      (team_roles + newsroom_role()) and, ideally,
--      migrations/20261216_syncfix.sql. This file re-asserts newsroom_role()
--      with the identical definition, so it is safe either way as long as
--      public.team_roles exists.
--   2. Deploy the website code (cache 20261216-adminlog1) before or after —
--      the dashboard degrades gracefully while this table is missing
--      (log calls fail silently, Admin Log tab shows "setup pending").
--   3. Run THIS file (one transaction; idempotent, safe to re-run).
--      Logging starts from that moment; there is no past history.
--
-- SECURITY MODEL:
--   * Table public.admin_activity_log with RLS enabled.
--   * SELECT: authenticated + public.newsroom_role() = 'Admin' only.
--     Editor/Moderator get zero rows; anon has no grant at all.
--   * No direct INSERT/UPDATE/DELETE grant or policy for anon/authenticated.
--     Rows are written only by the SECURITY DEFINER RPCs below.
--   * log_session_start() / log_heartbeat(uuid) / log_session_end(uuid,text)
--     / log_action(text,text,text,text,jsonb) derive actor_id (auth.uid()),
--     actor_email, actor_name and actor_role server-side from the JWT email
--     + public.team_roles. The client cannot supply or spoof name/role;
--     only team members (Admin/Editor/Moderator) can log at all, and a
--     heartbeat/end only ever touches the caller's own session.
--   * Session rows (event_type='session_start') are updated in place:
--     last_seen_at by heartbeat, ended_at on logout/tab-close. A heartbeat
--     after a page reload revives the same session (clears ended_at).
--     Explicit logout also inserts an event_type='session_end' row.
--   * log_action strips sensitive detail keys (password/token/secret/…)
--     and caps text/detail sizes server-side as a second line of defence.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 0. Role helper (re-asserted; identical to 20261205 / 20261216_syncfix)
-- ----------------------------------------------------------------------------
create or replace function public.newsroom_role() returns text
language sql stable security definer set search_path = public
as $$ select role from public.team_roles where lower(email) = lower(coalesce(auth.jwt()->>'email','')) limit 1 $$;
revoke all on function public.newsroom_role() from public;
grant execute on function public.newsroom_role() to authenticated;

-- ----------------------------------------------------------------------------
-- 1. Table
-- ----------------------------------------------------------------------------
create table if not exists public.admin_activity_log (
  id            uuid primary key default gen_random_uuid(),
  actor_id      uuid,
  actor_email   text not null,
  actor_name    text,
  actor_role    text,
  session_id    uuid,
  event_type    text not null check (event_type in ('session_start', 'session_end', 'action')),
  action        text,
  target_type   text,
  target_id     text,
  target_title  text,
  details       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz,
  ended_at      timestamptz
);

-- Idempotent column adds (in case a partial/older version exists).
alter table public.admin_activity_log add column if not exists actor_id uuid;
alter table public.admin_activity_log add column if not exists actor_email text;
alter table public.admin_activity_log add column if not exists actor_name text;
alter table public.admin_activity_log add column if not exists actor_role text;
alter table public.admin_activity_log add column if not exists session_id uuid;
alter table public.admin_activity_log add column if not exists event_type text;
alter table public.admin_activity_log add column if not exists action text;
alter table public.admin_activity_log add column if not exists target_type text;
alter table public.admin_activity_log add column if not exists target_id text;
alter table public.admin_activity_log add column if not exists target_title text;
alter table public.admin_activity_log add column if not exists details jsonb not null default '{}'::jsonb;
alter table public.admin_activity_log add column if not exists created_at timestamptz not null default now();
alter table public.admin_activity_log add column if not exists last_seen_at timestamptz;
alter table public.admin_activity_log add column if not exists ended_at timestamptz;

create index if not exists admin_activity_log_created_idx
  on public.admin_activity_log (created_at desc, id desc);
create index if not exists admin_activity_log_session_idx
  on public.admin_activity_log (session_id, event_type);
create index if not exists admin_activity_log_actor_idx
  on public.admin_activity_log (lower(actor_email), created_at desc);
create index if not exists admin_activity_log_target_idx
  on public.admin_activity_log (target_type, created_at desc);

-- ----------------------------------------------------------------------------
-- 2. RLS + grants: Admin-only read, no direct writes, anon nothing
-- ----------------------------------------------------------------------------
alter table public.admin_activity_log enable row level security;

revoke all on table public.admin_activity_log from public;
revoke all on table public.admin_activity_log from anon;
revoke all on table public.admin_activity_log from authenticated;
-- SELECT grant + the policy below: only Admin rows pass RLS.
-- Editor/Moderator therefore read zero rows; there is deliberately no
-- INSERT/UPDATE/DELETE grant or policy for any client role.
grant select on table public.admin_activity_log to authenticated;

drop policy if exists "Admin can read activity log" on public.admin_activity_log;
create policy "Admin can read activity log"
  on public.admin_activity_log
  for select
  to authenticated
  using (public.newsroom_role() = 'Admin');

-- ----------------------------------------------------------------------------
-- 3. Internal actor resolution (not callable by clients directly)
--    Identity comes from the JWT + team_roles, never from parameters.
-- ----------------------------------------------------------------------------
create or replace function public.admin_log_actor()
returns table (actor_id uuid, actor_email text, actor_name text, actor_role text)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_email text := lower(coalesce(auth.jwt()->>'email', ''));
  v_row public.team_roles%rowtype;
begin
  if auth.uid() is null or v_email = '' then
    raise exception 'Authentication required';
  end if;
  select * into v_row
    from public.team_roles
   where lower(email) = v_email
   limit 1;
  if not found or v_row.role not in ('Admin', 'Editor', 'Moderator') then
    raise exception 'Newsroom membership required';
  end if;
  return query select auth.uid(), v_row.email, v_row.name, v_row.role;
end $$;
revoke all on function public.admin_log_actor() from public;
revoke all on function public.admin_log_actor() from anon;
revoke all on function public.admin_log_actor() from authenticated;

-- ----------------------------------------------------------------------------
-- 4. RPCs (the only write path)
-- ----------------------------------------------------------------------------
create or replace function public.log_session_start()
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_actor record;
  v_id uuid := gen_random_uuid();
begin
  select * into v_actor from public.admin_log_actor();
  insert into public.admin_activity_log
    (id, actor_id, actor_email, actor_name, actor_role, session_id,
     event_type, action, target_type, details, created_at, last_seen_at)
  values
    (v_id, v_actor.actor_id, v_actor.actor_email, v_actor.actor_name,
     v_actor.actor_role, v_id, 'session_start', 'Entered dashboard',
     'session', '{}'::jsonb, now(), now());
  return v_id;
end $$;

create or replace function public.log_heartbeat(p_session_id uuid)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_actor record;
  v_count integer;
begin
  select * into v_actor from public.admin_log_actor();
  -- Own session only. Clearing ended_at revives the session after a page
  -- reload (the tab-close end call fires on reload too; the same browser
  -- tab session then continues instead of fragmenting).
  update public.admin_activity_log
     set last_seen_at = now(),
         ended_at = null
   where session_id = p_session_id
     and event_type = 'session_start'
     and lower(actor_email) = lower(v_actor.actor_email);
  get diagnostics v_count = row_count;
  return v_count > 0;
end $$;

create or replace function public.log_session_end(
  p_session_id uuid,
  p_reason text default 'logout'
)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_actor record;
  v_was_open boolean;
begin
  select * into v_actor from public.admin_log_actor();
  select (ended_at is null) into v_was_open
    from public.admin_activity_log
   where session_id = p_session_id
     and event_type = 'session_start'
     and lower(actor_email) = lower(v_actor.actor_email)
   limit 1;
  if not found then
    return false;
  end if;
  update public.admin_activity_log
     set ended_at = now(),
         last_seen_at = now(),
         details = coalesce(details, '{}'::jsonb) ||
                   jsonb_build_object('end_reason', left(coalesce(p_reason, 'logout'), 40))
   where session_id = p_session_id
     and event_type = 'session_start'
     and lower(actor_email) = lower(v_actor.actor_email);
  -- A visible "left" entry only for a real logout, and only once.
  if coalesce(p_reason, 'logout') = 'logout' and v_was_open then
    insert into public.admin_activity_log
      (actor_id, actor_email, actor_name, actor_role, session_id,
       event_type, action, target_type, details, created_at, last_seen_at, ended_at)
    values
      (v_actor.actor_id, v_actor.actor_email, v_actor.actor_name,
       v_actor.actor_role, p_session_id, 'session_end',
       'Left dashboard (logout)', 'session',
       jsonb_build_object('end_reason', 'logout'), now(), now(), now());
  end if;
  return true;
end $$;

create or replace function public.log_action(
  p_action text,
  p_target_type text default 'dashboard',
  p_target_id text default null,
  p_target_title text default null,
  p_details jsonb default '{}'::jsonb
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_actor record;
  v_id uuid;
  v_details jsonb := coalesce(p_details, '{}'::jsonb);
  v_session uuid;
  v_key text;
begin
  select * into v_actor from public.admin_log_actor();
  if coalesce(trim(p_action), '') = '' then
    raise exception 'Action text required';
  end if;
  if jsonb_typeof(v_details) <> 'object' then
    v_details := jsonb_build_object('value', v_details);
  end if;
  -- Never store secrets, whatever the client sends.
  foreach v_key in array array[
    'password', 'pass', 'token', 'access_token', 'refresh_token',
    'secret', 'api_key', 'apikey', 'authorization', 'actor_name',
    'actor_email', 'actor_role', 'role_override'
  ] loop
    v_details := v_details - v_key;
  end loop;
  if pg_column_size(v_details) > 8192 then
    v_details := jsonb_build_object('truncated', true,
      'note', 'details too large, dropped server-side');
  end if;
  -- Session link only if it is really the caller's own session.
  begin
    v_session := nullif(v_details->>'session_id', '')::uuid;
  exception when others then
    v_session := null;
  end;
  if v_session is not null and not exists (
    select 1 from public.admin_activity_log
     where session_id = v_session
       and event_type = 'session_start'
       and lower(actor_email) = lower(v_actor.actor_email)
  ) then
    v_session := null;
  end if;
  v_details := v_details - 'session_id';

  insert into public.admin_activity_log
    (actor_id, actor_email, actor_name, actor_role, session_id,
     event_type, action, target_type, target_id, target_title,
     details, created_at, last_seen_at)
  values
    (v_actor.actor_id, v_actor.actor_email, v_actor.actor_name,
     v_actor.actor_role, v_session, 'action',
     left(trim(p_action), 500),
     left(coalesce(nullif(trim(p_target_type), ''), 'dashboard'), 80),
     left(p_target_id, 200),
     left(p_target_title, 500),
     v_details, now(), now())
  returning id into v_id;
  return v_id;
end $$;

revoke all on function public.log_session_start() from public;
revoke all on function public.log_session_start() from anon;
grant execute on function public.log_session_start() to authenticated;

revoke all on function public.log_heartbeat(uuid) from public;
revoke all on function public.log_heartbeat(uuid) from anon;
grant execute on function public.log_heartbeat(uuid) to authenticated;

revoke all on function public.log_session_end(uuid, text) from public;
revoke all on function public.log_session_end(uuid, text) from anon;
grant execute on function public.log_session_end(uuid, text) to authenticated;

revoke all on function public.log_action(text, text, text, text, jsonb) from public;
revoke all on function public.log_action(text, text, text, text, jsonb) from anon;
grant execute on function public.log_action(text, text, text, text, jsonb) to authenticated;

commit;

-- ============================================================================
-- VERIFICATION (run by hand AFTER the migration; comments only, so running
-- this whole file never prints log contents):
--
-- 1) Table, RLS and policies:
--      select relname, relrowsecurity from pg_class
--       where relname = 'admin_activity_log';
--      select policyname, cmd, roles, qual from pg_policies
--       where tablename = 'admin_activity_log';
--      -- expect: relrowsecurity = true; exactly one policy,
--      -- SELECT for authenticated using newsroom_role() = 'Admin'.
--
-- 2) Grants (expect SELECT for authenticated; nothing for anon;
--    no INSERT/UPDATE/DELETE for authenticated):
--      select grantee, privilege_type from information_schema.role_table_grants
--       where table_name = 'admin_activity_log' order by grantee, privilege_type;
--
-- 3) RPCs exist and are executable by authenticated only:
--      select proname, pg_get_function_identity_arguments(oid) as args
--        from pg_proc where proname like 'log\_%' escape '\';
--
-- 4) As Admin (dashboard Log tab, or REST with the Admin token):
--      GET /rest/v1/admin_activity_log?select=*&order=created_at.desc&limit=5
--      -- expect rows after entering the dashboard / doing an action.
--
-- 5) As Editor and as Moderator (their tokens):
--      same GET  -> expect 200 with [] (RLS hides every row)
--      POST /rest/v1/admin_activity_log {…}        -> expect 401/403
--      PATCH/DELETE on the table                   -> expect 401/403
--    As anon (publishable key only, no token):
--      same GET/POST -> expect 401/403, no data.
--
-- 6) Spoof test (Editor token): call log_action with a fake identity in
--    details, e.g. {"actor_name":"Fake Admin","actor_role":"Admin"}.
--    Then read the row as Admin: actor_name/actor_role must be the
--    Editor's real team_roles values and the fake keys must be absent
--    from details. (Passing actor_name as a top-level RPC parameter is
--    rejected by PostgREST: no such parameter exists.)
--
-- 7) Session test: enter dashboard as Editor, wait ~70 seconds, close the
--    tab without logout; as Admin check the session row: last_seen_at is
--    ~1 minute after created_at (heartbeat), ended_at set by the
--    tab-close call or null (duration then shown approximate in the UI).
--    Re-enter and log out properly: a session_end row appears.
-- ============================================================================
