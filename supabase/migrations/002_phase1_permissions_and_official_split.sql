-- Peakconomics Phase 1 Migration:
-- 1. Official vs. Community Problems split (`problem_source`) with admin-only enforcement
-- 2. Formal Contests lockdown (`is_formal`) strictly restricted to admins
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, or existing `profiles.role` values.

-- ---------------------------------------------------------------------------
-- 1. Official vs. Community Problems (`public.problems.problem_source`)
-- ---------------------------------------------------------------------------
alter table public.problems
  add column if not exists problem_source text not null default 'community';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'problems_problem_source_check'
      and conrelid = 'public.problems'::regclass
  ) then
    alter table public.problems
      add constraint problems_problem_source_check
      check (problem_source in ('official', 'community'));
  end if;
end
$$;

create index if not exists problems_source_idx
  on public.problems (problem_source, status);

-- Backfill existing admin-authored problems to 'official'
update public.problems p
set problem_source = 'official'
where p.problem_source = 'community'
  and exists (
    select 1
    from public.profiles pr
    where pr.id = p.author_id
      and pr.role = 'admin'
  );

-- Enforce at DB level that ONLY admins (`profiles.role = 'admin'`) can assign 'official'.
-- Any non-admin insert/update is automatically forced to 'community'.
create or replace function public.enforce_problem_source()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  acting_uid uuid := auth.uid();
  caller_is_admin boolean := false;
begin
  if acting_uid is not null then
    select exists (
      select 1
      from public.profiles
      where id = acting_uid
        and role = 'admin'
    ) into caller_is_admin;

    if not caller_is_admin then
      new.problem_source := 'community';
    end if;
  end if;

  if new.problem_source is null or new.problem_source not in ('official', 'community') then
    new.problem_source := 'community';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_problem_source on public.problems;
create trigger trg_enforce_problem_source
  before insert or update on public.problems
  for each row
  execute function public.enforce_problem_source();

-- Tighten RLS on public.problems so non-admins can never edit or delete official problems
drop policy if exists problems_insert on public.problems;
create policy problems_insert on public.problems
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and (
      public.is_admin()
      or (
        problem_source = 'community'
        and (status in ('draft', 'in_review') or public.is_reviewer())
      )
    )
  );

drop policy if exists problems_update on public.problems;
create policy problems_update on public.problems
  for update to authenticated
  using (
    public.is_admin()
    or (
      problem_source = 'community'
      and (author_id = auth.uid() or public.is_reviewer())
    )
  )
  with check (
    public.is_admin()
    or (
      problem_source = 'community'
      and ((author_id = auth.uid() and status in ('draft', 'in_review')) or public.is_reviewer())
    )
  );

-- ---------------------------------------------------------------------------
-- 2. Formal Contests Lockdown (`public.contests.is_formal`)
-- ---------------------------------------------------------------------------
alter table public.contests
  add column if not exists is_formal boolean not null default true;

create index if not exists contests_formal_idx
  on public.contests (is_formal, starts_at desc);

-- Defense-in-depth trigger preventing non-admins from creating/mutating formal contests
create or replace function public.enforce_formal_contest_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  acting_uid uuid := auth.uid();
  caller_is_admin boolean := false;
begin
  if acting_uid is not null then
    select exists (
      select 1
      from public.profiles
      where id = acting_uid
        and role = 'admin'
    ) into caller_is_admin;

    if not caller_is_admin and coalesce(new.is_formal, true) then
      raise exception 'Only administrators can create or modify formal contests.'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enforce_formal_contest_admin on public.contests;
create trigger trg_enforce_formal_contest_admin
  before insert or update on public.contests
  for each row
  execute function public.enforce_formal_contest_admin();

-- Strict admin-only RLS for INSERT / UPDATE / DELETE on formal contests
drop policy if exists contests_insert on public.contests;
create policy contests_insert on public.contests
  for insert to authenticated
  with check (
    public.is_admin()
    and created_by = auth.uid()
  );

drop policy if exists contests_update on public.contests;
create policy contests_update on public.contests
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists contests_delete on public.contests;
create policy contests_delete on public.contests
  for delete to authenticated
  using (public.is_admin());
