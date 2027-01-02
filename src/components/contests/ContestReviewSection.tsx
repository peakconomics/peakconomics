'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { BookMarked, Check, ChevronDown, ChevronUp, Clock, Copy, Flag, Minus, X } from 'lucide-react';
import { invalidateCachePrefix } from '@/lib/client-cache';
import {
  computeSlowestQuestions,
  formatDurationCompact,
  formatShareSummary,
  type QuestionTimingsMap,
} from '@/lib/contest-qol';
import {
  formatNormalizedScore,
  resolveQuestionWeight,
  type ContestQuestionVerdictStatus,
} from '@/lib/contest-scoring';
import { normalizeDiagramConfig } from '@/lib/universal-graph';
import { isMultiPartEssay, parseStoredEssayReview } from '@/lib/essay-types';
import {
  domainLabel,
  pick,
  resolveBilingualPair,
  resolveLocalizedText,
  resolveProblemContent,
  t,
} from '@/lib/i18n/dictionary';
import { formatProblemCode, resolveLocalizedField, resolveLocalizedTitle } from '@/lib/localize';
import {
  getKompleks1234Options,
  getSebabAkibatOptions,
  hasSebabAkibatPremise,
  normalizeQuestionFormat,
  parseKompleksBsPayload,
  questionFormatLabel,
} from '@/lib/osn-formats';
import type {
  Contest,
  ContestParticipant,
  ContestReviewItem,
  EconomicsDomain,
  Problem,
  UiLanguage,
} from '@/lib/types';
import { getContestFlagsStorageKey } from '@/components/contests/ContestExamShell';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { OsnStatementBlock } from '@/components/solver/OsnStatementBlock';
import { EssayReviewPanel } from '@/components/problems/EssayReviewPanel';
import { ReportProblemButton } from '@/components/problems/ReportProblemModal';

const InteractiveEconDiagram = dynamic(
  () => import('@/components/InteractiveEconDiagram').then((m) => m.InteractiveEconDiagram),
  { ssr: false }
);

type ReviewFilter = 'all' | 'correct' | 'wrong' | 'partial' | 'unanswered' | 'flagged';

function parseBsCharsMap(raw: string | null | undefined, count: number): Record<number, 'T' | 'F'> {
  const map: Record<number, 'T' | 'F'> = {};
  const cleaned = (raw ?? '').trim().toUpperCase();
  for (let i = 0; i < Math.min(cleaned.length, count); i += 1) {
    const ch = cleaned[i];
    if (ch === 'T' || ch === 'F') map[i] = ch;
  }
  return map;
}

interface NormalizedReviewCard {
  questionNumber: number;
  item: ContestReviewItem;
  problem: Problem | null;
  code: string;
  status: ContestQuestionVerdictStatus;
  isFlagged: boolean;
  earnedPts: number;
  maxPts: number;
}

export interface ContestReviewSectionProps {
  contest: Contest;
  reviewItems: ContestReviewItem[];
  problems: Problem[];
  participant?: ContestParticipant | null;
  normalizedScore?: number;
  questionTimings?: QuestionTimingsMap | null;
  persistedFlaggedIds?: string[] | null;
  initialSavedMistakeIds?: string[];
  isVirtual?: boolean;
  userId?: string | null;
  uiLang: UiLanguage;
  onEssayGraded?: () => void;
}

