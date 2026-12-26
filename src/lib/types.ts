import type { ContestEloStatus, EloBreakdown } from './competitive-elo';
import type { ContestQuestionVerdictStatus } from './contest-scoring';
import type {
  EssayPartAnswersMap,
  EssayReviewPayload,
  EssaySubQuestionKey,
  EssaySubQuestionPublic,
} from './essay-types';

export type UiLanguage = 'id' | 'en';

export type EconomicsDomain =
  | 'microeconomics'
  | 'macroeconomics'
  | 'international'
  | 'financial_literacy'
  | 'mathematical_economics';

export type ProblemFormat = 'MCQ' | 'NUMERIC' | 'JOURNAL' | 'ESSAY';
export type QuestionFormat =
  | 'standard'
  | 'sebab_akibat'
  | 'kompleks_1234'
  | 'kompleks_bs'
  | 'case_analysis'
  | 'derivation';
export type OsnLevel = 'OSN-K' | 'OSN-P' | 'OSN-N' | 'IEO';
export type Verdict = 'AC' | 'WA' | 'PR' | 'UNSOLVED';
export type UserRole = 'user' | 'student' | 'setter' | 'member' | 'reviewer' | 'admin';
export type ProblemStatus = 'draft' | 'published' | 'removed' | 'in_review' | 'revision_requested';
export type ProblemSource = 'official' | 'community';
export type ProblemVisibility = 'public' | 'contest_only';

export interface LocalizedStatement {
  title: string;
  body: string;
  promptNotes?: string;
  subQuestions?: { id: string; label: string; prompt: string }[];
}

export interface McqOption {
  id: string;
  labelId: string;
  labelEn: string;
  explanationId?: string;
  explanationEn?: string;
}

export interface EssayCriterion {
  id: string;
  titleId: string;
  titleEn: string;
  maxPoints: number;
  guidanceId: string;
  guidanceEn: string;
  partId?: string | null;
  part_id?: string | null;
}

/** Full (secret) answer key — stored in `problem_keys`, never sent to solvers. */
export type AnswerKey =
  | {
      format: 'MCQ';
      multiSelect: boolean;
      options: McqOption[];
      correctOptionIds: string[];
      /** Deterministic uppercase True/False sequence (e.g. 'TFTF') for `kompleks_bs` problems. */
      bsSequence?: string;
    }
  | { format: 'NUMERIC'; expected: number; unit: string; tolerance: number; toleranceMode: 'absolute' | 'percent' }
  | {
      format: 'JOURNAL';
      orderIndependent: boolean;
      expectedLines: { accountCode: string; side: 'D' | 'C'; amount: number }[];
    }
  | { format: 'ESSAY'; criteria: EssayCriterion[]; modelAnswerId: string; modelAnswerEn: string };

/** Public part of the key — safe to show while solving. */
export type PublicSpec =
  | { format: 'MCQ'; multiSelect: boolean; options: { id: string; labelId: string; labelEn: string }[] }
  | { format: 'NUMERIC'; unit: string; tolerance: number; toleranceMode: 'absolute' | 'percent' }
  | { format: 'JOURNAL'; orderIndependent: boolean }
  | { format: 'ESSAY'; criteria: EssayCriterion[]; modelAnswerId: string; modelAnswerEn: string };

export type RatingTrack = 'competitive' | 'casual' | 'unrated';
export type UnratedReason =
  | 'author_self_attempt'
  | 'repeat_attempt'
  | 'author_daily_cap'
  | 'unpublished_problem'
  | 'essay_rubric_pending'
  | 'arena_match'
  | 'contest_submission';

export type ProfileTrack = 'OSN-K' | 'OSN-P' | 'OSN-N' | 'IEO' | 'University' | 'General';
export type SchoolOfThought =
  | 'Keynesian'
  | 'Monetarist'
  | 'Austrian'
  | 'New Keynesian'
  | 'Behavioral'
  | 'Game Theory'
  | 'Development'
  | 'Empirical'
  | 'Undecided';
