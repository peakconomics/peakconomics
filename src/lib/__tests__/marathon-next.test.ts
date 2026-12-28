import { describe, expect, it } from 'vitest';
import {
  createDefaultMarathonSession,
  pickNextProblem,
  type MarathonCandidate,
  type MarathonSessionState,
} from '@/lib/marathon-next';

const SAMPLE_CATALOG: MarathonCandidate[] = [
  { id: 'p-1050', code: 'PKC-1050', domain: 'microeconomics', rating: 1050, question_format: 'standard', author_id: 'other' },
  { id: 'p-1120-macro', code: 'PKC-1120', domain: 'macroeconomics', rating: 1120, question_format: 'standard', author_id: 'other' },
  { id: 'p-1130-micro', code: 'PKC-1130', domain: 'microeconomics', rating: 1130, question_format: 'sebab_akibat', author_id: 'other' },
  { id: 'p-1210', code: 'PKC-1210', domain: 'microeconomics', rating: 1210, question_format: 'kompleks_bs', author_id: 'other' },
  { id: 'p-1280', code: 'PKO-1280', domain: 'international', rating: 1280, question_format: 'sebab_akibat', author_id: 'other' },
  { id: 'p-1370', code: 'PKO-1370', domain: 'macroeconomics', rating: 1370, question_format: 'kompleks_1234', author_id: 'other' },
  { id: 'p-1480', code: 'PKO-1480', domain: 'financial_literacy', rating: 1480, question_format: 'standard', author_id: 'other' },
  // Hard-excluded entries
  { id: 'p-cnt', code: 'CNT-9001', domain: 'microeconomics', rating: 1290, question_format: 'standard', author_id: 'other' },
  { id: 'p-contest-only', code: 'PKC-9002', domain: 'microeconomics', rating: 1290, is_contest_only: true, author_id: 'other' },
  { id: 'p-self', code: 'PKC-9003', domain: 'microeconomics', rating: 1290, author_id: 'me-user' },
  { id: 'p-solved', code: 'PKC-9004', domain: 'microeconomics', rating: 1290, author_id: 'other' },
  { id: 'p-skipped', code: 'PKC-9005', domain: 'microeconomics', rating: 1290, author_id: 'other' },
];

