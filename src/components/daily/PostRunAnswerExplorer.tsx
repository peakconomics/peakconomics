'use client';

import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronsUpDown, Sparkles, Star, X } from 'lucide-react';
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

function tierHeaderStyle(tier: DailyPositiveTier): string {
  switch (tier) {
    case 100:
      return 'border-[#F4C444]/45 bg-[#F4C444]/10 text-[#D89B1C] dark:text-[#F4C444]';
    case 85:
      return 'border-[#4E9236]/50 bg-[#4E9236]/12 text-[#346B24] dark:text-[#72B649]';
    case 60:
      return 'border-ac/40 bg-ac/10 text-ac';
    case 30:
      return 'border-line-strong bg-panel-alt text-fg';
    case 15:
      return 'border-gold/45 bg-gold/10 text-gold';
    case 10:
      return 'border-line bg-panel text-muted';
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
  // Open Round 1 by default once the full answer bank is unlocked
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
    <div className="mt-6 border-t border-line pt-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 text-gold" />
          <h3 className="font-serif text-sm font-bold text-fg">
            {pick(
              uiLang,
              'Rincian Ronde & Penjelajah Jawaban Valid',
              'Round Breakdown & Full Answer Explorer'
            )}
          </h3>
        </div>
        {hasFullBank && (
          <button
            type="button"
            onClick={toggleAll}
            className="btn-ghost px-2.5 py-1 text-[11px]"
          >
            <ChevronsUpDown className="h-3 w-3" />
            <span>
              {allExpanded
                ? pick(uiLang, 'Tutup Semua', 'Collapse All')
                : pick(uiLang, 'Buka Semua', 'Expand All')}
            </span>
          </button>
        )}
      </div>

      <div className="divide-y divide-line">
        {prompts.map((pr, idx) => {
          const r = rounds[idx];
          const meta = DAILY_TIER_META[r?.tier ?? 0];
          const roundBank = groupedByRound?.get(pr.index) ?? null;
          const isOpen = Boolean(openRounds[pr.index]);
          const selectedEntry = selectedChipByRound[pr.index] ?? null;
          const topExamples = sampleTopByRound?.[idx] ?? [];

          return (
            <div key={pr.index} className="py-3.5">
              {/* Round Summary Header */}
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-muted">
                    <span className="mono mr-1.5 text-subtle">#{idx + 1}</span>
                    {uiLang === 'id' ? pr.promptId : pr.promptEn}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-fg">
                      {r?.matchedCanonical ||
                        (r?.answerText
                          ? `"${r.answerText}"`
                          : pick(uiLang, 'Kosong / Waktu habis', 'No answer'))}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                        r && r.tier !== 0
                          ? tierHeaderStyle(r.tier)
                          : 'border-wa/40 bg-wa/10 text-wa'
                      }`}
                    >
                      {meta.emoji} {uiLang === 'id' ? meta.labelId : meta.labelEn}
                    </span>
                    {r?.wasAutocorrected && r.matchedCanonical && r.answerText && (
                      <span className="rounded border border-gold/40 bg-gold/10 px-1.5 py-0.5 text-[10px] font-medium text-gold">
                        {pick(
                          uiLang,
                          `Dikoreksi: "${r.answerText}" → ${r.matchedCanonical}`,
                          `Autocorrected: "${r.answerText}" → ${r.matchedCanonical}`
                        )}
                      </span>
                    )}
                    {r?.arbiterUsed && (
                      <span className="mono rounded border border-line bg-panel-alt px-1.5 py-0.5 text-[10px] text-muted">
                        AI Verified
                      </span>
                    )}
                  </div>

                  {/* Fallback 100-pt sample strip if full bank wasn't provided */}
                  {!roundBank && topExamples.length > 0 && (
                    <div className="mt-1.5 text-[11px] text-subtle">
                      <span className="font-semibold text-gold">✨ +100:</span>{' '}
                      {topExamples.slice(0, 3).join(' · ')}
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2.5">
                  <div
                    className={`mono tabular-nums text-sm font-bold ${
                      (r?.points ?? 0) === 100
                        ? 'text-[#D89B1C] dark:text-[#F4C444]'
                        : (r?.points ?? 0) > 0
                          ? 'text-ac'
                          : 'text-wa'
                    }`}
                  >
                    +{r?.points ?? 0}
                  </div>
                </div>
              </div>

              {/* Expandable Full Valid Answer Drawer */}
              {roundBank && (
                <div className="mt-2.5">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={`daily-explorer-round-${pr.index}`}
                    onClick={() => toggleRound(pr.index)}
                    className="inline-flex items-center gap-1.5 rounded border border-line bg-panel-alt/60 px-2.5 py-1 text-[11px] font-medium text-muted transition-colors hover:border-gold/50 hover:text-fg"
                  >
                    <span>
                      {pick(
                        uiLang,
                        `Jelajahi Semua Jawaban Valid (${roundBank.total} total)`,
                        `Explore All Valid Answers (${roundBank.total} total)`
                      )}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {isOpen && (
                    <div
                      id={`daily-explorer-round-${pr.index}`}
                      className="mt-3 space-y-3 rounded-md border border-line bg-canvas/70 p-3.5"
                    >
                      {roundBank.groups.map((group) => {
                        const tMeta = DAILY_TIER_META[group.tier];
                        return (
                          <div key={group.tier} className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`mono inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[10px] font-bold ${tierHeaderStyle(
                                  group.tier
                                )}`}
                              >
                                <span>{tMeta.emoji}</span>
                                <span>+{group.tier}</span>
                                <span className="font-sans font-semibold">
                                  {uiLang === 'id' ? tMeta.labelId : tMeta.labelEn}
                                </span>
                              </span>
                              <span className="mono tabular-nums text-[10px] text-subtle">
                                {group.entries.length}{' '}
                                {pick(uiLang, 'jawaban', group.entries.length === 1 ? 'answer' : 'answers')}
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
                                    className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] leading-tight transition-colors focus:outline-none focus:ring-1 focus:ring-gold ${
                                      isMine
                                        ? 'border-[#DDA84B] bg-[#DDA84B]/20 font-bold text-[#9A6A10] ring-1 ring-[#DDA84B]/55 dark:text-[#DDA84B]'
                                        : isSelected
                                          ? 'border-gold/70 bg-panel-alt font-medium text-fg'
                                          : 'border-line bg-panel text-fg/85 hover:border-line-strong hover:bg-panel-alt'
                                    }`}
                                  >
                                    {isMine && (
                                      <Star
                                        className="h-3 w-3 shrink-0 fill-current text-[#DDA84B]"
                                        aria-label={pick(uiLang, 'Jawaban Anda', 'Your answer')}
                                      />
                                    )}
                                    <span>{entry.canonical}</span>
                                    {isMine && (
                                      <span className="mono ml-0.5 rounded bg-[#DDA84B]/20 px-1 text-[9px] font-bold uppercase tracking-wide">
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

                      {/* Interactive Bilingual Fact Inspector (mobile-safe, zero viewport clipping) */}
                      <div className="rounded border border-line bg-panel px-3 py-2.5 text-xs">
                        {selectedEntry ? (
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-serif font-bold text-fg">
                                  {selectedEntry.canonical}
                                </span>
                                <span
                                  className={`mono rounded border px-1.5 py-0.5 text-[10px] font-bold ${tierHeaderStyle(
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
                                  <span className="font-semibold">
                                    {pick(uiLang, 'Alias diterima:', 'Accepted aliases:')}
                                  </span>{' '}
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
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <p className="text-[11px] text-subtle">
                            {pick(
                              uiLang,
                              'Ketuk atau arahkan kursor ke salah satu jawaban di atas untuk membaca catatan singkat dan aliasnya.',
                              'Click or hover any answer chip above to inspect its bilingual note and accepted aliases.'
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
