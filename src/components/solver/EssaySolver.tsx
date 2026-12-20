'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { pick, resolveBilingualPair, resolveLocalizedText } from '@/lib/i18n/dictionary';
import {
  countWordsAndChars,
  isMultiPartEssay,
  parseStoredEssayReview,
  type EssayGradingOutcome,
  type EssayReviewPayload,
  type EssaySubQuestionKey,
  type EssaySubQuestionPublic,
} from '@/lib/essay-types';
import {
  clearSolverDraft,
  createEmptySolverDraft,
  getSolverDraftKey,
  readSolverDraft,
  SOLVER_DRAFT_DEBOUNCE_MS,
  writeSolverDraft,
} from '@/lib/solver-draft';
import {
  LocalizedStatement,
  PublicSpec,
  SubmissionRow,
  UiLanguage,
} from '@/lib/types';
import { GoogleButton } from '@/components/ui/Primitives';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { EssayReviewPanel } from '@/components/problems/EssayReviewPanel';
import { ControllableAnswerPreview } from './ControllableAnswerPreview';

interface EssaySolverProps {
  problemId: string;
  problemCode?: string;
  spec: Extract<PublicSpec, { format: 'ESSAY' }>;
  essayParts?: EssaySubQuestionPublic[] | null;
  essayPartKeys?: EssaySubQuestionKey[] | null;
  editorialText?: string | null;
  contestId?: string | null;
  statement?: LocalizedStatement;
  statementLang: UiLanguage;
  onChangeStatementLang?: (lang: UiLanguage) => void;
  uiLang: UiLanguage;
  submitting: boolean;
  cooldownSeconds?: number;
  isGuest?: boolean;
  /** Controlled essay responses lifted above the full-screen wrapper for zero data loss. */
  controlledEssayAnswers?: Record<string, string>;
  onChangeEssayAnswers?: (next: Record<string, string>) => void;
  controlledLegacyEssayText?: string;
  onChangeLegacyEssayText?: (next: string) => void;
  requestPeerReview?: boolean;
  onChangeRequestPeerReview?: (next: boolean) => void;
  latestSubmission?: SubmissionRow | null;
  justSubmittedSubId?: string | null;
  gradingOutcome?: EssayGradingOutcome | null;
  onEssayReviewFinalized?: (
    review: EssayReviewPayload,
    outcome?: EssayGradingOutcome | null
  ) => void;
  onSubmit: (responses: Record<string, string>, requestPeerReview: boolean) => void;
}

