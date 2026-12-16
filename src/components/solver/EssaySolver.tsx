'use client';

import React, { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { pick, resolveBilingualPair, t } from '@/lib/i18n/dictionary';
import { LocalizedStatement, PublicSpec, SubmissionRow, UiLanguage } from '@/lib/types';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { ControllableAnswerPreview } from './ControllableAnswerPreview';

interface EssaySolverProps {
  spec: Extract<PublicSpec, { format: 'ESSAY' }>;
  statement?: LocalizedStatement;
  statementLang: UiLanguage;
  onChangeStatementLang?: (lang: UiLanguage) => void;
  uiLang: UiLanguage;
  submitting: boolean;
  latestSubmission?: SubmissionRow | null;
  onSubmit: (responses: Record<string, string>) => void;
}

export function EssaySolver({
  spec,
  statement,
  statementLang,
  onChangeStatementLang,
  uiLang,
  submitting,
  latestSubmission,
  onSubmit,
}: EssaySolverProps) {
  const { supabase, user } = useAuth();
  const subQuestions = statement?.subQuestions?.length
    ? statement.subQuestions
    : [{ id: 'a', label: pick(uiLang, 'Analisis Lengkap', 'Full Analysis'), prompt: '' }];

  const [responses, setResponses] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const sq of subQuestions) init[sq.id] = '';
    return init;
  });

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

  const maxPoints = criteria.reduce((s, c) => s + (c.maxPoints ?? 0), 0);
  const totalSelf = criteria.reduce(
    (s, c) => s + Math.min(c.maxPoints ?? 0, Math.max(0, Number(scores[c.id] ?? 0))),
    0
  );
  const hasContent = Object.values(responses).some((v) => v.trim().length > 0);
  const modelAnswer = resolveBilingualPair(spec.modelAnswerId, spec.modelAnswerEn, statementLang, '');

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

  const combinedPreviewMarkdown = subQuestions
    .map((sq) => {
      const body = (responses[sq.id] ?? '').trim();
      if (!body) return '';
      return subQuestions.length > 1 ? `**${sq.label}**\n\n${body}` : body;
    })
    .filter(Boolean)
    .join('\n\n---\n\n');

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between text-xs text-muted">
        <span className="mono">Markdown + LaTeX · {maxPoints} pts rubric</span>
      </div>

      <div className="space-y-3">
        {subQuestions.map((sq) => (
          <div key={sq.id} className="space-y-1.5">
            <div className="text-xs font-semibold text-fg">{sq.label}</div>
            {sq.prompt && <MarkdownMath content={sq.prompt} className="text-xs text-muted [&>p]:mb-1" />}
            <textarea
              rows={4}
              value={responses[sq.id] ?? ''}
              onChange={(e) => setResponses((prev) => ({ ...prev, [sq.id]: e.target.value }))}
              placeholder={pick(uiLang, 'Tulis analisis Anda ($LaTeX$ didukung)…', 'Write your analysis ($LaTeX$ supported)…')}
              className="input mono text-xs"
            />
          </div>
        ))}
      </div>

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
        onClick={() => onSubmit(responses)}
        disabled={submitting || !hasContent}
        className="btn w-full"
      >
        {submitting ? pick(uiLang, 'Menyimpan…', 'Submitting…') : t(uiLang, 'submit')}
      </button>

      {/* Official Marking Rubric Self-Audit unlocked after submission */}
      {latestSubmission && latestSubmission.format === 'ESSAY' && (
        <div className="space-y-3 rounded-md border border-line bg-panel-alt/40 p-3.5">
          <div className="flex items-center justify-between">
            <h3 className="font-serif text-sm font-bold text-fg">
              {pick(uiLang, 'Audit Mandiri Rubrik Resmi', 'Official Rubric Self-Audit')}
            </h3>
            <span className="mono text-xs font-bold text-pr">
              {totalSelf} / {maxPoints}
            </span>
          </div>

          <div className="space-y-2">
            {criteria.map((c) => {
              const titleText = resolveBilingualPair(c.titleId, c.titleEn, statementLang, c.id);
              const guidanceText = resolveBilingualPair(c.guidanceId, c.guidanceEn, statementLang, '');
              return (
              <div key={c.id} className="rounded-md border border-line bg-panel p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-fg">
                    {titleText}
                  </span>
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
                      className="input mono w-14 py-0.5 text-right text-xs"
                    />
                    <span className="text-muted">/ {c.maxPoints}</span>
                  </div>
                </div>
                {guidanceText && (
                  <p className="mt-1 text-muted">
                    {guidanceText}
                  </p>
                )}
              </div>
              );
            })}
          </div>

          {modelAnswer && (
            <div className="rounded-md border border-line bg-panel p-2.5">
              <div className="mb-1 text-xs font-semibold text-muted">
                {pick(uiLang, 'Contoh Jawaban Model', 'Model Answer')}
              </div>
              <MarkdownMath content={modelAnswer} className="text-xs whitespace-pre-line" />
            </div>
          )}

          <textarea
            rows={2}
            value={auditNote}
            onChange={(e) => setAuditNote(e.target.value)}
            placeholder={pick(uiLang, 'Catatan refleksi (opsional)…', 'Self-audit notes (optional)…')}
            className="input text-xs"
          />

          {actionError && <p className="text-xs text-wa">{actionError}</p>}

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={saveSelfAudit} disabled={auditSaved} className="btn-ghost flex-1 text-xs">
              {auditSaved
                ? pick(uiLang, 'Audit tersimpan', 'Self-audit saved')
                : pick(uiLang, 'Simpan Audit Mandiri', 'Save Self-Audit')}
            </button>
            <button type="button" onClick={shareForPeerReview} disabled={queuedPeer} className="btn flex-1 text-xs">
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
