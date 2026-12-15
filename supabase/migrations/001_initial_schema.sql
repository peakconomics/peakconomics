-- Peakconomics — core schema (blank database: NO seed data).
-- Apply in the Supabase SQL editor (or `supabase db push`), then run 002_auth_profiles.sql.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Profiles (one row per auth user; created by trigger in 002)
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  avatar_url text,
  handle text,
  school text,
  province text,
  rating integer not null default 0,
  max_rating integer not null default 0,
  role text not null default 'member' check (role in ('member', 'reviewer', 'admin')),
  onboarded boolean not null default false,
  created_at timestamptz not null default now(),
  constraint profiles_handle_format check (handle is null or handle ~ '^[A-Za-z0-9_]{3,20}$')
);
create unique index if not exists profiles_handle_lower_idx on public.profiles (lower(handle));

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
$$;

create or replace function public.is_reviewer() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role in ('reviewer', 'admin'))
$$;

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Problems (proposals + published problems share one table, split by status)
-- ---------------------------------------------------------------------------
create table if not exists public.problems (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  author_id uuid not null references public.profiles(id) on delete cascade,
  domain text not null check (domain in ('microeconomics','macroeconomics','accounting','international','financial_literacy','mathematical_economics')),
  tags text[] not null default '{}',
  format text not null check (format in ('MCQ','NUMERIC','JOURNAL','ESSAY')),
  osn_level text not null check (osn_level in ('OSN-K','OSN-P','OSN-N','IEO')),
  rating integer not null default 1200 check (rating between 400 and 3500),
  points integer not null default 100 check (points > 0),
  suggested_minutes integer not null default 5,
  source text,
  statements jsonb not null default '{}'::jsonb,
  editorials jsonb not null default '{}'::jsonb,
  public_spec jsonb not null,
  status text not null default 'draft' check (status in ('draft','in_review','revision_requested','published')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists problems_status_idx on public.problems (status);
create index if not exists problems_author_idx on public.problems (author_id);
drop trigger if exists trg_problems_updated on public.problems;
create trigger trg_problems_updated before update on public.problems
  for each row execute function public.touch_updated_at();

-- Secret answer keys: readable only by the author and reviewers. Grading uses the service role.
create table if not exists public.problem_keys (
  problem_id uuid primary key references public.problems(id) on delete cascade,
  answer_key jsonb not null
);

create table if not exists public.problem_reviews (
  id uuid primary key default gen_random_uuid(),
  problem_id uuid not null references public.problems(id) on delete cascade,
  reviewer_id uuid not null references public.profiles(id) on delete cascade,
  decision text not null check (decision in ('comment','request_revisions','approve')),
  note text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  problem_id uuid not null references public.problems(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Submissions (inserted only by the server grading route via service role)
-- ---------------------------------------------------------------------------
create table if not exists public.contests (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,60}$'),
  title_id text not null,
  title_en text not null,
  description_id text not null default '',
  description_en text not null default '',
  osn_level text not null check (osn_level in ('OSN-K','OSN-P','OSN-N','IEO')),
  starts_at timestamptz not null,
  duration_minutes integer not null check (duration_minutes between 10 and 600),
  ends_at timestamptz not null,
  rated boolean not null default true,
  finalized boolean not null default false,
  problems jsonb not null default '[]'::jsonb, -- [{label, problem_code, points}]
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create or replace function public.set_contest_end() returns trigger
language plpgsql as $$
begin
  new.ends_at = new.starts_at + (new.duration_minutes * interval '1 minute');
  return new;
end;
$$;
drop trigger if exists trg_contest_end on public.contests;
create trigger trg_contest_end before insert or update of starts_at, duration_minutes on public.contests
  for each row execute function public.set_contest_end();

create table if not exists public.submissions (
  id uuid primary key default gen_random_uuid(),
  problem_id uuid not null references public.problems(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  format text not null,
  verdict text not null check (verdict in ('AC','WA','PR')),
  score integer not null default 0,
  max_score integer not null default 0,
  diagnostic text not null default '',
  payload jsonb not null,
  contest_id uuid references public.contests(id) on delete set null,
  room_code text,
  created_at timestamptz not null default now()
);
create index if not exists submissions_user_idx on public.submissions (user_id, created_at desc);
create index if not exists submissions_problem_idx on public.submissions (problem_id);

create table if not exists public.peer_queue (
  submission_id uuid primary key references public.submissions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.essay_reviews (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions(id) on delete cascade,
  reviewer_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('self','peer')),
  criterion_scores jsonb not null default '{}'::jsonb,
  total integer not null default 0,
  max_score integer not null default 0,
  feedback text not null default '',
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Contests
-- ---------------------------------------------------------------------------
create table if not exists public.contest_registrations (
  contest_id uuid not null references public.contests(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (contest_id, user_id)
);

create table if not exists public.contest_solves (
  contest_id uuid not null references public.contests(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  label text not null,
  solved boolean not null default false,
  attempts integer not null default 0,
  score integer not null default 0,
  solved_minute integer,
  updated_at timestamptz not null default now(),
  primary key (contest_id, user_id, label)
);

create table if not exists public.contest_clarifications (
  id uuid primary key default gen_random_uuid(),
  contest_id uuid not null references public.contests(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  problem_label text not null,
  question text not null,
  answer text,
  created_at timestamptz not null default now(),
  answered_at timestamptz
);

create table if not exists public.rating_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  contest_id uuid references public.contests(id) on delete set null,
  contest_title text not null,
  rank integer not null,
  old_rating integer not null,
  new_rating integer not null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Multiplayer arena
-- ---------------------------------------------------------------------------
create table if not exists public.arena_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  title text not null,
  host_id uuid not null references public.profiles(id) on delete cascade,
  is_public boolean not null default true,
  mode text not null check (mode in ('lockout','speed_race')),
  domain_filter text not null default 'all',
  rating_min integer not null default 800,
  rating_max integer not null default 2400,
  duration_minutes integer not null default 20,
  language text not null default 'id' check (language in ('id','en')),
  status text not null default 'waiting' check (status in ('waiting','in_progress','finished')),
  started_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.arena_players (
  room_id uuid not null references public.arena_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  ready boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create table if not exists public.arena_slots (
  room_id uuid not null references public.arena_rooms(id) on delete cascade,
  label text not null,
  problem_id uuid not null references public.problems(id) on delete cascade,
  points integer not null,
  locked_by uuid references public.profiles(id) on delete set null,
  locked_at timestamptz,
  primary key (room_id, label)
);

create table if not exists public.arena_solves (
  room_id uuid not null references public.arena_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  label text not null,
  created_at timestamptz not null default now(),
  primary key (room_id, user_id, label)
);

create table if not exists public.arena_events (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.arena_rooms(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  kind text not null,
  message_id text not null,
  message_en text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.arena_chat (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.arena_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (length(body) between 1 and 500),
  created_at timestamptz not null default now()
);

create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  body text not null default '',
  pinned boolean not null default false,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Arena visibility helpers (security definer => no RLS recursion)
-- ---------------------------------------------------------------------------
create or replace function public.is_room_member(rid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.arena_players where room_id = rid and user_id = auth.uid())
      or exists (select 1 from public.arena_rooms where id = rid and host_id = auth.uid())
$$;

create or replace function public.can_see_room(rid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.arena_rooms where id = rid and (is_public or host_id = auth.uid()))
      or public.is_room_member(rid)
$$;

create or replace function public.join_room(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  r public.arena_rooms;
  uid uuid := auth.uid();
  h text;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select * into r from public.arena_rooms where code = upper(p_code);
  if not found then raise exception 'room_not_found'; end if;
  if r.status <> 'waiting'
     and not exists (select 1 from public.arena_players where room_id = r.id and user_id = uid) then
    raise exception 'room_started';
  end if;
  insert into public.arena_players (room_id, user_id) values (r.id, uid) on conflict do nothing;
  if found then
    select handle into h from public.profiles where id = uid;
    insert into public.arena_events (room_id, user_id, kind, message_id, message_en)
    values (r.id, uid, 'join', '@' || coalesce(h, '?') || ' bergabung ke ruang.', '@' || coalesce(h, '?') || ' joined the room.');
  end if;
  return r.id;
end;
$$;
grant execute on function public.join_room(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Public views (never expose email or answer payloads)
-- ---------------------------------------------------------------------------
create or replace view public.public_profiles as
  select id, handle, avatar_url, school, province, rating, max_rating, role, created_at
  from public.profiles
  where handle is not null;

create or replace view public.public_submissions as
  select s.id, s.user_id, s.problem_id, p.code as problem_code, p.domain, s.format,
         s.verdict, s.score, s.max_score, s.contest_id, s.created_at
  from public.submissions s
  join public.problems p on p.id = s.problem_id
  where p.status = 'published';

create or replace view public.problem_stats as
  select problem_id,
         count(*)::int as attempts,
         count(distinct user_id) filter (where verdict = 'AC')::int as solved
  from public.submissions
  group by problem_id;

grant select on public.public_profiles, public.public_submissions, public.problem_stats to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.problems enable row level security;
alter table public.problem_keys enable row level security;
alter table public.problem_reviews enable row level security;
alter table public.comments enable row level security;
alter table public.contests enable row level security;
alter table public.submissions enable row level security;
alter table public.peer_queue enable row level security;
alter table public.essay_reviews enable row level security;
alter table public.contest_registrations enable row level security;
alter table public.contest_solves enable row level security;
alter table public.contest_clarifications enable row level security;
alter table public.rating_history enable row level security;
alter table public.arena_rooms enable row level security;
alter table public.arena_players enable row level security;
alter table public.arena_slots enable row level security;
alter table public.arena_solves enable row level security;
alter table public.arena_events enable row level security;
alter table public.arena_chat enable row level security;
alter table public.announcements enable row level security;

-- profiles: own row only (public data goes through public_profiles)
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (handle, school, province, full_name, onboarded) on public.profiles to authenticated;
create policy profiles_select_own on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- problems
create policy problems_select on public.problems for select
  using (status = 'published' or author_id = auth.uid() or public.is_reviewer());
create policy problems_insert on public.problems for insert to authenticated
  with check (author_id = auth.uid() and (status in ('draft','in_review') or public.is_reviewer()));
create policy problems_update on public.problems for update to authenticated
  using (author_id = auth.uid() or public.is_reviewer())
  with check ((author_id = auth.uid() and status in ('draft','in_review')) or public.is_reviewer());
create policy problems_delete on public.problems for delete to authenticated
  using ((author_id = auth.uid() and status <> 'published') or public.is_admin());

create policy keys_select on public.problem_keys for select to authenticated
  using (public.is_reviewer() or exists (select 1 from public.problems p where p.id = problem_id and p.author_id = auth.uid()));
create policy keys_insert on public.problem_keys for insert to authenticated
  with check (public.is_reviewer() or exists (select 1 from public.problems p where p.id = problem_id and p.author_id = auth.uid() and p.status <> 'published'));
create policy keys_update on public.problem_keys for update to authenticated
  using (public.is_reviewer() or exists (select 1 from public.problems p where p.id = problem_id and p.author_id = auth.uid() and p.status <> 'published'));

create policy reviews_select on public.problem_reviews for select to authenticated
  using (public.is_reviewer() or exists (select 1 from public.problems p where p.id = problem_id and p.author_id = auth.uid()));
create policy reviews_insert on public.problem_reviews for insert to authenticated
  with check (public.is_reviewer() and reviewer_id = auth.uid());

create policy comments_select on public.comments for select using (true);
create policy comments_insert on public.comments for insert to authenticated with check (user_id = auth.uid());
create policy comments_delete on public.comments for delete to authenticated using (user_id = auth.uid() or public.is_admin());

-- submissions: owner (or peer-queued) can read; writes happen with the service role only
create policy submissions_select on public.submissions for select to authenticated
  using (user_id = auth.uid() or exists (select 1 from public.peer_queue q where q.submission_id = submissions.id));

create policy peer_queue_select on public.peer_queue for select to authenticated using (true);
create policy peer_queue_insert on public.peer_queue for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.submissions s where s.id = submission_id and s.user_id = auth.uid() and s.format = 'ESSAY'));

create policy essay_reviews_select on public.essay_reviews for select to authenticated
  using (reviewer_id = auth.uid() or kind = 'peer' or exists (select 1 from public.submissions s where s.id = submission_id and s.user_id = auth.uid()));
create policy essay_reviews_insert on public.essay_reviews for insert to authenticated
  with check (
    reviewer_id = auth.uid() and (
      (kind = 'self' and exists (select 1 from public.submissions s where s.id = submission_id and s.user_id = auth.uid()))
      or (kind = 'peer'
          and exists (select 1 from public.peer_queue q where q.submission_id = essay_reviews.submission_id)
          and not exists (select 1 from public.submissions s where s.id = submission_id and s.user_id = auth.uid()))
    )
  );

-- contests
create policy contests_select on public.contests for select using (true);
create policy contests_insert on public.contests for insert to authenticated with check (public.is_admin() and created_by = auth.uid());
create policy contests_update on public.contests for update to authenticated using (public.is_admin());
create policy contests_delete on public.contests for delete to authenticated using (public.is_admin());

create policy registrations_select on public.contest_registrations for select using (true);
create policy registrations_insert on public.contest_registrations for insert to authenticated with check (user_id = auth.uid());
create policy registrations_delete on public.contest_registrations for delete to authenticated using (user_id = auth.uid());

create policy solves_select on public.contest_solves for select using (true);

create policy clar_select on public.contest_clarifications for select using (true);
create policy clar_insert on public.contest_clarifications for insert to authenticated with check (user_id = auth.uid());
create policy clar_update on public.contest_clarifications for update to authenticated using (public.is_reviewer());

create policy rating_history_select on public.rating_history for select using (true);

-- announcements
create policy announcements_select on public.announcements for select using (true);
create policy announcements_insert on public.announcements for insert to authenticated with check (public.is_admin() and author_id = auth.uid());
create policy announcements_delete on public.announcements for delete to authenticated using (public.is_admin());

-- arena
create policy rooms_select on public.arena_rooms for select to authenticated using (public.can_see_room(id));
create policy rooms_insert on public.arena_rooms for insert to authenticated with check (host_id = auth.uid());
create policy rooms_update on public.arena_rooms for update to authenticated using (host_id = auth.uid()) with check (host_id = auth.uid());
create policy rooms_delete on public.arena_rooms for delete to authenticated using (host_id = auth.uid());

create policy players_select on public.arena_players for select to authenticated using (public.can_see_room(room_id));
create policy players_insert on public.arena_players for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.arena_rooms r where r.id = room_id and r.host_id = auth.uid()));
create policy players_update on public.arena_players for update to authenticated using (user_id = auth.uid());
create policy players_delete on public.arena_players for delete to authenticated using (user_id = auth.uid());

create policy slots_select on public.arena_slots for select to authenticated using (public.can_see_room(room_id));
create policy slots_insert on public.arena_slots for insert to authenticated
  with check (exists (select 1 from public.arena_rooms r where r.id = room_id and r.host_id = auth.uid()));

create policy asolves_select on public.arena_solves for select to authenticated using (public.can_see_room(room_id));

create policy events_select on public.arena_events for select to authenticated using (public.can_see_room(room_id));
create policy events_insert on public.arena_events for insert to authenticated
  with check (user_id = auth.uid() and public.is_room_member(room_id));

create policy chat_select on public.arena_chat for select to authenticated using (public.can_see_room(room_id));
create policy chat_insert on public.arena_chat for insert to authenticated
  with check (user_id = auth.uid() and public.is_room_member(room_id));

-- ---------------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table public.arena_rooms;
alter publication supabase_realtime add table public.arena_players;
alter publication supabase_realtime add table public.arena_slots;
alter publication supabase_realtime add table public.arena_solves;
alter publication supabase_realtime add table public.arena_events;
alter publication supabase_realtime add table public.arena_chat;
alter publication supabase_realtime add table public.contest_solves;
alter publication supabase_realtime add table public.contest_clarifications;
