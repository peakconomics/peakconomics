'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import { evaluateSubmission, GradingResult } from '@/lib/grading/engine';
import { pick, resolveProblemContent, t } from '@/lib/i18n/dictionary';
import { AnswerKey, Problem, SubmissionPayload, SubmissionRow, UiLanguage } from '@/lib/types';
import { VerdictPill } from '@/components/ui/StatusBadge';
import { McqSolver } from './McqSolver';
import { NumericSolver } from './NumericSolver';
import { JournalSolver } from './JournalSolver';
import { EssaySolver } from './EssaySolver';

interface SolverPaneProps {
  problem: Problem;
  statementLang: UiLanguage;
  contestId?: string;
  roomCode?: string;
  /** Optional: when reviewing a draft in Setter Review, pass the secret answerKey to test-solve locally without creating a DB submission. */
  localPreviewKey?: AnswerKey;
  latestEssaySubmission?: SubmissionRow | null;
  onSubmitted?: (result: GradingResult, submission: SubmissionRow | null) => void;
}

export function SolverPane({
  problem,
  statementLang,
  contestId,
  roomCode,
  localPreviewKey,
  latestEssaySubmission,
  onSubmitted,
}: SolverPaneProps) {
  const { status, uiLang } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<GradingResult | null>(null);
  const [lastSub, setLastSub] = useState<SubmissionRow | null>(null);

  const resolved = resolveProblemContent(problem, statementLang);

  const handlePayload = async (payload: SubmissionPayload) => {
    setError(null);
    if (localPreviewKey) {
      const result = evaluateSubmission(localPreviewKey, problem.points, payload);
      setLastResult(result);
      onSubmitted?.(result, null);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/submissions/grade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          problemId: problem.id,
          payload,
          contestId: contestId || null,
          roomCode: roomCode || null,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        result?: GradingResult;
        submission?: SubmissionRow | null;
      };
      if (!res.ok || json.error || !json.result) {
        setError(json.error || t(uiLang, 'error_generic'));
        return;
      }
      setLastResult(json.result);
      if (json.submission) setLastSub(json.submission);
      onSubmitted?.(json.result, json.submission ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t(uiLang, 'error_generic'));
    } finally {
      setSubmitting(false);
    }
  };

  if (!localPreviewKey && status !== 'authed') {
    return (
      <div className="empty">
        <p>{pick(uiLang, 'Masuk dengan Google untuk mengirimkan jawaban.', 'Log in with Google to submit solutions.')}</p>
        <div className="mt-3 flex justify-center">
          <Link href="/login" className="btn">
            {t(uiLang, 'login')}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between border-b border-line pb-2 text-xs text-muted">
        <span className="mono font-semibold text-fg">
          {problem.format} · {problem.points} pts
        </span>
        <span>
          {problem.format === 'ESSAY'
            ? pick(uiLang, 'Rubrik Resmi & Peer Review', 'Official Rubric & Peer Review')
            : pick(uiLang, 'Penilaian Server Otomatis', 'Server Auto-Graded')}
        </span>
      </div>

      {error && (
        <div className="rounded-md border border-wa/40 bg-wa/10 px-3 py-2 text-xs text-wa">{error}</div>
      )}

      {lastResult && (
        <div
          className={`rounded-md border px-3 py-2.5 text-xs ${
            lastResult.validationError
              ? 'border-pr/40 bg-pr/10'
              : lastResult.verdict === 'AC'
                ? 'border-ac/40 bg-ac/10'
                : lastResult.verdict === 'PR'
                  ? 'border-pr/40 bg-pr/10'
                  : 'border-wa/40 bg-wa/10'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <VerdictPill verdict={lastResult.verdict} />
            {!lastResult.validationError && (
              <span className="mono font-semibold text-fg">
                {lastResult.score} / {lastResult.maxScore}
              </span>
            )}
          </div>
          <p className="mt-1.5 text-fg">{lastResult.validationError ?? lastResult.diagnostic}</p>
        </div>
      )}

      {problem.public_spec.format === 'MCQ' && (
        <McqSolver
          spec={problem.public_spec}
          statementLang={resolved.langUsed}
          uiLang={uiLang}
          submitting={submitting}
          onSubmit={(selectedOptionIds) => void handlePayload({ format: 'MCQ', selectedOptionIds })}
        />
      )}

      {problem.public_spec.format === 'NUMERIC' && (
        <NumericSolver
          spec={problem.public_spec}
          uiLang={uiLang}
          submitting={submitting}
          onSubmit={(rawValue) => void handlePayload({ format: 'NUMERIC', rawValue })}
        />
      )}

      {problem.public_spec.format === 'JOURNAL' && (
        <JournalSolver
          uiLang={uiLang}
          submitting={submitting}
          onSubmit={(lines) => void handlePayload({ format: 'JOURNAL', lines })}
        />
      )}

      {problem.public_spec.format === 'ESSAY' && (
        <EssaySolver
          spec={problem.public_spec}
          statement={resolved.statement}
          statementLang={resolved.langUsed}
          uiLang={uiLang}
          submitting={submitting}
          latestSubmission={lastSub ?? latestEssaySubmission}
          onSubmit={(responses) => void handlePayload({ format: 'ESSAY', responses })}
        />
      )}
    </div>
  );
}
