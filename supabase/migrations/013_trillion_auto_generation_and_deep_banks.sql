-- Peakconomics Migration 013:
--   Peak Trillion Automatic Daily Generation Concurrency Lock & Deep Bank Support
--
-- Adds:
--   1. `public.daily_generation_locks` table (locked down strictly to `service_role`)
--      so concurrent midnight visitors to `/daily` or overlapping cron invocations
--      never trigger duplicate Gemini generation calls for the same `edition_date`.
--   2. Atomic `SECURITY DEFINER` lock RPCs (callable strictly by `service_role`):
--      - `public.claim_daily_generation_lock(p_edition_date date, p_ttl_seconds integer default 90, p_owner text default '')`
--        Atomically clears stale locks (`locked_until <= now()`) and claims the lock
--        via `ON CONFLICT (edition_date) DO NOTHING`.
--      - `public.release_daily_generation_lock(p_edition_date date, p_owner text default null)`
--        Releases the lock cleanly upon generation completion or failure.
--   3. Supporting index on `public.daily_generation_locks (locked_until)` for fast stale-lock checks.
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, or existing `profiles.role` values.

-- ---------------------------------------------------------------------------
-- 1. Concurrency Lock Table (`public.daily_generation_locks`)
-- ---------------------------------------------------------------------------
create table if not exists public.daily_generation_locks (
  edition_date date primary key,
  locked_until timestamptz not null,
  claimed_by text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists daily_generation_locks_until_idx
  on public.daily_generation_locks (locked_until);

alter table public.daily_generation_locks enable row level security;

-- Lock down completely against direct client access (service_role only)
drop policy if exists daily_generation_locks_select on public.daily_generation_locks;
drop policy if exists daily_generation_locks_insert on public.daily_generation_locks;
drop policy if exists daily_generation_locks_update on public.daily_generation_locks;
drop policy if exists daily_generation_locks_delete on public.daily_generation_locks;

revoke all on public.daily_generation_locks from public, anon, authenticated;
grant select, insert, update, delete on public.daily_generation_locks to service_role;

-- ---------------------------------------------------------------------------
-- 2. Atomic Claim & Release RPCs (`service_role` only)
-- ---------------------------------------------------------------------------
create or replace function public.claim_daily_generation_lock(
  p_edition_date date,
  p_ttl_seconds integer default 90,
  p_owner text default ''
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ttl integer := greatest(15, least(300, coalesce(p_ttl_seconds, 90)));
  v_now timestamptz := now();
  v_claimed integer := 0;
begin
  -- Serialize lock claim checks per calendar date inside the transaction
  perform pg_advisory_xact_lock(hashtext('daily_gen_lock:' || p_edition_date::text));

  -- Clear any expired/stale lock for this edition date
  delete from public.daily_generation_locks
  where edition_date = p_edition_date
    and locked_until <= v_now;

  -- Attempt atomic claim; returns 1 row only to the single winning worker
  insert into public.daily_generation_locks (edition_date, locked_until, claimed_by, created_at)
  values (
    p_edition_date,
    v_now + (v_ttl * interval '1 second'),
    coalesce(p_owner, ''),
    v_now
  )
  on conflict (edition_date) do nothing;

  get diagnostics v_claimed = row_count;
  return (v_claimed = 1);
end;
$$;

revoke all on function public.claim_daily_generation_lock(date, integer, text) from public, anon, authenticated;
grant execute on function public.claim_daily_generation_lock(date, integer, text) to service_role;

create or replace function public.release_daily_generation_lock(
  p_edition_date date,
  p_owner text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_owner is null or btrim(p_owner) = '' then
    delete from public.daily_generation_locks
    where edition_date = p_edition_date;
  else
    delete from public.daily_generation_locks
    where edition_date = p_edition_date
      and claimed_by = p_owner;
  end if;
end;
$$;

revoke all on function public.release_daily_generation_lock(date, text) from public, anon, authenticated;
grant execute on function public.release_daily_generation_lock(date, text) to service_role;