export type AccentInk = 'olive' | 'ochre' | 'oxblood' | 'slate';
export type SocialPlatformKey = 'discord' | 'x' | 'github' | 'website';

export interface ProfileSocialLink {
  platform: SocialPlatformKey;
  value: string;
}

export type PinnedItemInput =
  | { type: 'problem'; id: string; note: string }
  | { type: 'contest_result'; contest_id: string; note: string };

export type ResolvedPinnedItem =
  | {
      type: 'problem';
      id: string;
      code: string;
      title_id: string;
      title_en: string;
      domain: EconomicsDomain | string;
      rating: number;
      relation: 'authored' | 'solved';
      note: string;
    }
  | {
      type: 'contest_result';
      contest_id: string;
      slug: string;
      title_id: string;
      title_en: string;
      rank: number | null;
      score: number;
      participant_count: number;
      note: string;
    };

export interface ProfilePinsResponse {
  is_fallback: boolean;
  items: ResolvedPinnedItem[];
}

export interface ProfileAuthoredItem {
  id: string;
  code: string;
  title_id: string;
  title_en: string;
  domain: EconomicsDomain | string;
  type: ProblemFormat | string;
  question_format: QuestionFormat | string;
  rating: number;
  is_official: boolean;
  solved_count: number;
  created_at: string;
}

export interface ProfileSolvedItem {
  problem_id: string;
  code: string;
  title_id: string;
  title_en: string;
  domain: EconomicsDomain | string;
  question_format: QuestionFormat | string;
  rating: number;
  solved_at: string;
  is_first_try: boolean;
  correct_count: number | null;
  total_count: number | null;
  score_ratio: number | null;
}

export interface ProfileMilestoneItem {
  event_type: 'published_problem' | 'first_rated_attempt' | 'solved_threshold' | 'contest_completed';
  ref_id: string | null;
  ref_code: string;
  title_id: string;
  title_en: string;
  numeric_value: number | null;
  secondary_value: number | null;
  occurred_at: string;
}

export interface Profile {
  id: string;
  email: string | null;
  full_name: string | null;
  display_name?: string | null;
  bio?: string | null;
  avatar_url: string | null;
  handle: string | null;
  school: string | null;
  school_name?: string | null;
  school_name_normalized?: string | null;
  province: string | null;
  rating: number;
  max_rating: number;
  casual_elo?: number;
  competitive_rated_count?: number;
  casual_rated_count?: number;
  region_updated_at?: string | null;
  daily_streak?: number;
  best_daily_streak?: number;
  last_daily_date?: string | null;
  role: UserRole;
  onboarded: boolean;
  created_at?: string;
  track?: ProfileTrack | null;
  track_goal?: string | null;
  school_of_thought?: SchoolOfThought | null;
  favorite_quote?: string | null;
  quote_author?: string | null;
  accent_ink?: AccentInk | null;
  social_links?: ProfileSocialLink[] | null;
  pinned_items?: PinnedItemInput[] | null;
  show_activity_grid?: boolean | null;
}

export interface PublicProfile {
  id: string;
  handle: string;
  display_name?: string | null;
  bio?: string | null;
  avatar_url: string | null;
  school: string | null;
  school_name?: string | null;
  school_name_normalized?: string | null;
  province: string | null;
  rating: number;
  max_rating: number;
  casual_elo?: number;
  competitive_rated_count?: number;
  casual_rated_count?: number;
  daily_streak?: number;
  best_daily_streak?: number;
  last_daily_date?: string | null;
  role: UserRole;
  created_at: string;
  track?: ProfileTrack | null;
  track_goal?: string | null;
  school_of_thought?: SchoolOfThought | null;
  favorite_quote?: string | null;
  quote_author?: string | null;
  accent_ink?: AccentInk | null;
  social_links?: ProfileSocialLink[] | null;
  pinned_items?: PinnedItemInput[] | null;
  show_activity_grid?: boolean | null;
}

export interface ProvinceLeaderboardRow {
  province: string;
  active_members: number;
  school_count: number;
  top5_avg_rating: number;
  composite_score: number;
  top_member_handle: string | null;
  top_member_rating: number | null;
}

