'use client';

import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronsUpDown, Search, X } from 'lucide-react';
import { enforceSingleOneInATrillion } from '@/lib/daily-ai-schema';
import {
  DAILY_POSITIVE_TIERS_DESC,
  getRarityTierLabel,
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
  totalAnswersByRound?: Record<number, number>;
  loadingAnswers?: boolean;
  answersError?: string | null;
  onRequestFullBank?: () => Promise<void>;
  uiLang: UiLanguage;
}

type TierFilterValue = 'all' | DailyPositiveTier;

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

function matchesSearchQuery(entry: DailyAnswerEntry, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  if (normalizeDailyAnswer(entry.canonical).includes(normalizedQuery)) return true;
  if (entry.canonical.toLowerCase().includes(normalizedQuery)) return true;
  return entry.aliases.some(
    (alias) =>
      normalizeDailyAnswer(alias).includes(normalizedQuery) ||
      alias.toLowerCase().includes(normalizedQuery)
  );
}

export function PostRunAnswerExplorer({
  prompts,
  rounds,
  answerBankByRound,
  sampleTopByRound,
  totalAnswersByRound,
  loadingAnswers = false,
  answersError = null,
  onRequestFullBank,
  uiLang,
}: PostRunAnswerExplorerProps) {
  // Never auto-expand before player explicitly requests the lazy answer bank
  const [openRounds, setOpenRounds] = useState<Record<number, boolean>>({});
  const [tierFilterByRound, setTierFilterByRound] = useState<Record<number, TierFilterValue>>({});
  const [searchByRound, setSearchByRound] = useState<Record<number, string>>({});
  const [selectedChipByRound, setSelectedChipByRound] = useState<
    Record<number, DailyAnswerEntry | null>
  >({});

  const hasFullBank = Boolean(answerBankByRound && answerBankByRound.length > 0);

  const groupedByRound = useMemo(() => {
    if (!answerBankByRound) return null;
    const map = new Map<
      number,
      {
        total: number;
        soleTrillion: DailyAnswerEntry | null;
        countsByTier: Record<DailyPositiveTier, number>;
        groups: ReturnType<typeof groupAnswersByTier>;
      }
    >();
    for (const bank of answerBankByRound) {
      // Guarantee strictly 1 One in a Trillion entry even when viewing legacy editions
      const normalizedEntries = enforceSingleOneInATrillion(bank.answers);
      const groups = groupAnswersByTier(normalizedEntries);
      const countsByTier: Record<DailyPositiveTier, number> = {
        100: 0,
        85: 0,
        60: 0,
        30: 0,
        15: 0,
        10: 0,
      };
      let total = 0;
      let soleTrillion: DailyAnswerEntry | null = null;
      for (const g of groups) {
        countsByTier[g.tier] = g.entries.length;
        total += g.entries.length;
        if (g.tier === 100 && g.entries.length > 0) {
          soleTrillion = g.entries[0];
        }
      }
      map.set(bank.index, { total, soleTrillion, countsByTier, groups });
    }
    return map;
  }, [answerBankByRound]);

  const allExpanded =
    hasFullBank && prompts.every((pr) => Boolean(openRounds[pr.index]));
  const canExploreAnswers = hasFullBank || Boolean(onRequestFullBank);

  const toggleAll = () => {
    const nextExpand = !allExpanded;
    if (nextExpand && !hasFullBank && onRequestFullBank) {
      void onRequestFullBank();
    }
    const nextState: Record<number, boolean> = {};
    for (const pr of prompts) {
      nextState[pr.index] = nextExpand;
    }
    setOpenRounds(nextState);
  };

  const toggleRound = (idx: number) => {
    const willOpen = !openRounds[idx];
    if (willOpen && !hasFullBank && onRequestFullBank) {
      void onRequestFullBank();
    }
    setOpenRounds((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  return (
    <div className="mt-10 border-t border-line-strong/80 pt-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="eyebrow text-fg">
          {pick(uiLang, 'Buku Besar 7 Ronde & Daftar Jawaban', 'Seven-Round Ledger & Valid Answers')}
        </h3>
        {canExploreAnswers && (
          <button
            type="button"
            disabled={loadingAnswers}
            onClick={toggleAll}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted transition-colors hover:text-gold disabled:opacity-60"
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
          const tierLabel = getRarityTierLabel(r?.tier ?? 0);
          const roundBank = groupedByRound?.get(pr.index) ?? null;
          const isOpen = Boolean(openRounds[pr.index]);
          const activeTierFilter: TierFilterValue = tierFilterByRound[pr.index] ?? 'all';
          const rawSearch = searchByRound[pr.index] ?? '';
          const normSearch = normalizeDailyAnswer(rawSearch);
          const selectedEntry = selectedChipByRound[pr.index] ?? null;
          const fallbackTrillion = r?.oneInATrillionAnswer ?? sampleTopByRound?.[idx]?.[0] ?? null;

          const soleTrillion = roundBank?.soleTrillion ?? null;
          const showSpotlight =
            Boolean(soleTrillion) &&
            (activeTierFilter === 'all' || activeTierFilter === 100) &&
            matchesSearchQuery(soleTrillion!, normSearch);

          // Non-100 groups rendered below the top One in a Trillion spotlight (zero duplication)
          const filteredLowerGroups = roundBank
            ? roundBank.groups
                .filter((g) => g.tier !== 100)
                .filter((g) => activeTierFilter === 'all' || g.tier === activeTierFilter)
                .map((g) => ({
                  ...g,
                  entries: normSearch
                    ? g.entries.filter((e) => matchesSearchQuery(e, normSearch))
                    : g.entries,
                }))
                .filter((g) => g.entries.length > 0)
            : [];

          const visibleCount =
            (showSpotlight ? 1 : 0) +
            filteredLowerGroups.reduce((acc, g) => acc + g.entries.length, 0);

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
                      {tierLabel}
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

                  {/* Fallback sole One in a Trillion strip when full bank isn't attached */}
                  {!roundBank && fallbackTrillion && (
                    <div className="mt-1.5 pl-6 text-[11px] text-subtle">
                      <span className="mono uppercase tracking-wider text-gold">
                        One in a Trillion:
                      </span>{' '}
                      <span className="text-fg/90">{fallbackTrillion}</span>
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

              {/* Expandable Full Answer Drawer (Lazy-Loaded On Demand) */}
              {(roundBank || canExploreAnswers) && (
                <div className="mt-2.5 pl-6">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={`daily-explorer-round-${pr.index}`}
                    onClick={() => toggleRound(pr.index)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-muted transition-colors hover:text-gold"
                  >
                    <span className="tabular-nums">
                      {(() => {
                        const countLabel = roundBank?.total ?? totalAnswersByRound?.[pr.index] ?? 0;
                        return countLabel > 0
                          ? pick(
                              uiLang,
                              `Lihat semua ${countLabel} jawaban`,
                              `View all ${countLabel} answers`
                            )
                          : pick(uiLang, 'Lihat semua jawaban', 'View all answers');
                      })()}
                    </span>
                    <ChevronDown
                      strokeWidth={1.5}
                      className={`h-3.5 w-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {isOpen && !roundBank && (
                    <div
                      id={`daily-explorer-round-${pr.index}`}
                      className="mt-3 border-l border-line pl-4 py-2 text-xs text-muted"
                    >
                      {loadingAnswers ? (
                        <span>
                          {pick(uiLang, 'Memuat daftar jawaban...', 'Loading answers...')}
                        </span>
                      ) : answersError ? (
                        <div className="flex flex-wrap items-center gap-2 text-wa">
                          <span>{answersError}</span>
                          {onRequestFullBank && (
                            <button
                              type="button"
                              onClick={() => void onRequestFullBank()}
                              className="underline hover:text-fg"
                            >
                              {pick(uiLang, 'Coba lagi', 'Retry')}
                            </button>
                          )}
                        </div>
                      ) : (
                        <span>
                          {pick(uiLang, 'Memuat daftar jawaban...', 'Loading answers...')}
                        </span>
                      )}
                    </div>
                  )}

                  {isOpen && roundBank && (
                    <div
                      id={`daily-explorer-round-${pr.index}`}
                      className="mt-3 space-y-4 border-l border-line pl-4 pt-1"
                    >
                      {/* English-Only Tier Filter Pills */}
                      <div className="space-y-2.5">
                        <div
                          className="flex flex-wrap items-center gap-1.5"
                          role="group"
                          aria-label={pick(uiLang, 'Filter tingkat kelangkaan', 'Filter rarity tier')}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setTierFilterByRound((prev) => ({ ...prev, [pr.index]: 'all' }))
                            }
                            className={`mono tabular-nums rounded-[2px] border px-2 py-1 text-[10px] font-medium transition-colors ${
                              activeTierFilter === 'all'
                                ? 'border-gold bg-gold/15 text-gold'
                                : 'border-line text-muted hover:border-line-strong hover:text-fg'
                            }`}
                          >
                            All ({roundBank.total})
                          </button>

                          {DAILY_POSITIVE_TIERS_DESC.map((tier) => {
                            const count = roundBank.countsByTier[tier] ?? 0;
                            if (count === 0) return null;
                            const isActive = activeTierFilter === tier;
                            return (
                              <button
                                key={tier}
                                type="button"
                                onClick={() =>
                                  setTierFilterByRound((prev) => ({
                                    ...prev,
                                    [pr.index]: isActive ? 'all' : tier,
                                  }))
                                }
                                className={`mono tabular-nums rounded-[2px] border px-2 py-1 text-[10px] font-medium transition-colors ${
                                  isActive
                                    ? 'border-gold bg-gold/15 text-gold'
                                    : 'border-line text-muted hover:border-line-strong hover:text-fg'
                                }`}
                              >
                                {tier === 100
                                  ? getRarityTierLabel(tier)
                                  : `${getRarityTierLabel(tier)} (${count})`}
                              </button>
                            );
                          })}
                        </div>

                        {/* Compact Inline Search Box */}
                        <div className="flex items-center gap-2">
                          <div className="relative flex-1">
                            <Search
                              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle"
                              strokeWidth={1.5}
                            />
                            <input
                              type="text"
                              value={rawSearch}
                              onChange={(e) =>
                                setSearchByRound((prev) => ({
                                  ...prev,
                                  [pr.index]: e.target.value,
                                }))
                              }
                              placeholder={pick(
                                uiLang,
                                'Filter jawaban atau alias...',
                                'Filter answers...'
                              )}
                              aria-label={pick(uiLang, 'Filter jawaban', 'Filter answers')}
                              className="input py-1.5 pl-8 pr-7 text-xs"
                            />
                            {rawSearch && (
                              <button
                                type="button"
                                onClick={() =>
                                  setSearchByRound((prev) => ({ ...prev, [pr.index]: '' }))
                                }
                                aria-label={pick(uiLang, 'Hapus pencarian', 'Clear filter')}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-subtle hover:text-fg"
                              >
                                <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                              </button>
                            )}
                          </div>

                          {(rawSearch || activeTierFilter !== 'all') && (
                            <span className="mono tabular-nums shrink-0 text-[10px] text-subtle">
                              {visibleCount} / {roundBank.total}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Spotlight: Round's Sole One in a Trillion (+100) Answer */}
                      {showSpotlight && soleTrillion && (
                        <div className="rounded-[2px] border border-gold/45 bg-gold/[0.06] px-3.5 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="mono text-[10px] font-medium uppercase tracking-[0.14em] text-gold">
                              +100 · {getRarityTierLabel(100)}
                            </span>
                            {isPlayerMatchedEntry(soleTrillion, r) && (
                              <span className="mono text-[9px] font-semibold uppercase tracking-[0.12em] text-gold">
                                {pick(uiLang, 'Jawaban Anda', 'Your Pick')}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 font-serif text-base font-medium text-fg">
                            {soleTrillion.canonical}
                          </div>
                          {soleTrillion.aliases.length > 0 && (
                            <p className="mt-0.5 text-[11px] text-subtle">
                              {pick(uiLang, 'Alias:', 'Aliases:')}{' '}
                              {soleTrillion.aliases.join(', ')}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Filtered Tier Groups (Deep Cut -> Common) */}
                      {visibleCount === 0 ? (
                        <p className="py-2 text-xs text-muted">
                          {pick(
                            uiLang,
                            `Tidak ada jawaban yang cocok dengan "${rawSearch}".`,
                            `No answers matching "${rawSearch}".`
                          )}
                        </p>
                      ) : (
                        filteredLowerGroups.map((group) => (
                          <div key={group.tier} className="space-y-2">
                            <div className="flex items-baseline justify-between gap-2">
                              <span
                                className={`mono text-[10px] font-medium uppercase tracking-[0.12em] ${tierTextColor(
                                  group.tier
                                )}`}
                              >
                                +{group.tier} · {getRarityTierLabel(group.tier)} ({group.entries.length})
                              </span>
                            </div>

                            <div className="flex max-h-60 flex-wrap gap-1.5 overflow-y-auto pr-1">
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
                                    className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-xs transition-colors focus:border-gold focus:outline-none ${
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
                        ))
                      )}

                      {/* Compact Alias Strip (Appears Only When an Answer Chip Is Selected; Zero Explanations) */}
                      {selectedEntry && (
                        <div className="flex items-start justify-between gap-3 border-t border-line/80 pt-2.5 text-xs">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-baseline gap-2">
                              <span className="font-serif text-sm font-medium text-fg">
                                {selectedEntry.canonical}
                              </span>
                              <span
                                className={`mono tabular-nums text-[10px] uppercase tracking-[0.1em] ${tierTextColor(
                                  selectedEntry.tier
                                )}`}
                              >
                                +{selectedEntry.tier} {getRarityTierLabel(selectedEntry.tier)} · +${selectedEntry.tier}M
                              </span>
                            </div>
                            {selectedEntry.aliases.length > 0 && (
                              <p className="text-[11px] text-subtle">
                                {pick(uiLang, 'Alias:', 'Aliases:')}{' '}
                                {selectedEntry.aliases.join(', ')}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            aria-label={pick(uiLang, 'Tutup detail', 'Close details')}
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
                      )}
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
