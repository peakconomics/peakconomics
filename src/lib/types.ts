export type UiLanguage = 'id' | 'en';

export type EconomicsDomain =
  | 'microeconomics'
  | 'macroeconomics'
  | 'accounting'
  | 'international'
  | 'financial_literacy'
  | 'mathematical_economics';

export type ProblemFormat = 'MCQ' | 'NUMERIC' | 'JOURNAL' | 'ESSAY';
export type OsnLevel = 'OSN-K' | 'OSN-P' | 'OSN-N' | 'IEO';
export type Verdict = 'AC' | 'WA' | 'PR' | 'UNSOLVED';
export type UserRole = 'user' | 'student' | 'setter' | 'member' | 'reviewer' | 'admin';
export type ProblemStatus = 'draft' | 'in_review' | 'revision_requested' | 'published';
export type ProblemSource = 'official' | 'community';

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
}

/** Full (secret) answer key — stored in `problem_keys`, never sent to solvers. */
export type AnswerKey =
  | { format: 'MCQ'; multiSelect: boolean; options: McqOption[]; correctOptionIds: string[] }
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
  role: UserRole;
  onboarded: boolean;
  created_at?: string;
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
  role: UserRole;
  created_at: string;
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

export interface Problem {
  id: string;
  code: string;
  author_id: string;
  domain: EconomicsDomain;
  tags: string[];
  format: ProblemFormat;
  osn_level: OsnLevel;
  rating: number;
  points: number;
  suggested_minutes: number;
  source: string | null;
  statements: { id?: LocalizedStatement; en?: LocalizedStatement };
  editorials: { id?: string; en?: string };
  public_spec: PublicSpec;
  status: ProblemStatus;
  problem_source?: ProblemSource;
  diagram_config?: unknown;
  created_at: string;
  updated_at: string;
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
  | { format: 'MCQ'; selectedOptionIds: string[] }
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
  diagnostic: string;
  payload: SubmissionPayload;
  contest_id: string | null;
  room_code: string | null;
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
  contest_id: string | null;
  created_at: string;
  problem_rating?: number;
}

export interface ContestProblemSlot {
  label: string;
  problem_code: string;
  points: number;
}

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
  rated: boolean;
  finalized: boolean;
  is_formal?: boolean;
  problems: ContestProblemSlot[];
  created_by: string | null;
  created_at: string;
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

export interface ArenaRoom {
  id: string;
  code: string;
  title: string;
  host_id: string;
  is_public: boolean;
  mode: 'lockout' | 'speed_race';
  domain_filter: string;
  rating_min: number;
  rating_max: number;
  duration_minutes: number;
  language: UiLanguage;
  status: 'waiting' | 'in_progress' | 'finished';
  started_at: string | null;
  ends_at: string | null;
  created_at: string;
}

export interface ArenaPlayer {
  room_id: string;
  user_id: string;
  ready: boolean;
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

export interface Announcement {
  id: string;
  author_id: string;
  title: string;
  body: string;
  pinned: boolean;
  created_at: string;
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