export function ContestReviewSection({
  contest,
  reviewItems,
  problems,
  participant = null,
  normalizedScore,
  questionTimings = null,
  persistedFlaggedIds,
  initialSavedMistakeIds = [],
  isVirtual = false,
  userId,
  uiLang,
  onEssayGraded,
}: ContestReviewSectionProps) {
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [domainFilter, setDomainFilter] = useState<EconomicsDomain | null>(null);
  const [openEditorials, setOpenEditorials] = useState<Record<string, boolean>>({});
  const [localFlaggedIds, setLocalFlaggedIds] = useState<string[]>([]);
  const [savedMistakeIds, setSavedMistakeIds] = useState<Set<string>>(
    () => new Set(initialSavedMistakeIds)
  );
  const [savingMistakes, setSavingMistakes] = useState(false);
  const [mistakeSaveNotice, setMistakeSaveNotice] = useState<string | null>(null);
  const [mistakeSaveErr, setMistakeSaveErr] = useState<string | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (initialSavedMistakeIds.length > 0) {
      setSavedMistakeIds((prev) => {
        const next = new Set(prev);
        for (const id of initialSavedMistakeIds) next.add(id);
        return next;
      });
    }
  }, [initialSavedMistakeIds]);

  // Merge localStorage fallback flags when viewed on same device before DB refetch
  useEffect(() => {
    if (typeof window === 'undefined' || !userId) return;
    try {
      const raw = window.localStorage.getItem(getContestFlagsStorageKey(userId, contest.id));
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        setLocalFlaggedIds(parsed.filter((v): v is string => typeof v === 'string'));
      }
    } catch {
      // ignore
    }
  }, [userId, contest.id]);

  const flaggedSet = useMemo(() => {
    const s = new Set<string>();
    for (const id of persistedFlaggedIds ?? []) s.add(id);
    for (const id of localFlaggedIds) s.add(id);
    for (const item of reviewItems) {
      if (item.is_flagged && item.problem_id) s.add(item.problem_id);
    }
    return s;
  }, [persistedFlaggedIds, localFlaggedIds, reviewItems]);

  const totalWeight = useMemo(() => {
    if (contest.problems.length > 0) {
      return contest.problems.reduce(
        (acc, slot) => acc + resolveQuestionWeight({ points: slot.points }),
        0
      );
    }
    return reviewItems.reduce(
      (acc, r) => acc + resolveQuestionWeight({ weight: r.weight, points: r.max_score }),
      0
    );
  }, [contest.problems, reviewItems]);

  const problemById = useMemo(() => new Map(problems.map((p) => [p.id, p])), [problems]);
  const problemByCode = useMemo(
    () => new Map(problems.map((p) => [p.code.toUpperCase(), p])),
    [problems]
  );

  // Build ordered 1..N review cards (supports BOTH new full 1..N RPC payload AND legacy answered-only fallback)
  const cards = useMemo<NormalizedReviewCard[]>(() => {
    const byProblemId = new Map(reviewItems.map((r) => [r.problem_id, r]));
    const byLabel = new Map(reviewItems.map((r) => [r.problem_label, r]));

    // If RPC already returned every slot `1..N`, preserve its exact order; otherwise map over `contest.problems`
    const sourceRows: Array<{
      questionNumber: number;
      item: ContestReviewItem;
      prob: Problem | null;
      slotPoints?: number;
    }> =
      contest.problems.length > 0 && reviewItems.length < contest.problems.length
        ? contest.problems.map((slot, idx) => {
            const prob =
              (slot.problem_id ? problemById.get(slot.problem_id) : undefined) ??
              problemByCode.get(slot.problem_code.toUpperCase()) ??
              null;
            const existing =
              (prob ? byProblemId.get(prob.id) : undefined) ??
              (slot.problem_id ? byProblemId.get(slot.problem_id) : undefined) ??
              byLabel.get(slot.label);
            const fallbackItem: ContestReviewItem = existing ?? {
              question_number: idx + 1,
              submission_id: null,
              problem_id: prob?.id ?? slot.problem_id ?? slot.problem_code,
              problem_code: prob?.code ?? slot.problem_code,
              problem_label: slot.label,
              domain: prob?.domain ?? null,
              format: prob?.format ?? 'MCQ',
              question_format: prob?.question_format ?? 'standard',
              rating: prob?.rating ?? null,
              statements: prob?.statements ?? null,
              public_spec: prob?.public_spec ?? null,
              format_payload: prob?.format_payload ?? null,
              essay_parts: prob?.essay_parts ?? null,
              statement_diagram_config: prob?.statement_diagram_config ?? null,
              weight: slot.points,
              status: 'unanswered',
              answer_text: null,
              is_correct: null,
              score: 0,
              max_score: slot.points || 100,
              correct_option: null,
              editorial_id: '',
              editorial_en: '',
            };
            return {
              questionNumber: existing?.question_number ?? idx + 1,
              item: fallbackItem,
              prob,
              slotPoints: slot.points,
            };
          })
        : reviewItems.map((item, idx) => {
            const prob =
              problemById.get(item.problem_id) ??
              (item.problem_code ? problemByCode.get(item.problem_code.toUpperCase()) : undefined) ??
              null;
            return {
              questionNumber: item.question_number ?? idx + 1,
              item,
              prob,
              slotPoints: contest.problems[idx]?.points,
            };
          });

    return sourceRows.map(({ questionNumber, item, prob, slotPoints }) => {
      const weight = resolveQuestionWeight({
        weight: item.weight,
        points: slotPoints ?? item.max_score ?? prob?.points,
      });
      const maxPts =
        typeof item.max_normalized_points === 'number' && Number.isFinite(item.max_normalized_points)
          ? item.max_normalized_points
          : totalWeight > 0
            ? (weight / totalWeight) * 100
            : 0;

      const hasAnswer = Boolean(
        (item.answer_text && item.answer_text.trim().length > 0) ||
          (item.essay_answers &&
            Object.values(item.essay_answers).some(
              (v) => typeof v === 'string' && v.trim().length > 0
            ))
      );

      let status: ContestQuestionVerdictStatus;
      if (item.status) {
        status = item.status;
      } else if (!hasAnswer) {
        status = 'unanswered';
      } else if ((item.format ?? prob?.format) === 'ESSAY' && !item.ai_review) {
        status = 'pending';
      } else if (
        typeof item.score_ratio === 'number' &&
        item.score_ratio > 0 &&
        item.score_ratio < 0.999999
      ) {
        status = 'partial';
      } else if (item.is_correct === true) {
        status = 'correct';
      } else if (item.is_correct === false) {
        status = 'wrong';
      } else {
        status = 'pending';
      }

      let earnedPts: number;
      if (
        typeof item.earned_normalized_points === 'number' &&
        Number.isFinite(item.earned_normalized_points)
      ) {
        earnedPts = item.earned_normalized_points;
      } else if (status === 'correct') {
        earnedPts = maxPts;
      } else if (status === 'partial') {
        const ratio =
          typeof item.score_ratio === 'number'
            ? item.score_ratio
            : item.max_score > 0
              ? item.score / item.max_score
              : 0;
        earnedPts = Math.max(0, Math.min(1, ratio)) * maxPts;
      } else {
        earnedPts = 0;
      }

      const rawCode = item.problem_code || prob?.code || item.problem_label;
      return {
        questionNumber,
        item,
        problem: prob,
        code: formatProblemCode(rawCode),
        status,
        isFlagged: flaggedSet.has(item.problem_id),
        earnedPts,
        maxPts,
      };
    });
  }, [reviewItems, contest.problems, problemById, problemByCode, totalWeight, flaggedSet]);

  const counts = useMemo(() => {
    let correct = 0;
    let wrong = 0;
    let partial = 0;
    let unanswered = 0;
    let flagged = 0;
    let hasPartialCapableFormat = false;

    for (const c of cards) {
      if (c.status === 'correct') correct += 1;
      else if (c.status === 'wrong') wrong += 1;
      else if (c.status === 'partial') partial += 1;
      else if (c.status === 'unanswered') unanswered += 1;
      if (c.isFlagged) flagged += 1;

      const fmt = c.item.format ?? c.problem?.format;
      const qf = c.item.question_format ?? c.problem?.question_format;
      if (fmt === 'ESSAY' || qf === 'kompleks_bs') {
        hasPartialCapableFormat = true;
      }
    }

    return {
      all: cards.length,
      correct,
      wrong,
      partial,
      unanswered,
      flagged,
      showPartialChip: partial > 0 || hasPartialCapableFormat,
    };
  }, [cards]);

  // Zero-query Per-Domain Accuracy Summary derived strictly from `cards`
  const domainSummaries = useMemo(() => {
    const acc = new Map<
      EconomicsDomain,
      { domain: EconomicsDomain; count: number; earnedEq: number; earnedPts: number; maxPts: number }
    >();
    for (const c of cards) {
      const dom = (c.item.domain ?? c.problem?.domain ?? 'microeconomics') as EconomicsDomain;
      const prev = acc.get(dom) ?? {
        domain: dom,
        count: 0,
        earnedEq: 0,
        earnedPts: 0,
        maxPts: 0,
      };
      const ratio = c.maxPts > 0 ? Math.max(0, Math.min(1, c.earnedPts / c.maxPts)) : 0;
      prev.count += 1;
      prev.earnedEq += ratio;
      prev.earnedPts += c.earnedPts;
      prev.maxPts += c.maxPts;
      acc.set(dom, prev);
    }

    return Array.from(acc.values())
      .map((entry) => ({
        domain: entry.domain,
        count: entry.count,
        earnedDisplay: formatNormalizedScore(Math.round(entry.earnedEq * 100) / 100),
        pct: entry.maxPts > 0 ? Math.round((entry.earnedPts / entry.maxPts) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain));
  }, [cards]);

  const lowestFocusDomain = useMemo(() => {
    if (domainSummaries.length < 2) return null;
    const sortedByPct = [...domainSummaries].sort(
      (a, b) => a.pct - b.pct || b.count - a.count || a.domain.localeCompare(b.domain)
    );
    const lowest = sortedByPct[0];
    return lowest && lowest.pct < 75 ? lowest : null;
  }, [domainSummaries]);

  const missedProblemIds = useMemo(
    () =>
      cards
        .filter(
          (c) =>
            (c.status === 'wrong' || c.status === 'unanswered' || c.status === 'partial') &&
            Boolean(c.item.problem_id)
        )
        .map((c) => c.item.problem_id),
    [cards]
  );

  const allMissedAlreadySaved = useMemo(
    () =>
      missedProblemIds.length > 0 &&
      missedProblemIds.every((pid) => savedMistakeIds.has(pid)),
    [missedProblemIds, savedMistakeIds]
  );

  const handleSaveMistakesToNotebook = async () => {
    if (!userId || isVirtual || savingMistakes || missedProblemIds.length === 0) return;
    setSavingMistakes(true);
    setMistakeSaveErr(null);
    setMistakeSaveNotice(null);
    try {
      const res = await fetch(`/api/contests/${encodeURIComponent(contest.id)}/save-mistakes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ problemIds: missedProblemIds }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        savedCount?: number;
        problemIds?: string[];
        error?: string;
      };
      if (!res.ok) {
        setMistakeSaveErr(
          json.error ||
            pick(
              uiLang,
              'Gagal menyimpan ke Buku Kesalahan.',
              'Failed to save missed questions to Mistake Notebook.'
            )
        );
        return;
      }
      const returnedIds = Array.isArray(json.problemIds) ? json.problemIds : missedProblemIds;
      setSavedMistakeIds((prev) => {
        const next = new Set(prev);
        for (const id of returnedIds) next.add(id);
        return next;
      });
      invalidateCachePrefix('user:');
      setMistakeSaveNotice(
        pick(
          uiLang,
          `${json.savedCount ?? returnedIds.length} soal disimpan ke Buku Kesalahan Anda.`,
          `Saved ${json.savedCount ?? returnedIds.length} question(s) to your Mistake Notebook.`
        )
      );
    } catch (err) {
      setMistakeSaveErr(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setSavingMistakes(false);
    }
  };

  const effectiveTimings = questionTimings ?? participant?.question_timings ?? null;

  const slowestQuestions = useMemo(
    () =>
      computeSlowestQuestions(
        cards.map((c) => ({ questionNumber: c.questionNumber, problemId: c.item.problem_id })),
        effectiveTimings
      ),
    [cards, effectiveTimings]
  );

  const jumpToReviewQuestion = (questionNumber: number) => {
    setFilter('all');
    setDomainFilter(null);
    window.setTimeout(() => {
      const el = document.getElementById(`review-q-${questionNumber}`);
      if (el) {
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
      }
    }, 40);
  };

  const handleCopyShareSummary = async () => {
    const resolvedTitle = resolveLocalizedField(
      uiLang === 'id' ? contest.title_id : contest.title_en,
      uiLang === 'id' ? contest.title_en : contest.title_id,
      contest.slug,
      { primaryLang: uiLang, code: contest.slug }
    );
    const totalScore =
      typeof normalizedScore === 'number' && Number.isFinite(normalizedScore)
        ? normalizedScore
        : cards.reduce((acc, c) => acc + c.earnedPts, 0);
    const durSec =
      typeof participant?.duration_seconds === 'number'
        ? participant.duration_seconds
        : typeof participant?.penalty_minutes === 'number'
          ? participant.penalty_minutes * 60
          : null;

    const text = formatShareSummary({
      contestTitle: resolvedTitle.text,
      slug: contest.slug,
      normalizedScore: Math.min(100, Math.max(0, Math.round(totalScore * 100) / 100)),
      correctCount: counts.correct,
      wrongCount: counts.wrong,
      partialCount: counts.partial,
      unansweredCount: counts.unanswered,
      durationSeconds: durSec,
      rated: Boolean(contest.rated && !isVirtual),
      eloStatus: participant?.elo_status ?? null,
      eloDelta: participant?.elo_delta ?? null,
      locale: uiLang,
    });

    let copied = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied && typeof document !== 'undefined') {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', 'true');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.pointerEvents = 'none';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedSummary(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedSummary(false);
      }, 2000);
    }
  };

  const filteredCards = useMemo(() => {
    return cards.filter((c) => {
      if (domainFilter) {
        const dom = (c.item.domain ?? c.problem?.domain ?? 'microeconomics') as EconomicsDomain;
        if (dom !== domainFilter) return false;
      }
      if (filter === 'all') return true;
      if (filter === 'flagged') return c.isFlagged;
      return c.status === filter;
    });
  }, [cards, filter, domainFilter]);

  const toggleEditorial = (problemId: string) => {
    setOpenEditorials((prev) => ({ ...prev, [problemId]: !prev[problemId] }));
  };

  return (
    <div className="mt-4 space-y-4 border-t border-[var(--border-hairline)] pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="eyebrow">
          {pick(uiLang, 'Hasil & Pembahasan', 'Results & Review')} ({cards.length})
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 1-Click Shareable Plain-Text Summary (Zero Server Requests) */}
          <button
            type="button"
            onClick={() => void handleCopyShareSummary()}
            className="inline-flex items-center gap-1.5 rounded-sm border border-[var(--border-strong)] bg-[var(--surface-card)] px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:border-[var(--accent-primary)] hover:text-gold"
          >
            {copiedSummary ? (
              <Check className="h-3.5 w-3.5 text-ac" strokeWidth={2} />
            ) : (
              <Copy className="h-3.5 w-3.5 text-muted" strokeWidth={1.6} />
            )}
            <span>
              {copiedSummary ? t(uiLang, 'contest_copied') : t(uiLang, 'contest_copy_summary')}
            </span>
          </button>

          {/* One-Click Save Missed Questions to Mistake Notebook */}
          {!isVirtual && userId && missedProblemIds.length > 0 && (
            <button
              type="button"
              disabled={savingMistakes || allMissedAlreadySaved}
              onClick={() => void handleSaveMistakesToNotebook()}
              className={`inline-flex items-center gap-1.5 rounded-sm border px-3 py-1.5 text-xs font-medium transition-colors ${
                allMissedAlreadySaved
                  ? 'border-[#8EB297]/60 bg-[#DCECE2]/40 text-[#1B3A29] dark:border-[#34644B] dark:bg-[#214231]/50 dark:text-[#A6D8B4]'
                  : 'border-[var(--accent-primary)]/60 bg-[var(--accent-gold-soft)] text-fg hover:border-[var(--accent-primary)]'
              }`}
            >
              {allMissedAlreadySaved ? (
                <Check className="h-3.5 w-3.5 text-ac" strokeWidth={2} />
              ) : (
                <BookMarked className="h-3.5 w-3.5 text-[var(--accent-primary)]" strokeWidth={1.6} />
              )}
              <span>
                {savingMistakes
                  ? pick(uiLang, 'Menyimpan…', 'Saving…')
                  : allMissedAlreadySaved
                    ? pick(uiLang, 'Tersimpan di Buku Kesalahan', 'Saved to Mistake Notebook')
                    : pick(
                        uiLang,
                        `Simpan ${missedProblemIds.length} Soal Salah ke Buku Kesalahan`,
                        `Save ${missedProblemIds.length} Missed to Mistake Notebook`
                      )}
              </span>
            </button>
          )}
        </div>
      </div>

      {mistakeSaveNotice && (
        <div
          role="status"
          className="border-l-2 border-ac bg-ac/10 px-3 py-2 text-xs text-ac"
        >
          {mistakeSaveNotice}
        </div>
      )}
      {mistakeSaveErr && (
        <div
          role="alert"
          className="border-l-2 border-wa bg-wa/10 px-3 py-2 text-xs text-wa"
        >
          {mistakeSaveErr}
        </div>
      )}

      {/* Zero-Query Per-Domain Accuracy Summary Pills + Clickable Domain Filter */}
      {domainSummaries.length > 0 && (
        <div className="space-y-2 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {domainSummaries.map((d) => {
              const isSelected = domainFilter === d.domain;
              const tierClass =
                d.pct >= 75
                  ? 'border-[#8EB297] bg-[#DCECE2]/50 text-[#1B3A29] dark:border-[#34644B] dark:bg-[#214231]/55 dark:text-[#A6D8B4]'
                  : d.pct >= 50
                    ? 'border-[#B88B2B] bg-[#F5E6C4]/50 text-[#5E420C] dark:border-[#C89B3C] dark:bg-[#6B4E16]/55 dark:text-[#FAF0D7]'
                    : 'border-[#C95B4C]/60 bg-[#C95B4C]/12 text-[#B24336] dark:text-[#E6887B]';

              return (
                <button
                  key={d.domain}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() =>
                    setDomainFilter((prev) => (prev === d.domain ? null : d.domain))
                  }
                  className={`mono inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-[11px] font-medium tabular-nums transition-colors ${tierClass} ${
                    isSelected
                      ? 'ring-2 ring-[var(--accent-primary)] ring-offset-1 ring-offset-[var(--surface-recessed)]'
                      : 'hover:opacity-90'
                  }`}
                >
                  <span>{domainLabel(uiLang, d.domain)}</span>
                  <span className="font-semibold">
                    {d.earnedDisplay}/{d.count} ({d.pct}%)
                  </span>
                </button>
              );
            })}

            {domainFilter && (
              <button
                type="button"
                onClick={() => setDomainFilter(null)}
                className="mono rounded-sm border border-[var(--border-strong)] bg-[var(--surface-card)] px-2.5 py-1 text-[11px] font-medium text-fg hover:border-[var(--accent-primary)]"
              >
                {pick(uiLang, 'Semua Domain', 'All Domains')}
              </button>
            )}
          </div>

          {lowestFocusDomain && (
            <p className="text-xs text-muted">
              <span className="font-medium text-fg">
                {pick(uiLang, 'Fokus latihan:', 'Study focus:')}
              </span>{' '}
              {domainLabel(uiLang, lowestFocusDomain.domain)}{' '}
              <span className="mono tabular-nums">({lowestFocusDomain.pct}%)</span>
            </p>
          )}

          {slowestQuestions && slowestQuestions.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-[var(--border-hairline)] pt-2 text-xs text-muted">
              <span className="inline-flex items-center gap-1 font-medium text-fg">
                <Clock className="h-3.5 w-3.5 text-[var(--accent-primary)]" strokeWidth={1.6} />
                <span>{t(uiLang, 'contest_longest_time')}</span>
              </span>
              {slowestQuestions.map((sq, idx) => (
                <React.Fragment key={sq.problemId}>
                  <button
                    type="button"
                    onClick={() => jumpToReviewQuestion(sq.questionNumber)}
                    className="mono rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2 py-0.5 text-[11px] text-fg tabular-nums transition-colors hover:border-[var(--accent-primary)] hover:text-gold"
                  >
                    {uiLang === 'id'
                      ? `Soal #${sq.questionNumber} (${formatDurationCompact(sq.seconds, 'id')})`
                      : `Q#${sq.questionNumber} (${formatDurationCompact(sq.seconds, 'en')})`}
                  </button>
                  {idx < slowestQuestions.length - 1 && (
                    <span className="text-subtle" aria-hidden="true">
                      ,
                    </span>
                  )}
                </React.Fragment>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Compact Status Filter Chip Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              { key: 'all' as ReviewFilter, label: pick(uiLang, 'Semua', 'All'), count: counts.all },
              {
                key: 'correct' as ReviewFilter,
                label: pick(uiLang, 'Benar', 'Correct'),
                count: counts.correct,
              },
              {
                key: 'wrong' as ReviewFilter,
                label: pick(uiLang, 'Salah', 'Wrong'),
                count: counts.wrong,
              },
              ...(counts.showPartialChip
                ? [
                    {
                      key: 'partial' as ReviewFilter,
                      label: pick(uiLang, 'Sebagian', 'Partial'),
                      count: counts.partial,
                    },
                  ]
                : []),
              {
                key: 'unanswered' as ReviewFilter,
                label: pick(uiLang, 'Tidak Dijawab', 'Unanswered'),
                count: counts.unanswered,
              },
              {
                key: 'flagged' as ReviewFilter,
                label: pick(uiLang, 'Ragu-Ragu', 'Flagged'),
                count: counts.flagged,
              },
            ] as const
          ).map((chip) => {
            const active = filter === chip.key;
            return (
              <button
                key={chip.key}
                type="button"
                onClick={() => setFilter(chip.key)}
                className={`mono rounded-sm border px-2.5 py-1 text-[11px] font-medium tabular-nums outline-none transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-primary)] ${
                  active
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-gold-soft)] text-fg'
                    : 'border-[var(--border-hairline)] bg-[var(--surface-card)] text-muted hover:text-fg'
                }`}
              >
                {chip.label} ({chip.count})
              </button>
            );
          })}
        </div>
      </div>

      {filteredCards.length === 0 ? (
        <p className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-6 text-center text-xs text-muted">
          {pick(uiLang, 'Tidak ada soal pada filter ini.', 'No questions match this filter.')}
        </p>
      ) : (
        <div className="space-y-4">
          {filteredCards.map((card) => {
            const { questionNumber, item, problem, code, status, isFlagged, earnedPts, maxPts } =
              card;

            const fmt = item.format ?? problem?.format ?? 'MCQ';
            const qf = normalizeQuestionFormat(
              item.question_format ?? problem?.question_format,
              fmt
            );
            const statements = item.statements ?? problem?.statements ?? null;
            const publicSpec = item.public_spec ?? problem?.public_spec ?? null;
            const formatPayload = item.format_payload ?? problem?.format_payload ?? null;
            const essayParts = item.essay_parts ?? problem?.essay_parts ?? null;
            const domain = item.domain ?? problem?.domain ?? null;
            const diagramConfig = normalizeDiagramConfig(
              item.statement_diagram_config ?? problem?.statement_diagram_config
            );

            const resolvedTitle = resolveLocalizedTitle(
              {
                code,
                title_id: statements?.id?.title,
                title_en: statements?.en?.title,
              },
              uiLang
            );
            const content = resolveProblemContent(
              { code, statements: statements ?? undefined },
              uiLang
            ).statement;
            const editorial = resolveLocalizedField(
              uiLang === 'id' ? item.editorial_id : item.editorial_en,
              uiLang === 'id' ? item.editorial_en : item.editorial_id,
              '',
              { primaryLang: uiLang }
            ).text;
            const editorialOpen = Boolean(openEditorials[item.problem_id]);

            const borderAccent =
              status === 'correct'
                ? 'border-l-ac'
                : status === 'wrong'
                  ? 'border-l-wa'
                  : status === 'partial' || status === 'pending'
                    ? 'border-l-gold'
                    : 'border-l-[var(--border-strong)]';

            const badgeClass =
              status === 'correct'
                ? 'bg-ac text-[#111410]'
                : status === 'wrong'
                  ? 'bg-wa text-[#F0EDE4]'
                  : status === 'partial' || status === 'pending'
                    ? 'bg-gold text-[#141A10]'
                    : 'bg-[var(--surface-recessed)] text-muted border border-[var(--border-hairline)]';

            const questionSeconds =
              effectiveTimings && typeof effectiveTimings[item.problem_id] === 'number'
                ? effectiveTimings[item.problem_id]
                : 0;

            return (
              <article
                key={`${item.problem_id}-${questionNumber}`}
                id={`review-q-${questionNumber}`}
                className={`scroll-mt-[calc(var(--header-h,64px)+1rem)] rounded-[2px] border border-[var(--border-hairline)] border-l-[3px] bg-[var(--surface-card)] p-4 sm:p-5 ${borderAccent}`}
              >
                {/* Header Row: 1..N badge, localized title, tags, status, Ragu-Ragu, normalized pts */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`mono inline-flex h-6 min-w-[26px] shrink-0 items-center justify-center rounded-sm px-1.5 text-xs font-semibold tabular-nums ${badgeClass}`}
                      >
                        {questionNumber}
                      </span>
                      <h3 className="font-serif text-base font-semibold text-fg">
                        {resolvedTitle.text}
                      </h3>
                      <LangFallbackBadge
                        isFallback={resolvedTitle.isFallback}
                        sourceLang={resolvedTitle.sourceLang}
                        uiLang={uiLang}
                      />
                    </div>
                    <div className="mono flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
                      <span>{code}</span>
                      {domain && (
                        <>
                          <span>·</span>
                          <span>{domainLabel(uiLang, domain)}</span>
                        </>
                      )}
                      {qf !== 'standard' && (
                        <>
                          <span>·</span>
                          <span>{questionFormatLabel(qf, fmt, uiLang)}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="mono flex flex-wrap items-center gap-2 text-xs tabular-nums">
                    {questionSeconds > 0 && (
                      <span
                        title={pick(uiLang, 'Waktu pengerjaan soal', 'Active time on question')}
                        className="inline-flex items-center gap-1 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-2 py-0.5 text-[11px] text-muted"
                      >
                        <Clock className="h-3 w-3 shrink-0" strokeWidth={1.6} />
                        <span>{formatDurationCompact(questionSeconds, uiLang)}</span>
                      </span>
                    )}

                    {isFlagged && (
                      <span className="inline-flex items-center gap-1 rounded-sm border border-[#B88B2B] bg-[#F5E6C4] px-2 py-0.5 text-[10px] font-medium text-[#5E420C] dark:border-[#C89B3C] dark:bg-[#6B4E16] dark:text-[#FAF0D7]">
                        <Flag className="h-2.5 w-2.5" />
                        {pick(uiLang, 'Ragu-Ragu', 'Flagged')}
                      </span>
                    )}

                    {status === 'correct' && (
                      <span className="inline-flex items-center gap-1 rounded-sm border border-[#8EB297] bg-[#DCECE2] px-2 py-0.5 text-[11px] font-semibold text-[#1B3A29] dark:border-[#34644B] dark:bg-[#214231] dark:text-[#A6D8B4]">
                        <Check className="h-3 w-3" strokeWidth={2.2} />
                        {pick(uiLang, 'Benar', 'Correct')}
                      </span>
                    )}
                    {status === 'wrong' && (
                      <span className="inline-flex items-center gap-1 rounded-sm border border-[#C95B4C]/60 bg-[#C95B4C]/15 px-2 py-0.5 text-[11px] font-semibold text-[#B24336] dark:text-[#E6887B]">
                        <X className="h-3 w-3" strokeWidth={2.2} />
                        {pick(uiLang, 'Salah', 'Wrong')}
                      </span>
                    )}
                    {status === 'partial' && (
                      <span className="inline-flex items-center gap-1 rounded-sm border border-[#C89B3C]/60 bg-[#C89B3C]/15 px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-primary)]">
                        {typeof item.correct_count === 'number' &&
                        typeof item.total_count === 'number' &&
                        item.total_count > 0
                          ? pick(
                              uiLang,
                              `Sebagian (${item.correct_count}/${item.total_count})`,
                              `Partial (${item.correct_count}/${item.total_count})`
                            )
                          : pick(uiLang, 'Sebagian', 'Partial')}
                      </span>
                    )}
                    {status === 'unanswered' && (
                      <span className="inline-flex items-center gap-1 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-2 py-0.5 text-[11px] font-medium text-muted">
                        <Minus className="h-3 w-3" />
                        {pick(uiLang, 'Tidak Dijawab', 'Unanswered')}
                      </span>
                    )}
                    {status === 'pending' && (
                      <span className="inline-flex items-center gap-1 rounded-sm border border-[#C89B3C]/60 bg-[#C89B3C]/15 px-2 py-0.5 text-[11px] font-medium text-[var(--accent-primary)]">
                        {pick(uiLang, 'Menunggu Penilaian', 'Pending Grading')}
                      </span>
                    )}

                    <span className="font-semibold text-fg">
                      {formatNormalizedScore(earnedPts)} / {formatNormalizedScore(maxPts)}{' '}
                      {pick(uiLang, 'poin', 'pts')}
                    </span>
                  </div>
                </div>

                {/* Full Question Context: Scenario Statement + OSN Block + Diagram */}
                <div className="problem-prose mt-3.5 space-y-3.5 text-sm text-fg">
                  {(() => {
                    const isLegacyTwoPartCauseEffect =
                      qf === 'sebab_akibat' && !hasSebabAkibatPremise(formatPayload);
                    return (
                      <>
                        {content.body && !isLegacyTwoPartCauseEffect && (
                          <MarkdownMath content={content.body} />
                        )}
                        <OsnStatementBlock
                          problemFormat={fmt}
                          questionFormat={qf}
                          formatPayload={formatPayload}
                          statementLang={uiLang}
                          fallbackStatement={isLegacyTwoPartCauseEffect ? content.body : ''}
                        />
                      </>
                    );
                  })()}
                  {diagramConfig && (
                    <div className="my-3">
                      <InteractiveEconDiagram config={diagramConfig} readOnly />
                    </div>
                  )}
                </div>

                {/* Full Visual Options & Answer Keys */}
                <div className="mt-4">
                  {/* A. MCQ / Cause & Effect / Multi-Statement */}
                  {fmt === 'MCQ' && qf !== 'kompleks_bs' && (() => {
                    const options =
                      qf === 'sebab_akibat'
                        ? getSebabAkibatOptions()
                        : qf === 'kompleks_1234'
                          ? getKompleks1234Options()
                          : publicSpec?.format === 'MCQ'
                            ? publicSpec.options
                            : [];
                    const userPickedSet = new Set(
                      (item.answer_text ?? '')
                        .split(',')
                        .map((s) => s.trim().toUpperCase())
                        .filter(Boolean)
                    );
                    const correctKeySet = new Set(
                      (item.correct_option ?? '')
                        .split(',')
                        .map((s) => s.trim().toUpperCase())
                        .filter(Boolean)
                    );

                    if (options.length === 0) {
                      return (
                        <div className="mono flex flex-wrap items-center gap-4 text-xs">
                          <span>
                            {pick(uiLang, 'Jawaban Anda:', 'Your Answer:')}{' '}
                            <strong className="text-fg">
                              {item.answer_text || pick(uiLang, 'Tidak Dijawab', 'Unanswered')}
                            </strong>
                          </span>
                          {item.correct_option && (
                            <span>
                              {pick(uiLang, 'Kunci Benar:', 'Correct Key:')}{' '}
                              <strong className="text-ac">{item.correct_option}</strong>
                            </span>
                          )}
                        </div>
                      );
                    }

                    return (
                      <div className="space-y-2">
                        {options.map((opt) => {
                          const optId = opt.id.toUpperCase();
                          const isKey = correctKeySet.has(optId);
                          const isUserPick = userPickedSet.has(optId);
                          const isWrongPick = isUserPick && !isKey;
                          const labelText = resolveLocalizedField(
                            uiLang === 'id' ? opt.labelId : opt.labelEn,
                            uiLang === 'id' ? opt.labelEn : opt.labelId,
                            opt.id,
                            { primaryLang: uiLang }
                          ).text;

                          let boxClass =
                            'border-[var(--border-hairline)] bg-[var(--surface-canvas)] text-fg';
                          if (isKey) {
                            boxClass =
                              'border-[#8EB297] bg-[#DCECE2]/55 text-fg dark:border-[#34644B] dark:bg-[#214231]/55';
                          } else if (isWrongPick) {
                            boxClass =
                              'border-[#C95B4C]/70 bg-[#C95B4C]/12 text-fg dark:border-[#C95B4C]/70';
                          }

                          return (
                            <div
                              key={opt.id}
                              className={`flex flex-wrap items-start justify-between gap-2 rounded-sm border px-3 py-2.5 text-sm ${boxClass}`}
                            >
                              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                <span
                                  className={`mono mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border text-[11px] font-semibold ${
                                    isKey
                                      ? 'border-[#34644B] bg-[#3A7548] text-white dark:bg-[#5F9E6B] dark:text-[#0C0F0D]'
                                      : isWrongPick
                                        ? 'border-[#C95B4C] bg-[#C95B4C] text-white'
                                        : 'border-[var(--border-hairline)] text-muted'
                                  }`}
                                >
                                  {opt.id}
                                </span>
                                <span className="min-w-0 flex-1">
                                  <MarkdownMath content={labelText} inline />
                                </span>
                              </div>

                              <div className="mono flex shrink-0 items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider">
                                {isKey && (
                                  <span className="inline-flex items-center gap-1 text-ac">
                                    <Check className="h-3 w-3" strokeWidth={2.2} />
                                    {pick(uiLang, 'Kunci Benar', 'Correct Key')}
                                  </span>
                                )}
                                {isUserPick && (
                                  <span
                                    className={`inline-flex items-center gap-1 ${
                                      isKey ? 'text-ac' : 'text-wa'
                                    }`}
                                  >
                                    {!isKey && <X className="h-3 w-3" strokeWidth={2.2} />}
                                    {pick(uiLang, 'Jawaban Anda', 'Your Answer')}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}

                  {/* B. Kompleks Benar-Salah (Per-Row Comparison) */}
                  {fmt === 'MCQ' && qf === 'kompleks_bs' && (() => {
                    const bsPayload = parseKompleksBsPayload(formatPayload);
                    const count = bsPayload.statements.length;
                    const userMap = parseBsCharsMap(item.answer_text, count);
                    const keyMap = parseBsCharsMap(item.correct_option, count);

                    return (
                      <div className="peak-scroll overflow-x-auto rounded-sm border border-[var(--border-hairline)]">
                        <table className="tbl text-xs">
                          <thead>
                            <tr>
                              <th className="w-8">#</th>
                              <th>{pick(uiLang, 'Pernyataan', 'Statement')}</th>
                              <th className="w-24 text-center">
                                {pick(uiLang, 'Jawaban Anda', 'Your Pick')}
                              </th>
                              <th className="w-24 text-center">
                                {pick(uiLang, 'Kunci', 'Key')}
                              </th>
                              <th className="w-12 text-center">{pick(uiLang, 'Hasil', 'Res')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {bsPayload.statements.map((stmt, rIdx) => {
                              const text = resolveLocalizedField(
                                uiLang === 'id' ? stmt.id : stmt.en,
                                uiLang === 'id' ? stmt.en : stmt.id,
                                '',
                                { primaryLang: uiLang }
                              ).text;
                              const uVal = userMap[rIdx];
                              const kVal = keyMap[rIdx];
                              const rowPass = Boolean(uVal && kVal && uVal === kVal);
                              const fmtVal = (v: 'T' | 'F' | undefined) =>
                                v === 'T'
                                  ? pick(uiLang, 'Benar', 'True')
                                  : v === 'F'
                                    ? pick(uiLang, 'Salah', 'False')
                                    : '—';

                              return (
                                <tr key={rIdx}>
                                  <td className="mono text-muted tabular-nums">{rIdx + 1}</td>
                                  <td className="text-fg">
                                    <MarkdownMath content={text} inline />
                                  </td>
                                  <td
                                    className={`mono text-center font-medium ${
                                      !uVal ? 'text-subtle' : rowPass ? 'text-ac' : 'text-wa'
                                    }`}
                                  >
                                    {fmtVal(uVal)}
                                  </td>
                                  <td className="mono text-center font-semibold text-ac">
                                    {fmtVal(kVal)}
                                  </td>
                                  <td className="text-center">
                                    {!uVal ? (
                                      <Minus className="mx-auto h-3.5 w-3.5 text-subtle" />
                                    ) : rowPass ? (
                                      <Check className="mx-auto h-3.5 w-3.5 text-ac" strokeWidth={2.2} />
                                    ) : (
                                      <X className="mx-auto h-3.5 w-3.5 text-wa" strokeWidth={2.2} />
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    );
                  })()}

                  {/* C. Essay (Multi-Part or Legacy) + Rubric Feedback */}
                  {fmt === 'ESSAY' && (() => {
                    const parts = isMultiPartEssay(essayParts) ? essayParts! : [];
                    const answersMap: Record<string, string> = (() => {
                      if (item.essay_answers && typeof item.essay_answers === 'object') {
                        return item.essay_answers;
                      }
                      if (item.answer_text?.trim().startsWith('{')) {
                        try {
                          const parsed = JSON.parse(item.answer_text) as unknown;
                          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                            return parsed as Record<string, string>;
                          }
                        } catch {
                          // fallback
                        }
                      }
                      return { legacy: item.answer_text || '' };
                    })();

                    return (
                      <div className="space-y-3">
                        {parts.length > 0 ? (
                          <div className="space-y-2.5">
                            {parts.map((part) => {
                              const promptText = resolveLocalizedField(
                                uiLang === 'id' ? part.prompt_id : part.prompt_en,
                                uiLang === 'id' ? part.prompt_en : part.prompt_id,
                                '',
                                { primaryLang: uiLang }
                              ).text;
                              const ans = (answersMap[part.id] ?? '').trim();
                              return (
                                <div
                                  key={part.id}
                                  className="space-y-1.5 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-3 text-xs"
                                >
                                  <div className="mono flex items-center justify-between text-[11px] font-semibold text-[var(--accent-primary)]">
                                    <span>
                                      {pick(uiLang, `Bagian (${part.label})`, `Part (${part.label})`)}
                                    </span>
                                    <span className="text-muted tabular-nums">
                                      [{part.max_points} {pick(uiLang, 'poin', 'pts')}]
                                    </span>
                                  </div>
                                  {promptText && (
                                    <div className="text-muted">
                                      <MarkdownMath content={promptText} />
                                    </div>
                                  )}
                                  <div className="border-t border-[var(--border-hairline)] pt-2">
                                    <div className="mono mb-1 text-[10px] uppercase tracking-wider text-subtle">
                                      {pick(uiLang, 'Jawaban Anda', 'Your Answer')}
                                    </div>
                                    <p className="whitespace-pre-wrap text-fg">
                                      {ans || pick(uiLang, '(Tidak dijawab)', '(Left blank)')}
                                    </p>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-3 text-xs">
                            <div className="mono mb-1 text-[10px] uppercase tracking-wider text-subtle">
                              {pick(uiLang, 'Jawaban Esai Anda', 'Your Essay Response')}
                            </div>
                            <p className="whitespace-pre-wrap text-fg">
                              {answersMap.legacy ||
                                item.answer_text ||
                                pick(uiLang, '(Tidak dijawab)', '(Left blank)')}
                            </p>
                          </div>
                        )}

                        {item.submission_id && (
                          <EssayReviewPanel
                            submissionId={item.submission_id}
                            targetTable="contest_submissions"
                            problemId={item.problem_id}
                            contestId={contest.id}
                            essayParts={essayParts}
                            essayPartKeys={item.essay_part_keys ?? null}
                            editorial={editorial || null}
                            initialReview={parseStoredEssayReview(item.ai_review)}
                            autoRun={false}
                            uiLang={uiLang}
                            statementLang={uiLang}
                            onReviewUpdated={onEssayGraded ? () => onEssayGraded() : undefined}
                          />
                        )}
                      </div>
                    );
                  })()}

                  {/* D. Legacy Numeric Fallback */}
                  {fmt === 'NUMERIC' && (
                    <div className="mono flex flex-wrap items-center gap-4 text-xs">
                      <span>
                        {pick(uiLang, 'Jawaban Anda:', 'Your Answer:')}{' '}
                        <strong
                          className={
                            status === 'correct'
                              ? 'text-ac'
                              : status === 'wrong'
                                ? 'text-wa'
                                : 'text-muted'
                          }
                        >
                          {item.answer_text || pick(uiLang, 'Tidak Dijawab', 'Unanswered')}
                        </strong>
                      </span>
                      {item.correct_option && (
                        <span>
                          {pick(uiLang, 'Kunci Benar:', 'Correct Key:')}{' '}
                          <strong className="text-ac">{item.correct_option}</strong>
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Official Editorial Toggle (Zero White Click Focus Rectangle) & Report Trigger */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-3">
                  {editorial ? (
                    <button
                      type="button"
                      onClick={() => toggleEditorial(item.problem_id)}
                      aria-expanded={editorialOpen}
                      className="inline-flex items-center gap-1.5 rounded-sm px-1.5 py-1 text-xs font-medium text-[var(--accent-primary)] outline-none transition-colors hover:underline focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-primary)]"
                    >
                      <span>
                        {pick(uiLang, 'Lihat Pembahasan Resmi', 'View Official Editorial')}
                      </span>
                      {editorialOpen ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                  ) : (
                    <span className="text-xs text-subtle">
                      {pick(uiLang, 'Pembahasan belum tersedia.', 'No official editorial provided.')}
                    </span>
                  )}

                  <ReportProblemButton
                    problemId={item.problem_id}
                    problemCode={code}
                    nextPath={`/contests/${contest.slug}`}
                  />
                </div>

                {editorial && editorialOpen && (
                  <div className="mt-3 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-4">
                    <div className="eyebrow mb-2">
                      {pick(uiLang, 'Pembahasan Resmi', 'Official Editorial')}
                    </div>
                    <div className="problem-prose text-sm">
                      <MarkdownMath content={editorial} />
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
