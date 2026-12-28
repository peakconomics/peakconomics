'use client';

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';

export type ReaderFontSize = 'sm' | 'md' | 'lg' | 'xl';

export const READER_FONT_SIZE_KEY = 'peakconomics:reader-font-size:v1';
export const LEGACY_READER_FONT_SIZE_KEY = 'peakconomics:reader:fontSize';

const SIZE_ORDER: readonly ReaderFontSize[] = ['sm', 'md', 'lg', 'xl'] as const;
const SYNC_EVENT_NAME = 'peakconomics:reader-font-size-sync';

export const READER_SIZE_LABELS: Record<ReaderFontSize, string> = {
  sm: 'S',
  md: 'M',
  lg: 'L',
  xl: 'XL',
};

const MOBILE_PX_MAP: Record<ReaderFontSize, string> = {
  sm: '15px',
  md: '16px',
  lg: '18px',
  xl: '20px',
};

function parseStoredSize(raw: string | null): ReaderFontSize | null {
  if (!raw) return null;
  if (raw === 'sm' || raw === 'md' || raw === 'lg' || raw === 'xl') return raw;
  if (raw === 'base') return 'md';
  return null;
}

function readInitialStoredSize(): ReaderFontSize | null {
  if (typeof window === 'undefined') return null;
  try {
    const v1 = parseStoredSize(window.localStorage.getItem(READER_FONT_SIZE_KEY));
    if (v1) return v1;
    const legacy = parseStoredSize(window.localStorage.getItem(LEGACY_READER_FONT_SIZE_KEY));
    if (legacy) {
      try {
        window.localStorage.setItem(READER_FONT_SIZE_KEY, legacy);
      } catch {
        // ignore write failure during migration
      }
      return legacy;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export interface UseReaderFontSizeOptions {
  /** When true (Full-Screen or Zen Mode), defaults to `'lg'` if user has not explicitly picked a size. */
  isFullScreen?: boolean;
}

export interface UseReaderFontSizeResult {
  size: ReaderFontSize | null;
  effectiveSize: ReaderFontSize;
  label: string;
  canStepDown: boolean;
  canStepUp: boolean;
  setSize: (next: ReaderFontSize) => void;
  stepDown: () => void;
  stepUp: () => void;
  cssVars: CSSProperties;
}

/**
 * Unified SSR-safe reading font-size hook shared across `/problems/[code]`,
 * Full-Screen Focus Mode, and CBT Zen Mode.
 * Responsive desktop sizing (`16/17/19/22px` at `>= 640px`) is driven by CSS media rules
 * on `data-reader-size={effectiveSize}` in `src/app/globals.css` so hydration never flickers.
 */
export function useReaderFontSize(
  options: UseReaderFontSizeOptions = {}
): UseReaderFontSizeResult {
  const { isFullScreen = false } = options;
  const [explicitSize, setExplicitSize] = useState<ReaderFontSize | null>(null);

  useEffect(() => {
    setExplicitSize(readInitialStoredSize());

    const handleSync = (evt: Event) => {
      const detail = (evt as CustomEvent<{ size?: ReaderFontSize }>).detail;
      if (detail?.size && SIZE_ORDER.includes(detail.size)) {
        setExplicitSize(detail.size);
        return;
      }
      setExplicitSize(readInitialStoredSize());
    };

    const handleStorage = (evt: StorageEvent) => {
      if (evt.key === READER_FONT_SIZE_KEY || evt.key === LEGACY_READER_FONT_SIZE_KEY) {
        setExplicitSize(readInitialStoredSize());
      }
    };

    window.addEventListener(SYNC_EVENT_NAME, handleSync);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(SYNC_EVENT_NAME, handleSync);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const effectiveSize: ReaderFontSize = explicitSize ?? (isFullScreen ? 'lg' : 'md');

  const setSize = useCallback((next: ReaderFontSize) => {
    setExplicitSize(next);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(READER_FONT_SIZE_KEY, next);
      } catch {
        // ignore storage restrictions
      }
      window.dispatchEvent(new CustomEvent(SYNC_EVENT_NAME, { detail: { size: next } }));
    }
  }, []);

  const stepDown = useCallback(() => {
    const idx = SIZE_ORDER.indexOf(effectiveSize);
    if (idx > 0) {
      setSize(SIZE_ORDER[idx - 1]);
    }
  }, [effectiveSize, setSize]);

  const stepUp = useCallback(() => {
    const idx = SIZE_ORDER.indexOf(effectiveSize);
    if (idx < SIZE_ORDER.length - 1) {
      setSize(SIZE_ORDER[idx + 1]);
    }
  }, [effectiveSize, setSize]);

  const cssVars = useMemo<CSSProperties>(
    () =>
      ({
        '--reader-font-size': MOBILE_PX_MAP[effectiveSize],
        '--reader-line-height': '1.72',
      }) as CSSProperties,
    [effectiveSize]
  );

  return {
    size: explicitSize,
    effectiveSize,
    label: READER_SIZE_LABELS[effectiveSize],
    canStepDown: SIZE_ORDER.indexOf(effectiveSize) > 0,
    canStepUp: SIZE_ORDER.indexOf(effectiveSize) < SIZE_ORDER.length - 1,
    setSize,
    stepDown,
    stepUp,
    cssVars,
  };
}
