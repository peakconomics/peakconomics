/**
 * Explicit minimal Supabase column projections across Peakconomics.
 * Keeps egress slim and prevents accidental wildcard select payloads.
 */

export const PROFILE_BASE_COLUMNS =
  'id, email, full_name, display_name, bio, avatar_url, handle, school, school_name, school_name_normalized, province, rating, max_rating, casual_elo, competitive_rated_count, casual_rated_count, region_updated_at, daily_streak, best_daily_streak, last_daily_date, role, onboarded, created_at';

export const PROFILE_DOSSIER_COLUMNS =
  'track, track_goal, school_of_thought, favorite_quote, quote_author, accent_ink, social_links, pinned_items, show_activity_grid';

export const PROFILE_COLUMNS = `${PROFILE_BASE_COLUMNS}, ${PROFILE_DOSSIER_COLUMNS}`;

export const PUBLIC_PROFILE_BASE_COLUMNS =
  'id, handle, display_name, bio, avatar_url, school, school_name, school_name_normalized, province, rating, max_rating, casual_elo, competitive_rated_count, casual_rated_count, daily_streak, best_daily_streak, last_daily_date, role, created_at';

export const PUBLIC_PROFILE_COLUMNS = `${PUBLIC_PROFILE_BASE_COLUMNS}, ${PROFILE_DOSSIER_COLUMNS}`;

export const CONTEST_LIST_COLUMNS =
  'id, slug, title_id, title_en, description_id, description_en, osn_level, starts_at, ends_at, duration_minutes, schedule_mode, tab_lock_enabled, max_tab_violations, show_results_after_finish, problems_released, rated, finalized, problems, created_by, created_at';

export const CONTEST_DETAIL_COLUMNS = CONTEST_LIST_COLUMNS;

export const SUBMISSION_LIST_COLUMNS =
  'id, user_id, problem_id, format, verdict, score, max_score, score_pct, correct_count, total_count, score_ratio, statement_results, is_correct, status, peer_review_status, rating_applied, rating_delta, rating_track, is_rated, attempt_number, contest_id, room_code, unrated_reason, created_at';

export const SUBMISSION_DETAIL_COLUMNS =
  'id, user_id, problem_id, format, verdict, score, max_score, score_pct, correct_count, total_count, score_ratio, statement_results, is_correct, status, peer_review_status, rating_applied, diagnostic, payload, essay_answers, ai_review, ai_reviewed_at, contest_id, room_code, attempt_number, is_rated, rating_track, rating_before, rating_after, rating_delta, unrated_reason, created_at';

export const PUBLIC_SUBMISSION_COLUMNS =
  'id, user_id, problem_id, problem_code, domain, format, verdict, score, max_score, score_pct, correct_count, total_count, score_ratio, statement_results, is_correct, status, peer_review_status, rating_applied, contest_id, created_at, problem_rating, is_rated, rating_track, rating_delta, unrated_reason, attempt_number, rating_before, rating_after';

export const RATING_HISTORY_COLUMNS =
  'id, user_id, contest_id, contest_title, rank, old_rating, new_rating, created_at';

export const ANNOUNCEMENT_COLUMNS =
  'id, author_id, title, body, title_id, body_id, category, accent_tone, is_pinned, pinned, cta_label, cta_url, expires_at, created_at, updated_at';

export const ANNOUNCEMENT_LEGACY_COLUMNS =
  'id, author_id, title, body, pinned, created_at';

export const ANNOUNCEMENT_AUTHOR_COLUMNS =
  'id, handle, display_name, avatar_url, accent_ink';

export const PROBLEM_STATS_COLUMNS = 'problem_id, attempts, solved';

export const CONTEST_SOLVE_COLUMNS =
  'contest_id, user_id, label, solved, attempts, score, solved_minute, updated_at';

export const CONTEST_CLARIFICATION_COLUMNS =
  'id, contest_id, user_id, problem_label, question, answer, created_at, answered_at';

export const PROBLEM_REVIEW_COLUMNS =
  'id, problem_id, reviewer_id, decision, note, created_at';

export const SETTER_LIST_PROBLEM_COLUMNS =
  'id, code, author_id, domain, format, question_format, rating, status, is_official, problem_source, visibility, like_count, dislike_count, statements, created_at, updated_at';

export const AUTHORED_LIST_PROBLEM_COLUMNS =
  'id, code, author_id, domain, format, question_format, rating, status, is_official, problem_source, visibility, like_count, statements, created_at, updated_at';

/** Slim catalog projection — strictly omits body_id, body_en, diagram_config, related_problem_codes, external_url. */
export const READABLE_LIST_COLUMNS =
  'id, slug, content_type, title_id, title_en, excerpt_id, excerpt_en, domain, reading_minutes, source_label, file_meta, author_display, is_featured, is_published, published_at, updated_at';

/** Full single-article projection used strictly by single-slug reader & edit endpoints. */
export const READABLE_DETAIL_COLUMNS =
  `${READABLE_LIST_COLUMNS}, body_id, body_en, external_url, diagram_config, related_problem_codes, author_id`;
