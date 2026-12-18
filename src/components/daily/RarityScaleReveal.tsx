'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { DAILY_TIER_META, getRarityTierLabel } from '@/lib/daily-matcher';
import {
  computeRarityRevealPlan,
  interpolateEditorialNumber,
  prefersReducedMotion,
  RARITY_SCALE_TIERS,
} from '@/lib/editorial-motion';
import { pick } from '@/lib/i18n/dictionary';
import type { DailyRoundResult, DailyTierPoints, UiLanguage } from '@/lib/types';

interface RarityScaleRevealProps {
  reveal: DailyRoundResult;
  uiLang: UiLanguage;
  isFinalRound: boolean;
  onSettled?: (tier: DailyTierPoints) => void;
  onAdvance: () => void;
}

export function RarityScaleReveal({
  reveal,
  uiLang,
  isFinalRound,
  onSettled,
  onAdvance,
}: RarityScaleRevealProps) {
  const reduced = useMemo(() => prefersReducedMotion(), []);
  const plan = useMemo(
    () => computeRarityRevealPlan(reveal.tier, reduced),
    [reveal.tier, reduced]
  );

  const [markerPct, setMarkerPct] = useState<number>(plan.startPct);
  const [markerDurationMs, setMarkerDurationMs] = useState<number>(0);
  const [displayScore, setDisplayScore] = useState<number>(
    plan.totalDurationMs === 0 ? reveal.points : 0
  );
  const [settled, setSettled] = useState<boolean>(plan.totalDurationMs === 0);

  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;

  useEffect(() => {
    if (plan.totalDurationMs === 0) {
      setMarkerPct(plan.finalPct);
      setMarkerDurationMs(0);
      setDisplayScore(reveal.points);
      setSettled(true);
      onSettledRef.current?.(reveal.tier);
      return;
    }

    let cancelled = false;
    let rafId = 0;
    const timers: number[] = [];

    const animateScore = (from: number, to: number, durationMs: number) => {
      const start = performance.now();
      const step = (now: number) => {
        if (cancelled) return;
        const progress = durationMs > 0 ? Math.min(1, (now - start) / durationMs) : 1;
        setDisplayScore(interpolateEditorialNumber(from, to, progress));
        if (progress < 1) {
          rafId = window.requestAnimationFrame(step);
        }
      };
      rafId = window.requestAnimationFrame(step);
    };

    // Start from the 0 slot, then glide smoothly on the next paint frame
    setMarkerPct(plan.startPct);
    setMarkerDurationMs(0);
    setDisplayScore(0);
    setSettled(false);

    const kickFrame = window.requestAnimationFrame(() => {
      if (cancelled) return;

      if (plan.overshootTier !== null && plan.overshootPct !== null) {
        // Tier 15 ("Too Clever"): calm glide one slot past to 30, then small step-back nudge to 15
        setMarkerDurationMs(plan.glideDurationMs);
        setMarkerPct(plan.overshootPct);
        animateScore(0, plan.overshootTier, plan.glideDurationMs);

        const nudgeTimer = window.setTimeout(() => {
          if (cancelled) return;
          window.cancelAnimationFrame(rafId);
          setMarkerDurationMs(plan.nudgeDurationMs);
          setMarkerPct(plan.finalPct);
          animateScore(plan.overshootTier!, plan.finalTier, plan.nudgeDurationMs);
        }, plan.glideDurationMs + plan.nudgePauseMs);
        timers.push(nudgeTimer);

        const settleTimer = window.setTimeout(() => {
          if (cancelled) return;
          setDisplayScore(reveal.points);
          setSettled(true);
          onSettledRef.current?.(reveal.tier);
        }, plan.totalDurationMs + 20);
        timers.push(settleTimer);
      } else {
        // Standard smooth monotonic glide to the earned tier
        setMarkerDurationMs(plan.glideDurationMs);
        setMarkerPct(plan.finalPct);
        animateScore(0, plan.finalTier, plan.glideDurationMs);

        const settleTimer = window.setTimeout(() => {
          if (cancelled) return;
          setDisplayScore(reveal.points);
          setSettled(true);
          onSettledRef.current?.(reveal.tier);
        }, plan.totalDurationMs + 20);
        timers.push(settleTimer);
      }
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(kickFrame);
      window.cancelAnimationFrame(rafId);
      for (const id of timers) window.clearTimeout(id);
    };
  }, [plan, reveal.points, reveal.tier]);

  const tierMeta = DAILY_TIER_META[reveal.tier];

  return (
    <div className="mt-8 border-t border-b border-line-strong py-6">
      {/* 1. Rarity Scale Header + Live Tabular-Nums Score */}
      <div className="flex items-baseline justify-between gap-4">
        <span className="eyebrow">
          {pick(uiLang, 'Skala Kelangkaan', 'Rarity Scale')}
        </span>
        <span
          className={`mono tabular-nums text-sm font-medium ${
            !settled
              ? 'text-gold'
              : reveal.tier === 100
                ? 'text-gold'
                : reveal.tier >= 60
                  ? 'text-ac'
                  : reveal.tier === 15
                    ? 'text-gold'
                    : reveal.tier > 0
                      ? 'text-fg'
                      : 'text-wa'
          }`}
        >
          {displayScore > 0 ? `+${displayScore} · +$${displayScore}M` : '+0 · $0'}
        </span>
      </div>

      {/* 2. Horizontal 7-Tier Editorial Scale + Crisp 1px Burnished Gold Marker */}
      <div className="relative mt-3 border-y border-line bg-panel/35">
        {/* Crisp 1px Burnished Gold (#DDA84B) Vertical Marker */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 top-0 z-10 w-[1px] bg-gold"
          style={{
            left: `${markerPct}%`,
            transition:
              reduced || markerDurationMs === 0
                ? 'none'
                : `left ${markerDurationMs}ms cubic-bezier(0.22, 1, 0.36, 1)`,
          }}
        >
          <span className="absolute -left-[2px] -top-[1px] block h-[3px] w-[5px] bg-gold" />
          <span className="absolute -bottom-[1px] -left-[2px] block h-[3px] w-[5px] bg-gold" />
        </div>

        <div className="grid grid-cols-7 divide-x divide-line/60">
          {RARITY_SCALE_TIERS.map((pts) => {
            const label = getRarityTierLabel(pts);
            const isTarget = settled && pts === reveal.tier;
            return (
              <div
                key={pts}
                className={`px-1 py-2.5 text-center transition-colors duration-200 ${
                  isTarget ? 'bg-gold/10' : 'bg-transparent'
                }`}
              >
                <div
                  className={`mono tabular-nums text-[11px] sm:text-xs ${
                    isTarget
                      ? 'font-semibold text-gold'
                      : pts === 0
                        ? 'text-subtle'
                        : 'text-muted'
                  }`}
                >
                  {pts}
                </div>
                <div
                  className={`mt-0.5 text-[9px] leading-tight sm:text-[10px] ${
                    isTarget ? 'font-medium text-fg' : 'text-subtle'
                  }`}
                >
                  {label}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3. Settled Tier Result & One in a Trillion Spotlight (Zero Answer Explanations) */}
      <div
        className={`mt-5 transition-opacity duration-150 ${
          settled ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
        aria-live="polite"
      >
        <div className="flex items-baseline justify-between gap-4">
          <span
            className={`mono text-xs font-medium uppercase tracking-[0.14em] ${
              reveal.tier === 100
                ? 'text-gold'
                : reveal.tier >= 60
                  ? 'text-ac'
                  : reveal.tier === 15
                    ? 'text-gold'
                    : reveal.tier > 0
                      ? 'text-fg'
                      : 'text-wa'
            }`}
          >
            +{reveal.points} · {getRarityTierLabel(reveal.tier)}
          </span>
        </div>

        <div className="mt-1.5 font-serif text-2xl font-medium text-fg">
          {reveal.matchedCanonical ||
            (reveal.skipped
              ? pick(uiLang, 'Dilewati', 'Skipped')
              : pick(uiLang, 'Waktu Habis', 'Time Expired'))}
        </div>

        {reveal.wasAutocorrected && reveal.matchedCanonical && reveal.answerText && (
          <p className="mt-1.5 text-xs text-gold">
            {pick(
              uiLang,
              `Dikoreksi otomatis: "${reveal.answerText}" → ${reveal.matchedCanonical}`,
              `Autocorrected: "${reveal.answerText}" → ${reveal.matchedCanonical}`
            )}
          </p>
        )}

        {reveal.tier === 100 ? (
          <div className="mt-4 border-l-2 border-gold bg-gold/[0.06] px-3 py-2 text-xs text-gold">
            {pick(
              uiLang,
              'Anda menemukan satu-satunya jawaban One in a Trillion (+100) pada ronde ini.',
              'You found this round’s sole One in a Trillion (+100) answer.'
            )}
          </div>
        ) : reveal.oneInATrillionAnswer ? (
          <div className="mt-4 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-t border-line/70 pt-3 text-xs">
            <span className="mono text-[10px] font-medium uppercase tracking-[0.12em] text-gold">
              One in a Trillion:
            </span>
            <span className="font-serif text-sm font-medium text-fg">
              {reveal.oneInATrillionAnswer}
            </span>
          </div>
        ) : null}

        <div className="mt-5 flex items-center justify-between gap-3">
          <span className="text-[11px] text-subtle">
            {uiLang === 'id' ? tierMeta.taglineId : tierMeta.taglineEn}
          </span>
          <button
            type="button"
            onClick={onAdvance}
            className="btn-gold shrink-0"
          >
            <span>
              {isFinalRound
                ? pick(uiLang, 'Ringkasan & Jawaban', 'Summary & Answers')
                : pick(uiLang, 'Berikutnya', 'Next Prompt')}
            </span>
            <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </div>
  );
}
