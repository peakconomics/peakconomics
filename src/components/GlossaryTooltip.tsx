'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import { useAuth } from '@/contexts/AuthContext';
import type { GlossaryEntry } from '@/lib/econ-glossary';
import { pillarLabel } from '@/lib/mastery';

interface GlossaryTooltipProps {
  text: string;
  entry: GlossaryEntry;
}

export function GlossaryTooltip({ text, entry }: GlossaryTooltipProps) {
  const { uiLang } = useAuth();
  const [open, setOpen] = useState(false);
  const [alignOffset, setAlignOffset] = useState<number>(0);
  const [placeAbove, setPlaceAbove] = useState<boolean>(true);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLSpanElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const tooltipId = useId();

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => setOpen(false), 140);
  };

  const reposition = useCallback(() => {
    const btn = triggerRef.current;
    const pop = popoverRef.current;
    if (!btn || !pop) return;
    const btnRect = btn.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const vw = window.innerWidth;
    const margin = 12;

    // Prefer above unless too close to top of viewport
    setPlaceAbove(btnRect.top > popRect.height + 24);

    const centeredLeft = btnRect.left + btnRect.width / 2 - popRect.width / 2;
    let dx = 0;
    if (centeredLeft < margin) {
      dx = margin - centeredLeft;
    } else if (centeredLeft + popRect.width > vw - margin) {
      dx = vw - margin - (centeredLeft + popRect.width);
    }
    setAlignOffset(Math.round(dx));
  }, []);

  useEffect(() => {
    if (!open) return;
    reposition();
    const onResize = () => reposition();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onDocPointer = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };

    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDocPointer);
    document.addEventListener('touchstart', onDocPointer, { passive: true });
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDocPointer);
      document.removeEventListener('touchstart', onDocPointer);
    };
  }, [open, reposition]);

  useEffect(() => () => clearCloseTimer(), []);

  const formulaHtml = useMemo(() => {
    if (!entry.formulaLatex) return null;
    try {
      return katex.renderToString(entry.formulaLatex, {
        throwOnError: false,
        displayMode: false,
      });
    } catch {
      return null;
    }
  }, [entry.formulaLatex]);

  const primaryTitle = uiLang === 'id' ? entry.termId : entry.termEn;
  const secondaryTitle = uiLang === 'id' ? entry.termEn : entry.termId;
  const definition = uiLang === 'id' ? entry.definitionId : entry.definitionEn;

  const isCoarsePointer = () =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;

  return (
    <span
      className="relative inline"
      onMouseEnter={() => {
        if (isCoarsePointer()) return;
        clearCloseTimer();
        setOpen(true);
      }}
      onMouseLeave={() => {
        if (isCoarsePointer()) return;
        scheduleClose();
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        onClick={(e) => {
          e.stopPropagation();
          clearCloseTimer();
          setOpen((v) => !v);
        }}
        className="inline cursor-help border-b border-dotted border-gold/75 text-inherit [font:inherit] transition-colors hover:border-gold hover:text-gold focus:outline-none focus:ring-1 focus:ring-gold/60"
      >
        {text}
      </button>

      {open && (
        <span
          ref={popoverRef}
          id={tooltipId}
          role="tooltip"
          onMouseEnter={() => {
            if (!isCoarsePointer()) clearCloseTimer();
          }}
          onMouseLeave={() => {
            if (!isCoarsePointer()) scheduleClose();
          }}
          style={{
            transform: `translateX(calc(-50% + ${alignOffset}px))`,
          }}
          className={`absolute left-1/2 z-50 block w-[min(19rem,calc(100vw-24px))] rounded-md border border-line bg-panel p-3 text-left font-sans text-xs shadow-lg ${
            placeAbove ? 'bottom-full mb-2' : 'top-full mt-2'
          }`}
        >
          <span className="flex items-start justify-between gap-2">
            <span className="block">
              <span className="block font-serif text-[13px] font-bold leading-snug text-fg">
                {primaryTitle}
              </span>
              {secondaryTitle.toLowerCase() !== primaryTitle.toLowerCase() && (
                <span className="block text-[11px] text-muted">{secondaryTitle}</span>
              )}
            </span>
            <span className="shrink-0 rounded border border-gold/30 bg-gold/10 px-1.5 py-0.5 text-[10px] font-medium text-gold">
              {pillarLabel(entry.domain, uiLang)}
            </span>
          </span>

          <span className="mt-2 block leading-relaxed text-fg/90">{definition}</span>

          {formulaHtml && (
            <span
              className="mt-2 block overflow-x-auto rounded border border-line bg-panel-alt/70 px-2 py-1.5 text-center text-fg"
              dangerouslySetInnerHTML={{ __html: formulaHtml }}
            />
          )}
        </span>
      )}
    </span>
  );
}
