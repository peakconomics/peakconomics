'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { pick, resolveBilingualPair, resolveLocalizedText } from '@/lib/i18n/dictionary';
import {
  countWordsAndChars,
  isMultiPartEssay,
  parseStoredEssayReview,
  type EssayReviewPayload,
  type EssaySubQuestionKey,
  type EssaySubQuestionPublic,
} from '@/lib/essay-types';
import {
  clearLocalDraft,
  ESSAY_ANSWER_DEBOUNCE_MS,
  getEssayAnswerDraftKey,
  readLocalDraft,
  writeLocalDraft,
} from '@/lib/editor-draft';
import {
  LocalizedStatement,
  PublicSpec,
  SubmissionRow,
  UiLanguage,
} from '@/lib/types';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { EssayReviewPanel } from '@/components/problems/EssayReviewPanel';
import { ControllableAnswerPreview } from './ControllableAnswerPreview';

interface EssaySolverProps {
  problemId: string;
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
  latestSubmission?: SubmissionRow | null;
  justSubmittedSubId?: string | null;
  onSubmit: (responses: Record<string, string>) => void;
}

export function EssaySolver({
  problemId,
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
  latestSubmission,
  justSubmittedSubId = null,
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

  const draftKey = useMemo(
    () => getEssayAnswerDraftKey(user?.id ?? 'guest', contestId, problemId),
    [user?.id, contestId, problemId]
  );

  const [responses, setResponses] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    if (multiPart) {
      for (const p of partsList) init[p.id] = '';
    } else {
      for (const sq of legacySubQuestions) init[sq.id] = '';
    }
    return init;
  });

  const hydratedDraftRef = useRef(false);

  // Hydrate saved local draft on mount / problem switch
  useEffect(() => {
    hydratedDraftRef.current = false;
    const saved = readLocalDraft<Record<string, string>>(draftKey);
    const base: Record<string, string> = {};
    if (multiPart) {
      for (const p of partsList) {
        base[p.id] = typeof saved?.[p.id] === 'string' ? saved[p.id] : '';
      }
    } else {
      for (const sq of legacySubQuestions) {
        base[sq.id] = typeof saved?.[sq.id] === 'string' ? saved[sq.id] : '';
      }
    }
    setResponses(base);
    window.requestAnimationFrame(() => {
      hydratedDraftRef.current = true;
    });
  }, [draftKey, multiPart, partsList, legacySubQuestions]);

  // Debounced (600ms) localStorage autosave
  useEffect(() => {
    if (!hydratedDraftRef.current) return;
    const hasAny = Object.values(responses).some((v) => v.length > 0);
    const timer = window.setTimeout(() => {
      if (hasAny) {
        writeLocalDraft(draftKey, responses);
      } else {
        clearLocalDraft(draftKey);
      }
    }, ESSAY_ANSWER_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [draftKey, responses]);

  // Clear local draft once a fresh submission lands
  useEffect(() => {
    if (justSubmittedSubId) {
      clearLocalDraft(draftKey);
    }
  }, [justSubmittedSubId, draftKey]);

  const criteria = Array.isArray(spec.criteria) ? spec.criteria : [];
  const [scores, setScores] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const c of criteria) init[c.id] = 0;
    return init;
  });
  const [auditNote, setAuditNote] = useState('');
  const [auditSaved, setAuditSaved] = useState(false);
  const [queuedPeer, setQueuedPeer] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [liveAiReview, setLiveAiReview] = useState<EssayReviewPayload | null>(null);

  const persistedReview = useMemo(
    () => liveAiReview ?? parseStoredEssayReview(latestSubmission?.ai_review),
    [liveAiReview, latestSubmission?.ai_review]
  );

  useEffect(() => {
    setLiveAiReview(null);
  }, [latestSubmission?.id]);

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
    if (!hasContent || submitting) return;
    onSubmit(responses);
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

  const shareForPeerReview = async () => {
    if (!supabase || !user || !latestSubmission) return;
    setActionError(null);
    const { error } = await supabase
      .from('peer_queue')
      .upsert({ submission_id: latestSubmission.id, user_id: user.id }, { onConflict: 'submission_id' });
    if (error) {
      setActionError(error.message);
      return;
    }
    setQueuedPeer(true);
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
                  onChange={(e) =>
                    setResponses((prev) => ({ ...prev, [part.id]: e.target.value }))
                  }
                  placeholder={pick(
                    uiLang,
                    `Tulis jawaban Anda untuk bagian ${part.label}) ($LaTeX$ didukung)…`,
                    `Write your response for part ${part.label}) ($LaTeX$ supported)…`
                  )}
                  className="input min-h-[120px] w-full text-base leading-relaxed md:text-sm"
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
                  onChange={(e) =>
                    setResponses((prev) => ({ ...prev, [sq.id]: e.target.value }))
                  }
                  placeholder={pick(
                    uiLang,
                    'Tulis analisis Anda ($LaTeX$ didukung)…',
                    'Write your analysis ($LaTeX$ supported)…'
                  )}
                  className="input min-h-[120px] w-full text-base leading-relaxed md:text-sm"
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

      <button
        type="button"
        onClick={handleSubmitClick}
        disabled={submitting || !hasContent}
        className="btn-gold min-h-[44px] w-full"
      >
        {submitting
          ? pick(uiLang, 'Menyimpan…', 'Submitting…')
          : pick(uiLang, 'Kirim Esai', 'Submit Essay')}
      </button>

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
          onReviewUpdated={setLiveAiReview}
        />
      )}

      {/* Manual Official Marking Rubric Self-Audit (always available below AI review as fallback) */}
      {latestSubmission && latestSubmission.format === 'ESSAY' && (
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
            className="input text-base md:text-xs"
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
              onClick={shareForPeerReview}
              disabled={queuedPeer}
              className="btn min-h-[40px] flex-1 text-xs"
            >
              {queuedPeer
                ? pick(uiLang, 'Terkirim ke Peer Review', 'Queued for Peer Review')
                : pick(uiLang, 'Kirim ke Peer Review', 'Submit for Peer Review')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