export interface SchoolLeaderboardRow {
  school_name: string;
  school_name_normalized: string;
  province: string | null;
  active_members: number;
  top5_avg_rating: number;
  composite_score: number;
  top_member_handle: string | null;
  top_member_rating: number | null;
}

export type SubmissionStatus = 'solved' | 'partial' | 'incorrect' | 'attempted' | 'pending_review';
export type PeerReviewStatus = 'none' | 'open' | 'reviewed' | 'closed';

export interface DailyAuthorQuota {
  used: number;
  limit: number;
  remaining: number;
  is_exempt: boolean;
  resets_at_utc: string;
}

export interface Problem {
  id: string;
  code: string;
  author_id: string;
  domain: EconomicsDomain;
  tags: string[];
  format: ProblemFormat;
  question_format?: QuestionFormat;
  format_payload?: unknown;
  essay_parts?: EssaySubQuestionPublic[] | null;
  osn_level: OsnLevel;
  rating: number;
  rated_attempt_count?: number;
  points: number;
  suggested_minutes: number;
  source: string | null;
  statements: { id?: LocalizedStatement; en?: LocalizedStatement };
  editorials: { id?: string; en?: string };
  public_spec: PublicSpec;
  status: ProblemStatus;
  is_official?: boolean;
  is_contest_only?: boolean;
  is_released?: boolean;
  is_released_to_archive?: boolean;
  released_from_contest_id?: string | null;
  released_at?: string | null;
  released_tier?: 'official' | 'community' | null;
  problem_source?: ProblemSource;
  visibility?: ProblemVisibility;
  contest_id?: string | null;
  diagram_config?: unknown;
  statement_diagram_config?: unknown;
  hint_id?: string | null;
  hint_en?: string | null;
  numeric_tolerance?: number | null;
  like_count?: number;
  dislike_count?: number;
  removed_reason?: string | null;
  is_locked?: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProblemBookmark {
  user_id: string;
  problem_id: string;
  created_at: string;
}

export interface ProblemStat {
  problem_id: string;
  attempts: number;
  solved: number;
}

export interface JournalLineInput {
  accountCode: string;
  side: 'D' | 'C';
  amount: number;
}

export type SubmissionPayload =
  | { format: 'MCQ'; selectedOptionIds: string[]; bsSequence?: string }
  | { format: 'NUMERIC'; rawValue: string }
  | { format: 'JOURNAL'; lines: JournalLineInput[] }
  | { format: 'ESSAY'; responses: Record<string, string> };

export interface SubmissionRow {
  id: string;
  user_id: string;
  problem_id: string;
  format: ProblemFormat;
  verdict: 'AC' | 'WA' | 'PR';
  score: number;
  max_score: number;
  score_pct?: number | null;
  correct_count?: number | null;
  total_count?: number | null;
  score_ratio?: number | null;
  statement_results?: boolean[] | null;
  is_correct?: boolean | null;
  status?: SubmissionStatus;
  peer_review_status?: PeerReviewStatus;
  rating_applied?: boolean;
  diagnostic: string;
  payload: SubmissionPayload;
  essay_answers?: EssayPartAnswersMap | null;
  ai_review?: EssayReviewPayload | null;
  ai_reviewed_at?: string | null;
  contest_id: string | null;
  room_code: string | null;
  attempt_number?: number;
  is_rated?: boolean;
  rating_track?: RatingTrack;
  rating_before?: number | null;
  rating_after?: number | null;
  rating_delta?: number;
  unrated_reason?: UnratedReason | string | null;
  created_at: string;
}

export interface PublicSubmission {
  id: string;
  user_id: string;
  problem_id: string;
  problem_code: string;
  domain: EconomicsDomain;
  format: ProblemFormat;
  verdict: 'AC' | 'WA' | 'PR';
  score: number;
  max_score: number;
  score_pct?: number | null;
  correct_count?: number | null;
  total_count?: number | null;
  score_ratio?: number | null;
  statement_results?: boolean[] | null;
  is_correct?: boolean | null;
  status?: SubmissionStatus;
  peer_review_status?: PeerReviewStatus;
  rating_applied?: boolean;
  contest_id: string | null;
  created_at: string;
  problem_rating?: number;
  is_rated?: boolean;
  rating_track?: RatingTrack;
  rating_delta?: number;
  unrated_reason?: UnratedReason | string | null;
  attempt_number?: number;
  rating_before?: number | null;
  rating_after?: number | null;
}

export interface UnlockedEditorialPayload {
  locked?: boolean;
  unlocked: boolean;
  has_attempted?: boolean;
  is_author_or_admin_preview?: boolean;
  access_reason?: 'attempted' | 'author' | 'admin' | null;
  editorial_id?: string | null;
  editorial_en?: string | null;
  editorials: { id?: string; en?: string } | null;
  diagram_config: unknown;
  model_answer_id?: string | null;
  model_answer_en?: string | null;
  essay_part_keys?: EssaySubQuestionKey[] | null;
}

export interface ProblemStakesInfo {
  authenticated: boolean;
  is_rated: boolean;
  rating_track: RatingTrack;
  attempt_number: number;
  user_rating: number;
  win_delta: number;
  loss_delta: number;
  k_used?: number;
  is_provisional?: boolean;
  unrated_reason: UnratedReason | string | null;
  author_daily_used?: number;
}

export interface ContestProblemSlot {
  label: string;
  problem_code: string;
  problem_id?: string;
  points: number;
}

export type ContestScheduleMode = 'synchronized' | 'open_window';
export type ContestFinishReason = 'manual' | 'timeout' | 'tab_violation';

export interface Contest {
  id: string;
  slug: string;
  title_id: string;
  title_en: string;
  description_id: string;
  description_en: string;
  osn_level: OsnLevel;
  starts_at: string;
  duration_minutes: number;
  ends_at: string;
  schedule_mode?: ContestScheduleMode;
  tab_lock_enabled?: boolean;
  max_tab_violations?: number;
  show_results_after_finish?: boolean;
  problems_released?: boolean;
  rated: boolean;
  finalized: boolean;
  is_formal?: boolean;
  problems: ContestProblemSlot[];
  created_by: string | null;
  created_at: string;
}

export interface ContestParticipant {
  contest_id: string;
  user_id: string;
  registered_at: string;
  started_at: string | null;
  finished_at: string | null;
  finish_reason: ContestFinishReason | null;
  tab_switch_count: number;
  total_score: number;
  penalty_minutes: number;
  normalized_score?: number | null;
  correct_count?: number;
  wrong_count?: number;
  partial_count?: number;
  unanswered_count?: number;
  duration_seconds?: number | null;
  elo_before?: number | null;
  elo_after?: number | null;
  elo_delta?: number | null;
  elo_breakdown?: EloBreakdown | null;
  elo_status?: ContestEloStatus;
  elo_finalized_at?: string | null;
  flagged_question_ids?: string[] | null;
  question_timings?: Record<string, number> | null;
}

export interface ContestSavedAnswer {
  problem_id: string;
  problem_label: string;
  answer_text: string;
  essay_answers?: EssayPartAnswersMap | null;
  updated_at: string;
}

export interface ContestReviewItem {
  question_number?: number;
  submission_id?: string | null;
  problem_id: string;
  problem_code?: string;
  problem_label: string;
  domain?: EconomicsDomain | null;
  format?: ProblemFormat;
  question_format?: QuestionFormat;
  rating?: number | null;
  statements?: { id?: LocalizedStatement; en?: LocalizedStatement } | null;
  public_spec?: PublicSpec | null;
  format_payload?: unknown;
  essay_parts?: EssaySubQuestionPublic[] | null;
  statement_diagram_config?: unknown;
  weight?: number;
  max_normalized_points?: number;
  earned_normalized_points?: number;
  status?: ContestQuestionVerdictStatus;
  is_flagged?: boolean;
  answer_text: string | null;
  essay_answers?: EssayPartAnswersMap | null;
  ai_review?: EssayReviewPayload | null;
  ai_reviewed_at?: string | null;
  is_correct: boolean | null;
  score: number;
  max_score: number;
  correct_count?: number | null;
  total_count?: number | null;
  score_ratio?: number | null;
  statement_results?: boolean[] | null;
  correct_option: string | null;
  editorial_id: string;
  editorial_en: string;
  essay_part_keys?: EssaySubQuestionKey[] | null;
}

export interface ContestStandingRow {
  user_id: string;
  handle: string;
  display_name: string | null;
  school_name: string | null;
  normalized_score: number | null;
  total_score: number;
  correct_count: number;
  wrong_count: number;
  partial_count: number;
  unanswered_count: number;
  duration_seconds: number | null;
  started_at: string | null;
  finished_at: string | null;
  elo_before: number | null;
  elo_after: number | null;
  elo_delta: number | null;
  elo_status: ContestEloStatus | null;
  tab_switch_count?: number | null;
  finish_reason?: ContestFinishReason | null;
}

export interface ContestStateResponse {
  found: boolean;
  server_now: string;
  deadline_at: string | null;
  participant: ContestParticipant | null;
  saved_answers: ContestSavedAnswer[];
  review: ContestReviewItem[] | null;
  review_locked_reason?:
    | 'contest_still_running'
    | 'hidden_by_host'
    | 'not_completed'
    | 'synchronized_active_lock'
    | null;
  standings?: ContestStandingRow[];
  host_proctor_summary: Array<{
    user_id: string;
    started_at: string | null;
    finished_at: string | null;
    finish_reason: ContestFinishReason | null;
    tab_switch_count: number;
    total_score: number;
    normalized_score?: number | null;
    correct_count?: number;
    wrong_count?: number;
    partial_count?: number;
    unanswered_count?: number;
    duration_seconds?: number | null;
    penalty_minutes: number;
    elo_before?: number | null;
    elo_after?: number | null;
    elo_delta?: number | null;
    elo_status?: ContestEloStatus | null;
  }> | null;
}

export interface ContestSolve {
  contest_id: string;
  user_id: string;
  label: string;
  solved: boolean;
  attempts: number;
  score: number;
  solved_minute: number | null;
}

export interface ArenaMatchPlayerSummary {
  user_id: string;
  handle: string | null;
  score: number;
  elo_before: number;
  elo_after: number;
  delta: number;
  abandoned: boolean;
}

export interface ArenaMatchSummary {
  finalized: boolean;
  is_rated: boolean;
  unrated_reason: string | null;
  is_draw?: boolean;
  is_forfeit?: boolean;
  winner_id?: string | null;
  forfeited_by?: string | null;
  players?: ArenaMatchPlayerSummary[];
}

export interface ArenaRoom {
  id: string;
  code: string;
  title: string;
  host_id: string;
  is_public: boolean;
  is_private?: boolean;
  mode: 'lockout' | 'speed_race';
  domain_filter: string;
  rating_min: number;
  rating_max: number;
  duration_minutes: number;
  language: UiLanguage;
  status: 'waiting' | 'in_progress' | 'finished';
  rated_finalized?: boolean;
  winner_id?: string | null;
  forfeited_by?: string | null;
  match_summary?: ArenaMatchSummary | null;
  started_at: string | null;
  ends_at: string | null;
  created_at: string;
}

export interface ArenaPlayer {
  room_id: string;
  user_id: string;
  ready: boolean;
  abandoned?: boolean;
  abandoned_at?: string | null;
  last_seen_at?: string | null;
  joined_at: string;
}

export interface ArenaSlot {
  room_id: string;
  label: string;
  problem_id: string;
  points: number;
  locked_by: string | null;
  locked_at: string | null;
}

export interface ArenaSolve {
  room_id: string;
  user_id: string;
  label: string;
}

export interface ArenaEvent {
  id: string;
  room_id: string;
  user_id: string | null;
  kind: string;
  message_id: string;
  message_en: string;
  created_at: string;
}

export interface ArenaChatMessage {
  id: string;
  room_id: string;
  user_id: string;
  body: string;
  created_at: string;
}

export type AnnouncementCategory = 'general' | 'update' | 'contest' | 'maintenance' | 'community';
export type AnnouncementTone = 'default' | 'olive' | 'brass' | 'oxblood';

export interface AnnouncementAuthorSummary {
  id: string;
  handle: string | null;
  display_name: string | null;
  avatar_url: string | null;
  accent_ink: AccentInk | null;
}

export interface Announcement {
  id: string;
  author_id: string | null;
  title: string;
  body: string | null;
  title_id?: string | null;
  body_id?: string | null;
  category: AnnouncementCategory;
  accent_tone: AnnouncementTone;
  is_pinned: boolean;
  pinned?: boolean;
  cta_label?: string | null;
  cta_url?: string | null;
  expires_at?: string | null;
  created_at: string;
  updated_at?: string;
  author?: AnnouncementAuthorSummary | null;
}

export interface RatingHistoryRow {
  id: string;
  user_id: string;
  contest_id: string | null;
  contest_title: string;
  rank: number;
  old_rating: number;
  new_rating: number;
  created_at: string;
}

export interface ProblemReview {
  id: string;
  problem_id: string;
  reviewer_id: string;
  decision: 'comment' | 'request_revisions' | 'approve';
  note: string;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Peak Trillion Daily Minigame Types
// ---------------------------------------------------------------------------
export type DailyTierPoints = 0 | 10 | 15 | 30 | 60 | 85 | 100;
export type DailyPositiveTier = 10 | 15 | 30 | 60 | 85 | 100;
export type PeakTrillionDomain = EconomicsDomain;

export interface DailyPromptPublic {
  index: number; // 0..6
  promptEn: string;
  promptId: string;
  domain: PeakTrillionDomain;
  hintEn: string;
  hintId: string;
  isFiniteSet?: boolean;
  estimatedTotalAnswers?: number;
}

export interface DailyAnswerEntry {
  canonical: string;
  aliases: string[];
  tier: DailyPositiveTier;
  /** Legacy optional fields kept strictly for backwards compatibility with older saved editions. */
  noteEn?: string;
  noteId?: string;
}

export interface DailyAnswerBankPrompt {
  index: number; // 0..6
  answers: DailyAnswerEntry[];
  sampleTopAnswers: string[];
}

export interface DailyTierGroup {
  tier: DailyPositiveTier;
  entries: DailyAnswerEntry[];
}

export interface DailyPuzzlePublic {
  id: string;
  puzzle_date: string;
  puzzle_number: number;
  theme_en: string;
  theme_id: string;
  subtitle_en: string | null;
  subtitle_id: string | null;
  prompts: DailyPromptPublic[];
  source: 'ai' | 'curated' | 'admin';
}

export interface DailyRoundResult {
  index: number;
  answerText: string;
  matchedCanonical: string | null;
  wasAutocorrected?: boolean;
  tier: DailyTierPoints;
  points: number;
  /** The round's sole signature One in a Trillion (+100) answer, revealed once the round resolves. */
  oneInATrillionAnswer?: string | null;
  /** Legacy optional fields ignored by current UI; preserved for older saved runs. */
  noteEn?: string;
  noteId?: string;
  timeMs: number;
  wrongAttempts?: number;
  timedOut?: boolean;
  skipped?: boolean;
  arbiterUsed?: boolean;
}

export interface DailyRunRow {
  id: string;
  puzzle_id: string;
  user_id: string;
  current_round: number;
  round_started_at: string | null;
  rounds_data: DailyRoundResult[];
  total_score: number;
  completed: boolean;
  completed_at: string | null;
}

export interface DailyLeaderboardEntry {
  puzzle_id: string;
  puzzle_date: string;
  puzzle_number: number;
  user_id: string;
  handle: string;
  avatar_url: string | null;
  rating: number;
  daily_streak: number;
  total_score: number;
  completed_at: string;
}
