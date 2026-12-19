'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { pick } from '@/lib/i18n/dictionary';
import type { UiLanguage } from '@/lib/types';

export interface PreviewScrollRailProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** Lightweight key that changes when preview content length, tab, or language changes. */
  contentKey: string | number;
  lang?: UiLanguage;
  /** Backwards-compatible alias for `lang`. */
  uiLang?: UiLanguage;
  className?: string;
}

interface ScrollState {
  scrollTop: number;
  maxScroll: number;
}

const THUMB_HEIGHT_PX = 32; // matches Tailwind `h-8`

/**
 * Interactive vertical scroll control rail for Split-Pane Live Preview columns
 * in Problem Setter Studio and the Contest Question Modal.
 * Features Up/Down step buttons (240px step, Shift+click top/bottom) and a
 * bidirectional pointer-capture vertical slider track synced via scroll + ResizeObserver.
 */
export function PreviewScrollRail({
  containerRef,
  contentKey,
  lang,
  uiLang,
  className = '',
}: PreviewScrollRailProps) {
  const activeLang: UiLanguage = lang ?? uiLang ?? 'en';
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const [scrollState, setScrollState] = useState<ScrollState>({
    scrollTop: 0,
    maxScroll: 0,
  });

  const sync = useCallback(() => {
    const el = containerRef.current;
    if (!el) {
      setScrollState({ scrollTop: 0, maxScroll: 0 });
      return;
    }
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    const scrollTop = Math.min(maxScroll, Math.max(0, el.scrollTop));
    setScrollState((prev) =>
      Math.abs(prev.scrollTop - scrollTop) < 0.5 && Math.abs(prev.maxScroll - maxScroll) < 0.5
        ? prev
        : { scrollTop, maxScroll }
    );
  }, [containerRef]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    sync();
    const rafId = window.requestAnimationFrame(sync);

    el.addEventListener('scroll', sync, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => sync());
      resizeObserver.observe(el);
      if (el.firstElementChild) {
        resizeObserver.observe(el.firstElementChild);
      }
    }

    let mutationObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(() => {
        window.requestAnimationFrame(sync);
      });
      mutationObserver.observe(el, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      el.removeEventListener('scroll', sync);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [containerRef, contentKey, sync]);

  const { scrollTop, maxScroll } = scrollState;
  const isOverflowing = maxScroll > 2;
  const ratio = isOverflowing ? Math.min(1, Math.max(0, scrollTop / maxScroll)) : 0;
  const atTop = !isOverflowing || scrollTop <= 1;
  const atBottom = !isOverflowing || scrollTop >= maxScroll - 1;

  const handleScrollUp = (e: React.MouseEvent<HTMLButtonElement>) => {
    const el = containerRef.current;
    if (!el || !isOverflowing) return;
    if (e.shiftKey) {
      el.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      el.scrollBy({ top: -240, behavior: 'smooth' });
    }
  };

  const handleScrollDown = (e: React.MouseEvent<HTMLButtonElement>) => {
    const el = containerRef.current;
    if (!el || !isOverflowing) return;
    if (e.shiftKey) {
      el.scrollTo({ top: maxScroll, behavior: 'smooth' });
    } else {
      el.scrollBy({ top: 240, behavior: 'smooth' });
    }
  };

  const applyClientY = (clientY: number) => {
    const el = containerRef.current;
    const track = trackRef.current;
    if (!el || !track || maxScroll <= 2) return;
    const rect = track.getBoundingClientRect();
    const usableTrackHeight = Math.max(1, rect.height - THUMB_HEIGHT_PX);
    const raw = (clientY - rect.top - THUMB_HEIGHT_PX / 2) / usableTrackHeight;
    const clampedRatio = Math.min(1, Math.max(0, raw));
    el.scrollTop = clampedRatio * maxScroll;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isOverflowing) return;
    e.preventDefault();
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    applyClientY(e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || !isOverflowing) return;
    applyClientY(e.clientY);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleSliderKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el || !isOverflowing) return;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      el.scrollBy({ top: -120, behavior: 'smooth' });
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      el.scrollBy({ top: 120, behavior: 'smooth' });
    } else if (e.key === 'Home') {
      e.preventDefault();
      el.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (e.key === 'End') {
      e.preventDefault();
      el.scrollTo({ top: maxScroll, behavior: 'smooth' });
    }
  };

  return (
    <div
      aria-hidden={!isOverflowing ? true : undefined}
      className={`hidden w-9 shrink-0 flex-col items-center gap-1.5 border-l border-line bg-canvas/50 py-2 select-none lg:flex ${
        isOverflowing ? 'opacity-100' : 'pointer-events-none opacity-35'
      } ${className}`}
    >
      <button
        type="button"
        disabled={atTop}
        onClick={handleScrollUp}
        aria-label={pick(
          activeLang,
          'Gulir pratinjau ke atas (Shift+klik ke paling atas)',
          'Scroll preview up (Shift+click for top)'
        )}
        title={pick(
          activeLang,
          'Gulir ke atas (Shift+klik ke paling atas)',
          'Scroll up (Shift+click for top)'
        )}
        className="flex h-7 w-7 items-center justify-center rounded-[2px] border border-line bg-panel text-muted transition-colors hover:border-line-strong hover:text-fg disabled:cursor-default disabled:opacity-35"
      >
        <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.75} />
      </button>

      <div
        ref={trackRef}
        role="slider"
        tabIndex={isOverflowing ? 0 : -1}
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={Math.round(maxScroll)}
        aria-valuenow={Math.round(scrollTop)}
        aria-label={pick(activeLang, 'Posisi gulir pratinjau', 'Preview scroll position')}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleSliderKeyDown}
        className="relative flex w-full flex-1 cursor-pointer justify-center py-1 focus:outline-none focus-visible:ring-1 focus-visible:ring-gold"
      >
        {/* Centered 2px neutral rail line */}
        <div className="pointer-events-none h-full w-[2px] bg-line" />

        {/* Positioned sage/dark-green draggable thumb */}
        {isOverflowing && (
          <div
            style={{
              top: `calc(${ratio} * (100% - ${THUMB_HEIGHT_PX}px))`,
            }}
            className="pointer-events-none absolute left-1/2 h-8 w-2.5 -translate-x-1/2 rounded-[2px] bg-[#6b8572] transition-colors hover:bg-[#3d5a45] dark:bg-[#4f6b56] dark:hover:bg-[#6b8572]"
          />
        )}
      </div>

      <button
        type="button"
        disabled={atBottom}
        onClick={handleScrollDown}
        aria-label={pick(
          activeLang,
          'Gulir pratinjau ke bawah (Shift+klik ke paling bawah)',
          'Scroll preview down (Shift+click for bottom)'
        )}
        title={pick(
          activeLang,
          'Gulir ke bawah (Shift+klik ke paling bawah)',
          'Scroll down (Shift+click for bottom)'
        )}
        className="flex h-7 w-7 items-center justify-center rounded-[2px] border border-line bg-panel text-muted transition-colors hover:border-line-strong hover:text-fg disabled:cursor-default disabled:opacity-35"
      >
        <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} />
      </button>
    </div>
  );
}