export function EssaySolver({
  problemId,
  problemCode,
  spec,
  essayParts = null,
  essayPartKeys = null,
  editorialText = null,
  contestId = null,
  statement,
  statementLang,
  onChangeStatementLang,
  uiLang,
  submitting,
  cooldownSeconds = 0,
  isGuest = false,
  controlledEssayAnswers,
  onChangeEssayAnswers,
  controlledLegacyEssayText,
  onChangeLegacyEssayText,
  requestPeerReview: controlledRequestPeer,
  onChangeRequestPeerReview,
  latestSubmission,
  justSubmittedSubId = null,
  gradingOutcome = null,
  onEssayReviewFinalized,
  onSubmit,
}: EssaySolverProps) {
  const { supabase, user } = useAuth();
  const multiPart = isMultiPartEssay(essayParts);
  const partsList = useMemo(() => (multiPart ? (essayParts ?? []) : []), [multiPart, essayParts]);

  const legacySubQuestions = useMemo(
    () =>
      !multiPart
        ? statement?.subQuestions?.length
          ? statement.subQuestions
          : [{ id: 'legacy', label: pick(uiLang, 'Analisis Lengkap', 'Full Analysis'), prompt: '' }]
        : [],
    [multiPart, statement?.subQuestions, uiLang]
  );

  const isControlled =
    controlledEssayAnswers !== undefined && typeof onChangeEssayAnswers === 'function';

  const draftKey = useMemo(
    () => getSolverDraftKey(user?.id ?? 'guest', problemId, contestId),
    [user?.id, contestId, problemId]
  );

  const [internalResponses, setInternalResponses] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    if (multiPart) {
      for (const p of partsList) init[p.id] = '';
    } else {
      for (const sq of legacySubQuestions) init[sq.id] = '';
    }
    return init;
  });

  const [internalRequestPeer, setInternalRequestPeer] = useState<boolean>(true);
  const requestPeerReview =
    typeof controlledRequestPeer === 'boolean' ? controlledRequestPeer : internalRequestPeer;
  const setRequestPeerReview = (next: boolean) => {
    if (onChangeRequestPeerReview) {
      onChangeRequestPeerReview(next);
    } else {
      setInternalRequestPeer(next);
    }
  };

  const [guestPromptOpen, setGuestPromptOpen] = useState(false);

  const responses: Record<string, string> = useMemo(() => {
    if (!isControlled) return internalResponses;
    const out: Record<string, string> = { ...(controlledEssayAnswers ?? {}) };
    if (!multiPart && legacySubQuestions.length === 1 && legacySubQuestions[0].id === 'legacy') {
      if (typeof controlledLegacyEssayText === 'string') {
        out.legacy = controlledLegacyEssayText;
      }
    }
    return out;
  }, [isControlled, internalResponses, controlledEssayAnswers, controlledLegacyEssayText, multiPart, legacySubQuestions]);

  const updateResponseKey = (key: string, value: string) => {
    setGuestPromptOpen(false);
    if (isControlled) {
      const nextMap = { ...(controlledEssayAnswers ?? {}), [key]: value };
      onChangeEssayAnswers!(nextMap);
      if (
        !multiPart &&
        legacySubQuestions.length === 1 &&
        key === legacySubQuestions[0].id &&
        onChangeLegacyEssayText
      ) {
        onChangeLegacyEssayText(value);
      }
    } else {
      setInternalResponses((prev) => ({ ...prev, [key]: value }));
    }
  };

  // Fallback internal draft hydration ONLY when EssaySolver is rendered standalone (uncontrolled)
  const hydratedDraftRef = useRef(false);
  useEffect(() => {
    if (isControlled) return;
    hydratedDraftRef.current = false;
    const saved = readSolverDraft(draftKey);
    const base: Record<string, string> = {};
    if (multiPart) {
      for (const p of partsList) {
        base[p.id] = typeof saved?.essayAnswers?.[p.id] === 'string' ? saved.essayAnswers[p.id] : '';
      }
    } else {
      for (const sq of legacySubQuestions) {
        const fromMap = saved?.essayAnswers?.[sq.id];
        base[sq.id] =
          typeof fromMap === 'string' && fromMap.length > 0
            ? fromMap
            : sq.id === 'legacy' && typeof saved?.legacyEssayText === 'string'
              ? saved.legacyEssayText
              : '';
      }
    }
    setInternalResponses(base);
    window.requestAnimationFrame(() => {
      hydratedDraftRef.current = true;
    });
  }, [isControlled, draftKey, multiPart, partsList, legacySubQuestions]);

  useEffect(() => {
    if (isControlled || !hydratedDraftRef.current) return;
    const hasAny = Object.values(internalResponses).some((v) => v.length > 0);
    const timer = window.setTimeout(() => {
      if (hasAny) {
        writeSolverDraft(draftKey, {
          ...createEmptySolverDraft(),
          essayAnswers: internalResponses,
          legacyEssayText: internalResponses.legacy ?? '',
        });
      }
    }, SOLVER_DRAFT_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [isControlled, draftKey, internalResponses]);

  useEffect(() => {
    if (!isControlled && justSubmittedSubId) {
      clearSolverDraft(draftKey);
    }
  }, [isControlled, justSubmittedSubId, draftKey]);

  const criteria = Array.isArray(spec.criteria) ? spec.criteria : [];
  const [scores, setScores] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const c of criteria) init[c.id] = 0;
    return init;
  });
  const [auditNote, setAuditNote] = useState('');
  const [auditSaved, setAuditSaved] = useState(false);
  const [peerBusy, setPeerBusy] = useState(false);
  const [peerStatusOverride, setPeerStatusOverride] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [liveAiReview, setLiveAiReview] = useState<EssayReviewPayload | null>(null);
  const [liveOutcome, setLiveOutcome] = useState<EssayGradingOutcome | null>(null);

  const persistedReview = useMemo(
    () => liveAiReview ?? parseStoredEssayReview(latestSubmission?.ai_review),
    [liveAiReview, latestSubmission?.ai_review]
  );

  useEffect(() => {
    setLiveAiReview(null);
    setLiveOutcome(null);
    setPeerStatusOverride(null);
  }, [latestSubmission?.id]);

  const effectiveOutcome: EssayGradingOutcome | null = useMemo(() => {
    if (liveOutcome) return liveOutcome;
    if (gradingOutcome) return gradingOutcome;
    if (latestSubmission && latestSubmission.format === 'ESSAY') {
      const subStatus =
        latestSubmission.status ??
        (latestSubmission.verdict === 'AC'
          ? 'solved'
          : latestSubmission.verdict === 'PR'
            ? 'pending_review'
            : 'attempted');
      if (subStatus === 'pending_review' && !persistedReview) {
        return {
          submission_id: latestSubmission.id,
          status: 'pending_review',
          verdict: 'PR',
          score: latestSubmission.score ?? 0,
          max_score: latestSubmission.max_score || 100,
          score_pct: 0,
          is_correct: false,
          attempt_number: latestSubmission.attempt_number ?? 1,
          rating_applied: false,
          rating_delta: 0,
          new_rating: null,
          solved_incremented: false,
        };
      }
      const maxS = latestSubmission.max_score || persistedReview?.max_score || 100;
      const earnedS = persistedReview?.overall_score ?? latestSubmission.score ?? 0;
      const pct =
        typeof latestSubmission.score_pct === 'number'
          ? latestSubmission.score_pct
          : maxS > 0
            ? Math.round((earnedS / maxS) * 100)
            : 0;
      const passed = subStatus === 'solved' || latestSubmission.verdict === 'AC' || pct >= 60;
      return {
        submission_id: latestSubmission.id,
        status: passed ? 'solved' : 'attempted',
        verdict: passed ? 'AC' : 'WA',
        score: earnedS,
        max_score: maxS,
        score_pct: pct,
        is_correct: passed,
        attempt_number: latestSubmission.attempt_number ?? 1,
        rating_applied: Boolean(latestSubmission.rating_applied || latestSubmission.is_rated),
        rating_track: latestSubmission.rating_track,
        rating_before: latestSubmission.rating_before ?? null,
        rating_delta: latestSubmission.rating_delta ?? 0,
        new_rating: latestSubmission.rating_after ?? null,
        unrated_reason: latestSubmission.unrated_reason ?? null,
        solved_incremented: false,
      };
    }
    return null;
  }, [liveOutcome, gradingOutcome, latestSubmission, persistedReview]);

  const maxPoints = criteria.reduce((s, c) => s + (c.maxPoints ?? 0), 0);
  const totalSelf = criteria.reduce(
    (s, c) => s + Math.min(c.maxPoints ?? 0, Math.max(0, Number(scores[c.id] ?? 0))),
    0
  );
  const hasContent = Object.values(responses).some((v) => v.trim().length > 0);
  const modelAnswer = resolveBilingualPair(spec.modelAnswerId, spec.modelAnswerEn, statementLang, '');

  const blankMultiParts = useMemo(
    () => (multiPart && hasContent ? partsList.filter((p) => !(responses[p.id] ?? '').trim()) : []),
    [multiPart, hasContent, partsList, responses]
  );

  const handleSubmitClick = () => {
    if (submitting || cooldownSeconds > 0) return;
    if (isGuest) {
      setGuestPromptOpen(true);
      return;
    }
    if (!hasContent) return;
    onSubmit(responses, Boolean(!contestId && requestPeerReview));
  };

  const saveSelfAudit = async () => {
    if (!supabase || !user || !latestSubmission) return;
    setActionError(null);
    const { error } = await supabase.from('essay_reviews').insert({
      submission_id: latestSubmission.id,
      reviewer_id: user.id,
      kind: 'self',
      criterion_scores: scores,
      total: totalSelf,
      max_score: maxPoints,
      feedback: auditNote.trim(),
    });
    if (error) {
      setActionError(error.message);
      return;
    }
    setAuditSaved(true);
  };

  const effectivePeerStatus =
    peerStatusOverride ?? latestSubmission?.peer_review_status ?? 'none';

  const togglePeerReviewForLatest = async () => {
    if (!supabase || !user || !latestSubmission || peerBusy) return;
    setActionError(null);
    setPeerBusy(true);
    const nextEnabled = effectivePeerStatus !== 'open';
    try {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('toggle_submission_peer_review', {
        p_submission_id: latestSubmission.id,
        p_enabled: nextEnabled,
      });
      if (rpcErr) {
        setActionError(rpcErr.message);
        return;
      }
      const nextStatus =
        rpcRes && typeof rpcRes === 'object' && 'peer_review_status' in rpcRes
          ? String((rpcRes as { peer_review_status?: string }).peer_review_status)
          : nextEnabled
            ? 'open'
            : 'none';
      setPeerStatusOverride(nextStatus);
    } finally {
      setPeerBusy(false);
    }
  };

  const combinedPreviewMarkdown = multiPart
    ? partsList
        .map((p) => {
          const body = (responses[p.id] ?? '').trim();
          if (!body) return '';
          return `**${pick(statementLang, `Bagian ${p.label})`, `Part ${p.label})`)}**\n\n${body}`;
        })
        .filter(Boolean)
        .join('\n\n---\n\n')
    : legacySubQuestions
        .map((sq) => {
          const body = (responses[sq.id] ?? '').trim();
          if (!body) return '';
          return legacySubQuestions.length > 1 ? `**${sq.label}**\n\n${body}` : body;
        })
        .filter(Boolean)
        .join('\n\n---\n\n');

  const partLabelById = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of partsList) m.set(p.id, p.label);
    return m;
  }, [partsList]);

  const roundedPct = effectiveOutcome ? Math.round(effectiveOutcome.score_pct) : 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between text-xs text-muted">
        <span className="mono">
          {multiPart
            ? `Markdown + LaTeX · ${partsList.length} ${pick(uiLang, 'bagian', 'parts')}`
            : `Markdown + LaTeX · ${maxPoints} ${pick(uiLang, 'poin rubrik', 'pts rubric')}`}
        </span>
      </div>

      {/* Multi-Part Essay Response Cards (`a)`, `b)`, `c)`) */}
      {multiPart ? (
        <div className="space-y-4">
          {partsList.map((part) => {
            const val = responses[part.id] ?? '';
            const { words, chars } = countWordsAndChars(val);
            const promptText = resolveLocalizedText(
              { id: part.prompt_id, en: part.prompt_en },
              statementLang
            );
            return (
              <div
                key={part.id}
                className="space-y-2 rounded-[2px] border border-line bg-panel/40 p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <span className="mono text-xs font-semibold text-gold">{part.label})</span>
                    {promptText && (
                      <MarkdownMath
                        content={promptText}
                        className="text-sm text-fg [&>p:last-child]:mb-0"
                      />
                    )}
                  </div>
                  <span className="mono tabular-nums shrink-0 rounded-[2px] border border-line bg-canvas px-2 py-0.5 text-[11px] font-medium text-muted">
                    [{part.max_points} {pick(uiLang, 'poin', 'pts')}]
                  </span>
                </div>

                <textarea
                  value={val}
                  onChange={(e) => updateResponseKey(part.id, e.target.value)}
                  placeholder={pick(
                    uiLang,
                    `Tulis jawaban Anda untuk bagian ${part.label}) ($LaTeX$ didukung)…`,
                    `Write your response for part ${part.label}) ($LaTeX$ supported)…`
                  )}
                  className="input peak-scrollbar min-h-[120px] w-full text-base leading-relaxed md:text-sm"
                />

                <div className="mono tabular-nums flex items-center justify-end text-[11px] text-subtle">
                  {pick(
                    uiLang,
                    `${words} kata · ${chars} karakter`,
                    `${words} words · ${chars} chars`
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Legacy Single-Part Essay Flow */
        <div className="space-y-3">
          {legacySubQuestions.map((sq) => {
            const val = responses[sq.id] ?? '';
            const { words, chars } = countWordsAndChars(val);
            return (
              <div key={sq.id} className="space-y-1.5">
                <div className="text-xs font-semibold text-fg">{sq.label}</div>
                {sq.prompt && (
                  <MarkdownMath content={sq.prompt} className="text-xs text-muted [&>p]:mb-1" />
                )}
                <textarea
                  rows={5}
                  value={val}
                  onChange={(e) => updateResponseKey(sq.id, e.target.value)}
                  placeholder={pick(
                    uiLang,
                    'Tulis analisis Anda ($LaTeX$ didukung)…',
                    'Write your analysis ($LaTeX$ supported)…'
                  )}
                  className="input peak-scrollbar min-h-[120px] w-full text-base leading-relaxed md:text-sm"
                />
                <div className="mono tabular-nums flex items-center justify-end text-[11px] text-subtle">
                  {pick(
                    uiLang,
                    `${words} kata · ${chars} karakter`,
                    `${words} words · ${chars} chars`
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Partial-Submission Empty-Part Warning Note */}
      {blankMultiParts.length > 0 && (
        <div className="space-y-1 rounded-[2px] border border-gold/40 bg-gold/10 px-3 py-2 text-xs text-fg">
          {blankMultiParts.map((bp) => (
            <p key={bp.id}>
              {pick(
                uiLang,
                `Bagian ${bp.label}) masih kosong (0 poin jika dikirim kosong).`,
                `Part ${bp.label}) is currently empty (0 pts if submitted blank).`
              )}
            </p>
          ))}
        </div>
      )}

      <ControllableAnswerPreview
        uiLang={uiLang}
        previewLang={statementLang}
        onChangePreviewLang={onChangeStatementLang}
        answerContent={combinedPreviewMarkdown}
        metaBadge={`Markdown + LaTeX · ${maxPoints} pts`}
        emptyText={pick(
          uiLang,
          'Mulai ketik analisis atau persamaan $LaTeX$ di atas untuk melihat pratinjau langsung.',
          'Start typing your analysis or $LaTeX$ formulas above to see the live rendered preview.'
        )}
      />

      {/* Practice-Only Peer Review Opt-In Checkbox (Hidden & Disabled in Contests) */}
      {!contestId && !isGuest && (
        <label className="flex cursor-pointer items-start gap-2.5 rounded-[2px] border border-line bg-panel/50 px-3.5 py-2.5 text-xs">
          <input
            type="checkbox"
            checked={requestPeerReview}
            disabled={submitting}
            onChange={(e) => setRequestPeerReview(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[#29371F]"
          />
          <span className="space-y-0.5">
            <span className="block font-semibold text-fg">
              {pick(uiLang, 'Minta Ulasan Rekan', 'Request Peer Review')}
            </span>
            <span className="block text-[11px] leading-relaxed text-muted">
              {pick(
                uiLang,
                'Izinkan peserta lain mengulas esai anonim Anda menggunakan rubrik.',
                'Allow other solvers to review your anonymized essay using the rubric.'
              )}
            </span>
          </span>
        </label>
      )}

      {/* Inline Guest Sign-In Prompt (never clears typed text) */}
      {isGuest && guestPromptOpen && (
        <div
          role="status"
          className="flex flex-col gap-2.5 rounded-[2px] border border-line border-l-2 border-l-gold bg-panel px-3.5 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="leading-relaxed text-fg">
            {pick(
              uiLang,
              'Masuk dengan Google untuk mengirim esai guna ulasan otomatis dan rating.',
              'Sign in with Google to submit essays for automated review and rating.'
            )}
          </p>
          <div className="shrink-0">
            <GoogleButton next={problemCode ? `/problems/${problemCode}` : '/problems'} />
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={handleSubmitClick}
        disabled={submitting || cooldownSeconds > 0 || (!isGuest && !hasContent)}
        className="btn-gold min-h-[44px] w-full"
      >
        {submitting
          ? pick(uiLang, 'Menyimpan esai...', 'Saving essay...')
          : cooldownSeconds > 0
            ? uiLang === 'id'
              ? `Tunggu ${cooldownSeconds}d sebelum menjawab lagi`
              : `Wait ${cooldownSeconds}s before retrying`
            : pick(uiLang, 'Kirim Esai', 'Submit Essay')}
      </button>

      {/* Graded Essay Verdict & Rating Readout Banner directly above EssayReviewPanel */}
      {!contestId && latestSubmission && latestSubmission.format === 'ESSAY' && effectiveOutcome && (
        <div
          role="status"
          aria-live="polite"
          className={`pkc-editorial-settle flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-l-[3px] px-3.5 py-2.5 text-xs ${
            effectiveOutcome.status === 'solved'
              ? 'border-line border-l-ac bg-ac/10 text-fg'
              : effectiveOutcome.status === 'pending_review'
                ? 'border-line border-l-gold bg-gold/10 text-fg'
                : 'border-line border-l-wa bg-wa/10 text-fg'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            {effectiveOutcome.status === 'solved' ? (
              <span className="mono tabular-nums font-semibold text-ac">
                {pick(
                  uiLang,
                  `Selesai · ${effectiveOutcome.score}/${effectiveOutcome.max_score} (${roundedPct}%)`,
                  `Solved · ${effectiveOutcome.score}/${effectiveOutcome.max_score} (${roundedPct}%)`
                )}
              </span>
            ) : effectiveOutcome.status === 'pending_review' ? (
              <span className="mono font-semibold text-gold">
                {pick(uiLang, 'Menunggu Ulasan', 'Pending Review')}
              </span>
            ) : (
              <span className="mono tabular-nums font-semibold text-wa">
                {pick(
                  uiLang,
                  `Dicoba · ${effectiveOutcome.score}/${effectiveOutcome.max_score} (${roundedPct}%)`,
                  `Attempted · ${effectiveOutcome.score}/${effectiveOutcome.max_score} (${roundedPct}%)`
                )}
              </span>
            )}
          </div>

          <div className="mono tabular-nums text-[11px]">
            {effectiveOutcome.rating_applied && effectiveOutcome.new_rating !== null ? (
              <span
                className={
                  effectiveOutcome.rating_delta >= 0
                    ? 'font-semibold text-ac'
                    : 'font-semibold text-wa'
                }
              >
                {pick(
                  uiLang,
                  `Rating ${effectiveOutcome.rating_delta >= 0 ? '+' : ''}${effectiveOutcome.rating_delta} (Baru: ${effectiveOutcome.new_rating})`,
                  `Rating ${effectiveOutcome.rating_delta >= 0 ? '+' : ''}${effectiveOutcome.rating_delta} (New: ${effectiveOutcome.new_rating})`
                )}
              </span>
            ) : (effectiveOutcome.attempt_number ?? 1) > 1 ? (
              <span className="text-muted">
                {pick(uiLang, 'Latihan ulang tanpa rating', 'Unrated practice retry')}
              </span>
            ) : null}
          </div>
        </div>
      )}

      {/* Automated Gemini Essay Review Panel (Practice Archive — NEVER shown mid-contest) */}
      {!contestId && latestSubmission && latestSubmission.format === 'ESSAY' && (
        <EssayReviewPanel
          submissionId={latestSubmission.id}
          targetTable="submissions"
          problemId={problemId}
          contestId={null}
          essayParts={essayParts}
          essayPartKeys={essayPartKeys}
          editorial={editorialText}
          initialReview={persistedReview}
          autoRun={Boolean(justSubmittedSubId && latestSubmission.id === justSubmittedSubId)}
          uiLang={uiLang}
          statementLang={statementLang}
          onReviewUpdated={(rev, outcome) => {
            setLiveAiReview(rev);
            if (outcome) setLiveOutcome(outcome);
            onEssayReviewFinalized?.(rev, outcome ?? null);
          }}
        />
      )}

      {/* Manual Official Marking Rubric Self-Audit (always available below AI review as fallback) */}
      {!contestId && latestSubmission && latestSubmission.format === 'ESSAY' && (
        <div className="space-y-3 rounded-[2px] border border-line bg-panel-alt/40 p-3.5">
          <div className="flex items-center justify-between">
            <h3 className="font-serif text-sm font-medium text-fg">
              {pick(uiLang, 'Audit Mandiri Rubrik Resmi', 'Official Rubric Self-Audit')}
            </h3>
            <span className="mono tabular-nums text-xs font-semibold text-gold">
              {totalSelf} / {maxPoints}
            </span>
          </div>

          <div className="space-y-2">
            {criteria.map((c) => {
              const titleText = resolveBilingualPair(c.titleId, c.titleEn, statementLang, c.id);
              const guidanceText = resolveBilingualPair(c.guidanceId, c.guidanceEn, statementLang, '');
              const linkedId = c.partId ?? c.part_id ?? null;
              const linkedLabel = linkedId ? partLabelById.get(linkedId) : null;
              return (
                <div key={c.id} className="rounded-[2px] border border-line bg-panel p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold text-fg">{titleText}</span>
                      {linkedLabel && (
                        <span className="mono ml-2 text-[10px] text-gold">
                          {pick(uiLang, `Bagian ${linkedLabel})`, `Part ${linkedLabel})`)}
                        </span>
                      )}
                    </div>
                    <div className="mono flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        max={c.maxPoints}
                        value={scores[c.id] ?? 0}
                        onChange={(e) =>
                          setScores((prev) => ({
                            ...prev,
                            [c.id]: Math.min(c.maxPoints, Math.max(0, Number(e.target.value) || 0)),
                          }))
                        }
                        className="input mono tabular-nums w-14 py-0.5 text-right text-xs"
                      />
                      <span className="text-muted">/ {c.maxPoints}</span>
                    </div>
                  </div>
                  {guidanceText && <p className="mt-1 text-muted">{guidanceText}</p>}
                </div>
              );
            })}
          </div>

          {!multiPart && modelAnswer && (
            <div className="rounded-[2px] border border-line bg-panel p-2.5">
              <div className="mb-1 text-xs font-semibold text-muted">
                {pick(uiLang, 'Contoh Jawaban Model', 'Model Answer')}
              </div>
              <MarkdownMath content={modelAnswer} className="whitespace-pre-line text-xs" />
            </div>
          )}

          <textarea
            rows={2}
            value={auditNote}
            onChange={(e) => setAuditNote(e.target.value)}
            placeholder={pick(uiLang, 'Catatan refleksi (opsional)…', 'Self-audit notes (optional)…')}
            className="input peak-scrollbar text-base md:text-xs"
          />

          {actionError && <p className="text-xs text-wa">{actionError}</p>}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={saveSelfAudit}
              disabled={auditSaved}
              className="btn-ghost min-h-[40px] flex-1 text-xs"
            >
              {auditSaved
                ? pick(uiLang, 'Audit tersimpan', 'Self-audit saved')
                : pick(uiLang, 'Simpan Audit Mandiri', 'Save Self-Audit')}
            </button>
            <button
              type="button"
              onClick={() => void togglePeerReviewForLatest()}
              disabled={peerBusy}
              className="btn min-h-[40px] flex-1 text-xs"
            >
              {effectivePeerStatus === 'open'
                ? pick(uiLang, 'Tutup Ulasan Rekan', 'Close Peer Review')
                : pick(uiLang, 'Buka Ulasan Rekan', 'Open for Peer Review')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
