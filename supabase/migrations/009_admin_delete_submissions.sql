-- Peakconomics Migration 009: Admin Submission Deletion
--
-- Adds:
--   1. `SECURITY DEFINER` RPC `public.admin_delete_submission(p_submission_id uuid)`
--      strictly gated to `profiles.role = 'admin'` (`public.is_admin()`).
--   2. Safe cleanup of rated counters (`problems.rated_attempt_count`,
--      `profiles.competitive_rated_count`, `profiles.casual_rated_count`) and
--      rating state recalculation when an admin deletes a rated submission,
--      preserving foreign-key and profile integrity.
--   3. Defense-in-depth admin-only RLS DELETE policy on `public.submissions`.
--
-- Safe & idempotent: can be run repeatedly in the Supabase SQL Editor.
-- Does NOT modify `auth.users`, `public.handle_new_user()`, or existing `profiles.role` values.

-- ---------------------------------------------------------------------------
-- 1. Defense-in-Depth Admin-Only RLS DELETE Policy on `public.submissions`
-- ---------------------------------------------------------------------------
-- Direct client DELETE remains revoked for regular users; admins still route
-- through `admin_delete_submission()` so counters & ratings stay consistent.
drop policy if exists submissions_delete_admin on public.submissions;
create policy submissions_delete_admin on public.submissions
  for delete to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 2. Atomic Admin-Only Deletion RPC (`public.admin_delete_submission`)
-- ---------------------------------------------------------------------------
create or replace function public.admin_delete_submission(
  p_submission_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_sub record;
  v_rem_comp_subs integer := 0;
  v_rem_contests integer := 0;
  v_rem_casual_subs integer := 0;
  v_latest_comp_rating integer := 1200;
  v_peak_comp_rating integer := 1200;
  v_latest_casual_rating integer := 1200;
begin
  if v_uid is null or not public.is_admin() then
    raise exception 'Forbidden: admin access required'
      using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('admin_del_sub:' || p_submission_id::text));

  select
    id,
    user_id,
    problem_id,
    verdict,
    is_rated,
    rating_track,
    rating_before,
    rating_after,
    rating_delta
  into v_sub
  from public.submissions
  where id = p_submission_id
  for update;

  if not found then
    raise exception 'submission_not_found'
      using errcode = 'P0002';
  end if;

  -- Serialize per-user profile updates cleanly
  perform pg_advisory_xact_lock(hashtext('user_sub:' || v_sub.user_id::text));

  -- Delete the submission (cascades `essay_reviews` and `peer_queue` via FK ON DELETE CASCADE)
  delete from public.submissions
  where id = p_submission_id;

  -- If the deleted submission was rated, cleanly repair counters & track rating state
  if coalesce(v_sub.is_rated, false) then
    perform set_config('app.allow_problem_calibration', 'true', true);
    update public.problems
    set rated_attempt_count = greatest(0, coalesce(rated_attempt_count, 0) - 1)
    where id = v_sub.problem_id;

    perform set_config('app.allow_rating_update', 'true', true);

    if v_sub.rating_track = 'competitive' then
      select count(*)::integer into v_rem_comp_subs
      from public.submissions
      where user_id = v_sub.user_id
        and is_rated = true
        and rating_track = 'competitive';

      select count(*)::integer into v_rem_contests
      from public.rating_history
      where user_id = v_sub.user_id;

      if (v_rem_comp_subs + v_rem_contests) = 0 then
        v_latest_comp_rating := 1200;
        v_peak_comp_rating := 1200;
      else
        -- Determine latest remaining competitive rating chronologically
        select rating_val into v_latest_comp_rating
        from (
          select coalesce(rating_after, 1200) as rating_val, created_at
          from public.submissions
          where user_id = v_sub.user_id
            and is_rated = true
            and rating_track = 'competitive'
            and rating_after is not null
          union all
          select coalesce(new_rating, 1200) as rating_val, created_at
          from public.rating_history
          where user_id = v_sub.user_id
        ) events
        order by created_at desc
        limit 1;

        v_latest_comp_rating := greatest(100, coalesce(v_latest_comp_rating, v_sub.rating_before, 1200));

        select greatest(1200, coalesce(max(rating_val), v_latest_comp_rating)) into v_peak_comp_rating
        from (
          select coalesce(rating_after, 1200) as rating_val
          from public.submissions
          where user_id = v_sub.user_id
            and is_rated = true
            and rating_track = 'competitive'
            and rating_after is not null
          union all
          select coalesce(new_rating, 1200) as rating_val
          from public.rating_history
          where user_id = v_sub.user_id
        ) peaks;
      end if;

      update public.profiles
      set
        rating = v_latest_comp_rating,
        max_rating = greatest(100, coalesce(v_peak_comp_rating, v_latest_comp_rating)),
        competitive_rated_count = v_rem_comp_subs + v_rem_contests
      where id = v_sub.user_id;

    elsif v_sub.rating_track = 'casual' then
      select count(*)::integer into v_rem_casual_subs
      from public.submissions
      where user_id = v_sub.user_id
        and is_rated = true
        and rating_track = 'casual';

      if v_rem_casual_subs = 0 then
        v_latest_casual_rating := 1200;
      else
        select coalesce(rating_after, 1200) into v_latest_casual_rating
        from public.submissions
        where user_id = v_sub.user_id
          and is_rated = true
          and rating_track = 'casual'
          and rating_after is not null
        order by created_at desc
        limit 1;
        v_latest_casual_rating := greatest(100, coalesce(v_latest_casual_rating, v_sub.rating_before, 1200));
      end if;

      update public.profiles
      set
        casual_elo = v_latest_casual_rating,
        casual_rated_count = v_rem_casual_subs
      where id = v_sub.user_id;
    end if;
  end if;

  return jsonb_build_object(
    'deleted', true,
    'id', v_sub.id,
    'user_id', v_sub.user_id,
    'problem_id', v_sub.problem_id,
    'was_rated', coalesce(v_sub.is_rated, false),
    'rating_track', v_sub.rating_track
  );
end;
$$;

revoke all on function public.admin_delete_submission(uuid) from public, anon;
grant execute on function public.admin_delete_submission(uuid) to authenticated, service_role;
