import { describe, expect, it } from 'vitest';
import { evaluateEssayPass, validatePeerReviewInput } from '@/lib/essay-types';
import { isOfficialProblem, normalizeProblemRow } from '@/lib/problems-api';

describe('Official vs Community classification (`is_official`)', () => {
  it('uses canonical `is_official` boolean and synchronizes `problem_source` during normalization', () => {
    const officialRow = normalizeProblemRow({
      id: 'p1',
      code: 'PKO-7607',
      author_id: 'admin-1',
      domain: 'microeconomics',
      format: 'ESSAY',
      is_official: true,
      problem_source: 'community', // even if stale secondary column existed, `is_official` is canonical
      status: 'published',
    });
    expect(officialRow.is_official).toBe(true);
    expect(officialRow.problem_source).toBe('official');
    expect(isOfficialProblem(officialRow)).toBe(true);

    const communityRow = normalizeProblemRow({
      id: 'p2',
      code: 'PKC-2025',
      author_id: 'user-1',
      domain: 'macroeconomics',
      format: 'MCQ',
      is_official: false,
      problem_source: 'community',
      status: 'published',
    });
    expect(communityRow.is_official).toBe(false);
    expect(communityRow.problem_source).toBe('community');
    expect(isOfficialProblem(communityRow)).toBe(false);
  });

  it('falls back cleanly to `problem_source` for pre-migration-016 rows lacking `is_official`', () => {
    const legacyOfficial = normalizeProblemRow({
      id: 'p3',
      code: 'PKO-1001',
      problem_source: 'official',
      format: 'MCQ',
    });
    expect(legacyOfficial.is_official).toBe(true);
    expect(isOfficialProblem({ problem_source: 'official' })).toBe(true);
    expect(isOfficialProblem({ problem_source: 'community' })).toBe(false);
  });
});

describe('Essay 60% passing threshold (`evaluateEssayPass`)', () => {
  it('marks scores >= 60% as solved and < 60% as attempted', () => {
    expect(evaluateEssayPass(60, 100)).toEqual({ scorePct: 60, passed: true, status: 'solved' });
    expect(evaluateEssayPass(84, 100)).toEqual({ scorePct: 84, passed: true, status: 'solved' });
    expect(evaluateEssayPass(59.9, 100)).toEqual({
      scorePct: 59.9,
      passed: false,
      status: 'attempted',
    });
    expect(evaluateEssayPass(0, 100)).toEqual({ scorePct: 0, passed: false, status: 'attempted' });
    expect(evaluateEssayPass(12, 20)).toEqual({ scorePct: 60, passed: true, status: 'solved' });
    expect(evaluateEssayPass(11, 20)).toEqual({ scorePct: 55, passed: false, status: 'attempted' });
  });
});

describe('Peer review rubric & feedback validation (`validatePeerReviewInput`)', () => {
  it('validates score bounds, computes exact totals, and enforces >= 10 non-whitespace chars', () => {
    const ok = validatePeerReviewInput(
      [
        { criterion_id: 'c1', criterion_title: 'Concept', awarded_points: 35, max_points: 50 },
        { criterion_id: 'c2', criterion_title: 'Graph', awarded_points: 40, max_points: 50 },
      ],
      'Clear supply shift reasoning and accurate welfare calculation.'
    );
    expect(ok).toEqual({ valid: true, totalScore: 75, maxScore: 100, error: null });

    const shortFeedback = validatePeerReviewInput(
      [{ criterion_id: 'c1', criterion_title: 'Concept', awarded_points: 40, max_points: 50 }],
      '   too short  '
    );
    expect(shortFeedback.valid).toBe(false);
    expect(shortFeedback.error).toBe('FEEDBACK_TOO_SHORT');

    const outOfRange = validatePeerReviewInput(
      [{ criterion_id: 'c1', criterion_title: 'Concept', awarded_points: 55, max_points: 50 }],
      'Detailed economic feedback referencing the rubric criteria.'
    );
    expect(outOfRange.valid).toBe(false);
    expect(outOfRange.error).toBe('SCORE_OUT_OF_RANGE');
  });
});
