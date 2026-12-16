'use client';

import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronsUpDown, X } from 'lucide-react';
import {
  DAILY_TIER_META,
  groupAnswersByTier,
  normalizeDailyAnswer,
} from '@/lib/daily-matcher';
import { pick } from '@/lib/i18n/dictionary';
import type {
  DailyAnswerBankPrompt,
  DailyAnswerEntry,
  DailyPositiveTier,
  DailyPromptPublic,
  DailyRoundResult,
  UiLanguage,
} from '@/lib/types';

interface PostRunAnswerExplorerProps {
  prompts: DailyPromptPublic[];
  rounds: DailyRoundResult[];
  answerBankByRound: DailyAnswerBankPrompt[] | null;
  sampleTopByRound: string[][] | null;
  uiLang: UiLanguage;
}

function tierTextColor(tier: DailyPositiveTier): string {
  switch (tier) {
    case 100:
      return 'text-gold';
    case 85:
    case 60:
      return 'text-ac';
    case 30:
      return 'text-fg';
    case 15:
      return 'text-gold/85';
    case 10:
      return 'text-muted';
  }
}

function isPlayerMatchedEntry(entry: DailyAnswerEntry, round: DailyRoundResult | undefined): boolean {
  if (!round?.matchedCanonical) return false;
  const target = normalizeDailyAnswer(round.matchedCanonical);
  if (!target) return false;
  if (normalizeDailyAnswer(entry.canonical) === target) return true;
  return entry.aliases.some((alias) => normalizeDailyAnswer(alias) === target);
}