describe('marathon-next — pickNextProblem', () => {
  it('enforces hard exclusion of CNT-, is_contest_only, current, solved, skipped, and self-authored problems', () => {
    const session: MarathonSessionState = {
      ...createDefaultMarathonSession(),
      currentStreak: 1,
      skippedIds: ['p-skipped'],
      mode: 'adaptive',
    };

    const pick = pickNextProblem({
      catalog: SAMPLE_CATALOG,
      currentProblemId: 'p-1210',
      currentProblemRating: 1210,
      currentDomain: 'microeconomics',
      currentFormat: 'standard',
      userId: 'me-user',
      userCasualRating: 1200,
      lastOutcome: 'correct',
      session,
      solvedIds: ['p-solved'],
    });

    expect(pick).not.toBeNull();
    expect(pick!.problem.id).toBe('p-1280');
    expect(['p-cnt', 'p-contest-only', 'p-self', 'p-solved', 'p-skipped', 'p-1210']).not.toContain(
      pick!.problem.id
    );
  });

  it('selects step-up window [base+40, base+140] for streak 1..2 and stretch [base+100, base+220] for streak >= 3', () => {
    const streak1 = pickNextProblem({
      catalog: SAMPLE_CATALOG,
      currentProblemId: 'p-1210',
      currentProblemRating: 1210,
      currentDomain: 'microeconomics',
      userCasualRating: 1200,
      lastOutcome: 'correct',
      session: { ...createDefaultMarathonSession(), currentStreak: 2 },
      solvedIds: [],
    });
    expect(streak1?.problem.rating).toBeGreaterThanOrEqual(1240);
    expect(streak1?.problem.rating).toBeLessThanOrEqual(1340);
    expect(streak1?.reason).toBe('step_up');

    const streak3 = pickNextProblem({
      catalog: SAMPLE_CATALOG,
      currentProblemId: 'p-1210',
      currentProblemRating: 1210,
      currentDomain: 'microeconomics',
      userCasualRating: 1200,
      lastOutcome: 'correct',
      session: { ...createDefaultMarathonSession(), currentStreak: 3 },
      solvedIds: [],
    });
    expect(streak3?.problem.rating).toBeGreaterThanOrEqual(1300);
    expect(streak3?.problem.rating).toBeLessThanOrEqual(1420);
    expect(streak3?.reason).toBe('stretch');
  });

  it('handles partial consolidation and incorrect recovery biased toward strongDomains', () => {
    const partialPick = pickNextProblem({
      catalog: SAMPLE_CATALOG,
      currentProblemId: 'p-1280',
      currentProblemRating: 1280,
      currentDomain: 'microeconomics',
      userCasualRating: 1200,
      lastOutcome: 'partial',
      session: createDefaultMarathonSession(),
      solvedIds: [],
    });
    expect(partialPick?.problem.id).toBe('p-1210');

    const recoveryPick = pickNextProblem({
      catalog: SAMPLE_CATALOG,
      currentProblemId: 'p-1280',
      currentProblemRating: 1280,
      currentDomain: 'international',
      userCasualRating: 1200,
      lastOutcome: 'incorrect',
      session: createDefaultMarathonSession(),
      solvedIds: [],
      strongDomains: ['microeconomics'],
    });
    expect(recoveryPick?.problem.id).toBe('p-1130-micro');
    expect(recoveryPick?.reason).toBe('strong_domain');
  });

  it('supports harder, easier, same_domain modes, guest cold-start (base=1200), empty window & exhausted pool fallbacks', () => {
    const harder = pickNextProblem({
      catalog: SAMPLE_CATALOG,
      currentProblemId: 'p-1280',
      currentProblemRating: 1280,
      currentDomain: 'international',
      userCasualRating: null, // cold-start defaults to 1200
      lastOutcome: 'correct',
      session: { ...createDefaultMarathonSession(), mode: 'harder' },
      solvedIds: [],
    });
    expect(harder?.problem.rating).toBeGreaterThanOrEqual(1340);

    const easier = pickNextProblem({
      catalog: SAMPLE_CATALOG,
      currentProblemId: 'p-1280',
      currentProblemRating: 1280,
      currentDomain: 'international',
      userCasualRating: 1200,
      lastOutcome: 'correct',
      session: { ...createDefaultMarathonSession(), mode: 'easier' },
      solvedIds: [],
    });
    expect(easier?.problem.rating).toBeLessThanOrEqual(1220);

    const sameDomain = pickNextProblem({
      catalog: SAMPLE_CATALOG,
      currentProblemId: 'p-1130-micro',
      currentProblemRating: 1130,
      currentDomain: 'microeconomics',
      userCasualRating: 1200,
      lastOutcome: 'correct',
      session: { ...createDefaultMarathonSession(), mode: 'same_domain' },
      solvedIds: [],
    });
    expect(sameDomain?.problem.domain).toBe('microeconomics');
    expect(sameDomain?.problem.id).toBe('p-1210');

    // Empty strict window falls back to nearest eligible unsolved problem
    const fallbackNearest = pickNextProblem({
      catalog: [{ id: 'only-one', code: 'PKC-1800', domain: 'macroeconomics', rating: 1800 }],
      currentProblemId: 'curr',
      currentProblemRating: 1200,
      currentDomain: 'microeconomics',
      userCasualRating: 1200,
      lastOutcome: 'incorrect',
      session: createDefaultMarathonSession(),
      solvedIds: [],
    });
    expect(fallbackNearest?.problem.id).toBe('only-one');

    // Exhausted unsolved pool falls back to cached Mistake Notebook item, then null when none
    const mistakeFallback = pickNextProblem({
      catalog: [{ id: 'm1', code: 'PKC-1250', domain: 'macroeconomics', rating: 1250 }],
      currentProblemId: 'curr',
      currentProblemRating: 1200,
      currentDomain: 'microeconomics',
      userCasualRating: 1200,
      lastOutcome: 'correct',
      session: createDefaultMarathonSession(),
      solvedIds: ['m1'],
      mistakeIds: ['m1'],
    });
    expect(mistakeFallback?.problem.id).toBe('m1');
    expect(mistakeFallback?.isMistakeFallback).toBe(true);

    const completelyDone = pickNextProblem({
      catalog: [{ id: 'm1', code: 'PKC-1250', domain: 'macroeconomics', rating: 1250 }],
      currentProblemId: 'curr',
      currentProblemRating: 1200,
      currentDomain: 'microeconomics',
      userCasualRating: 1200,
      lastOutcome: 'correct',
      session: createDefaultMarathonSession(),
      solvedIds: ['m1'],
      mistakeIds: [],
    });
    expect(completelyDone).toBeNull();
  });
});