export function PostRunAnswerExplorer({
  prompts,
  rounds,
  answerBankByRound,
  sampleTopByRound,
  uiLang,
}: PostRunAnswerExplorerProps) {
  // Round 1 expanded by default once the full bank unlocks
  const [openRounds, setOpenRounds] = useState<Record<number, boolean>>({ 0: true });
  const [selectedChipByRound, setSelectedChipByRound] = useState<
    Record<number, DailyAnswerEntry | null>
  >({});

  const hasFullBank = Boolean(answerBankByRound && answerBankByRound.length > 0);

  const groupedByRound = useMemo(() => {
    if (!answerBankByRound) return null;
    const map = new Map<number, { total: number; groups: ReturnType<typeof groupAnswersByTier> }>();
    for (const bank of answerBankByRound) {
      const groups = groupAnswersByTier(bank.answers);
      const total = groups.reduce((acc, g) => acc + g.entries.length, 0);
      map.set(bank.index, { total, groups });
    }
    return map;
  }, [answerBankByRound]);

  const allExpanded =
    hasFullBank && prompts.every((pr) => Boolean(openRounds[pr.index]));

  const toggleAll = () => {
    const nextState: Record<number, boolean> = {};
    for (const pr of prompts) {
      nextState[pr.index] = !allExpanded;
    }
    setOpenRounds(nextState);
  };

  const toggleRound = (idx: number) => {
    setOpenRounds((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  return (
    <div className="mt-10 border-t border-line-strong/80 pt-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="eyebrow text-fg">
          {pick(uiLang, 'Buku Besar 7 Ronde & Daftar Jawaban', 'Seven-Round Ledger & Valid Answers')}
        </h3>
        {hasFullBank && (
          <button
            type="button"
            onClick={toggleAll}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted transition-colors hover:text-gold"
          >
            <ChevronsUpDown className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>
              {allExpanded
                ? pick(uiLang, 'Tutup semua', 'Collapse all')
                : pick(uiLang, 'Buka semua', 'Expand all')}
            </span>
          </button>
        )}
      </div>

      <div className="divide-y divide-line border-t border-line">
        {prompts.map((pr, idx) => {
          const r = rounds[idx];
          const meta = DAILY_TIER_META[r?.tier ?? 0];
          const roundBank = groupedByRound?.get(pr.index) ?? null;
          const isOpen = Boolean(openRounds[pr.index]);
          const selectedEntry = selectedChipByRound[pr.index] ?? null;
          const topExamples = sampleTopByRound?.[idx] ?? [];

          return (
            <div key={pr.index} className="py-4">
              {/* Clean Editorial Row */}
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2.5">
                    <span className="mono tabular-nums text-[11px] text-subtle">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <p className="text-xs text-muted">
                      {uiLang === 'id' ? pr.promptId : pr.promptEn}
                    </p>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1 pl-6">
                    <span className="font-serif text-base font-medium text-fg">
                      {r?.matchedCanonical ||
                        (r?.skipped
                          ? pick(uiLang, 'Dilewati', 'Skipped')
                          : r?.answerText
                            ? `"${r.answerText}"`
                            : pick(uiLang, 'Tidak terjawab', 'No answer'))}
                    </span>

                    <span
                      className={`mono text-[10px] font-medium uppercase tracking-[0.1em] ${
                        r && r.tier !== 0 ? tierTextColor(r.tier) : 'text-wa'
                      }`}
                    >
                      {uiLang === 'id' ? meta.labelId : meta.labelEn}
                    </span>

                    {r?.wasAutocorrected && r.matchedCanonical && r.answerText && (
                      <span className="text-[11px] text-subtle">
                        {pick(
                          uiLang,
                          `(dari "${r.answerText}")`,
                          `(autocorrected from "${r.answerText}")`
                        )}
                      </span>
                    )}
                  </div>

                  {/* Fallback 100-pt strip if full bank wasn't attached */}
                  {!roundBank && topExamples.length > 0 && (
                    <div className="mt-1.5 pl-6 text-[11px] text-subtle">
                      <span className="mono uppercase tracking-wider text-gold">+100:</span>{' '}
                      {topExamples.slice(0, 3).join(' · ')}
                    </div>
                  )}
                </div>

                <div
                  className={`mono tabular-nums shrink-0 text-sm font-medium ${
                    (r?.points ?? 0) === 100
                      ? 'text-gold'
                      : (r?.points ?? 0) > 0
                        ? 'text-ac'
                        : 'text-wa'
                  }`}
                >
                  +{r?.points ?? 0}
                </div>
              </div>

              {/* Expandable Full Answer Drawer */}
              {roundBank && (
                <div className="mt-2.5 pl-6">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={`daily-explorer-round-${pr.index}`}
                    onClick={() => toggleRound(pr.index)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-muted transition-colors hover:text-gold"
                  >
                    <span>
                      {pick(
                        uiLang,
                        `Lihat semua ${roundBank.total} jawaban`,
                        `View all ${roundBank.total} answers`
                      )}
                    </span>
                    <ChevronDown
                      strokeWidth={1.5}
                      className={`h-3.5 w-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {isOpen && (
                    <div
                      id={`daily-explorer-round-${pr.index}`}
                      className="mt-3 space-y-4 border-l border-line pl-4 pt-1"
                    >
                      {roundBank.groups.map((group) => {
                        const tMeta = DAILY_TIER_META[group.tier];
                        return (
                          <div key={group.tier} className="space-y-2">
                            <div className="flex items-baseline justify-between gap-2">
                              <span
                                className={`mono text-[10px] font-medium uppercase tracking-[0.12em] ${tierTextColor(
                                  group.tier
                                )}`}
                              >
                                +{group.tier} · {uiLang === 'id' ? tMeta.labelId : tMeta.labelEn}
                              </span>
                              <span className="mono tabular-nums text-[10px] text-subtle">
                                {group.entries.length}
                              </span>
                            </div>

                            <div className="flex flex-wrap gap-1.5">
                              {group.entries.map((entry) => {
                                const isMine = isPlayerMatchedEntry(entry, r);
                                const isSelected =
                                  selectedEntry?.canonical === entry.canonical &&
                                  selectedEntry?.tier === entry.tier;

                                return (
                                  <button
                                    key={`${group.tier}:${entry.canonical}`}
                                    type="button"
                                    onClick={() =>
                                      setSelectedChipByRound((prev) => ({
                                        ...prev,
                                        [pr.index]: isSelected ? null : entry,
                                      }))
                                    }
                                    onMouseEnter={() =>
                                      setSelectedChipByRound((prev) => ({
                                        ...prev,
                                        [pr.index]: entry,
                                      }))
                                    }
                                    title={uiLang === 'id' ? entry.noteId : entry.noteEn}
                                    className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-xs transition-colors focus:outline-none focus:border-gold ${
                                      isMine
                                        ? 'border-gold bg-gold/15 font-semibold text-fg'
                                        : isSelected
                                          ? 'border-line-strong bg-panel-alt text-fg'
                                          : 'border-line bg-transparent text-fg/80 hover:border-line-strong hover:bg-panel'
                                    }`}
                                  >
                                    <span>{entry.canonical}</span>
                                    {isMine && (
                                      <span className="mono text-[9px] font-medium uppercase tracking-[0.1em] text-gold">
                                        {pick(uiLang, 'Anda', 'You')}
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}

                      {/* Interactive Bilingual Fact Strip */}
                      <div className="border-t border-line/80 pt-3 text-xs">
                        {selectedEntry ? (
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-baseline gap-2">
                                <span className="font-serif text-sm font-medium text-fg">
                                  {selectedEntry.canonical}
                                </span>
                                <span
                                  className={`mono text-[10px] uppercase tracking-[0.1em] ${tierTextColor(
                                    selectedEntry.tier
                                  )}`}
                                >
                                  +{selectedEntry.tier}{' '}
                                  {uiLang === 'id'
                                    ? DAILY_TIER_META[selectedEntry.tier].labelId
                                    : DAILY_TIER_META[selectedEntry.tier].labelEn}
                                </span>
                              </div>
                              <p className="leading-relaxed text-muted">
                                {uiLang === 'id' ? selectedEntry.noteId : selectedEntry.noteEn}
                              </p>
                              {selectedEntry.aliases.length > 0 && (
                                <p className="text-[11px] text-subtle">
                                  {pick(uiLang, 'Alias:', 'Aliases:')}{' '}
                                  {selectedEntry.aliases.join(', ')}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              aria-label={pick(uiLang, 'Tutup catatan', 'Close note')}
                              onClick={() =>
                                setSelectedChipByRound((prev) => ({
                                  ...prev,
                                  [pr.index]: null,
                                }))
                              }
                              className="shrink-0 text-muted hover:text-fg"
                            >
                              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                            </button>
                          </div>
                        ) : (
                          <p className="text-[11px] text-subtle">
                            {pick(
                              uiLang,
                              'Pilih jawaban di atas untuk melihat catatan singkat dan alias yang diterima.',
                              'Select any answer above to read its note and accepted aliases.'
                            )}
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
