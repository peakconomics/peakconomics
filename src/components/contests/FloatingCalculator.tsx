'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Calculator,
  Delete,
  GripHorizontal,
  Minus,
  NotebookPen,
  Trash2,
  X,
} from 'lucide-react';
import { pick } from '@/lib/i18n/dictionary';
import { evaluateSafeExpression, getSafeCalcErrorMessage } from '@/lib/safe-calc';
import type { UiLanguage } from '@/lib/types';

export interface FloatingCalculatorProps {
  contestId: string;
  open: boolean;
  uiLang: UiLanguage;
  onClose: () => void;
}

interface CalcTapeItem {
  expression: string;
  result: string;
}

const DESKTOP_WIDTH = 280;
const MIN_TOP = 56;
const MARGIN = 8;

export function getContestScratchpadStorageKey(contestId: string): string {
  return `peakconomics:contest-scratchpad:${contestId}`;
}

export function FloatingCalculator({
  contestId,
  open,
  uiLang,
  onClose,
}: FloatingCalculatorProps) {
  const [activeTab, setActiveTab] = useState<'calc' | 'scratch'>('calc');
  const [minimized, setMinimized] = useState(false);

  // Calculator state
  const [expression, setExpression] = useState('');
  const [lastAnsValue, setLastAnsValue] = useState<number>(0);
  const [lastResultDisplay, setLastResultDisplay] = useState<string>('0');
  const [calcError, setCalcError] = useState<string | null>(null);
  const [tape, setTape] = useState<CalcTapeItem[]>([]);

  // Scratchpad state persisted in sessionStorage
  const [scratchText, setScratchText] = useState('');
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const saved = window.sessionStorage.getItem(getContestScratchpadStorageKey(contestId));
      if (typeof saved === 'string') setScratchText(saved);
    } catch {
      // ignore storage errors
    }
  }, [contestId]);

  const handleScratchChange = (next: string) => {
    setScratchText(next);
    try {
      window.sessionStorage.setItem(getContestScratchpadStorageKey(contestId), next);
    } catch {
      // ignore storage errors
    }
  };

  // Draggable desktop position state (clamped within viewport bounds)
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({ x: 16, y: 64 }));
  const positionInitializedRef = useRef(false);
  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number;
    offsetX: number;
    offsetY: number;
  }>({ active: false, pointerId: -1, offsetX: 0, offsetY: 0 });

  const clampPosition = useCallback((x: number, y: number, width = DESKTOP_WIDTH, height = 380) => {
    if (typeof window === 'undefined') return { x, y };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const maxX = Math.max(MARGIN, vw - width - MARGIN);
    const maxY = Math.max(MIN_TOP, vh - height - MARGIN);
    return {
      x: Math.min(Math.max(MARGIN, x), maxX),
      y: Math.min(Math.max(MIN_TOP, y), maxY),
    };
  }, []);

  // Position top-right (clear of desktop navigator on lg) once mounted/opened
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    if (!positionInitializedRef.current) {
      positionInitializedRef.current = true;
      const vw = window.innerWidth;
      const navOffset = vw >= 1024 ? 304 : 16;
      const initialX = Math.max(MARGIN, vw - DESKTOP_WIDTH - navOffset);
      setPos(clampPosition(initialX, 64));
    }

    const onResize = () => {
      const rect = panelRef.current?.getBoundingClientRect();
      setPos((prev) =>
        clampPosition(prev.x, prev.y, rect?.width || DESKTOP_WIDTH, rect?.height || 380)
      );
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open, clampPosition]);

  const onDragPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      offsetX: e.clientX - pos.x,
      offsetY: e.clientY - pos.y,
    };
  };

  const onDragPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.active || dragStateRef.current.pointerId !== e.pointerId) return;
    const rect = panelRef.current?.getBoundingClientRect();
    const next = clampPosition(
      e.clientX - dragStateRef.current.offsetX,
      e.clientY - dragStateRef.current.offsetY,
      rect?.width || DESKTOP_WIDTH,
      rect?.height || 380
    );
    setPos(next);
  };

  const onDragPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStateRef.current.pointerId === e.pointerId) {
      dragStateRef.current.active = false;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const evaluateCurrent = useCallback(() => {
    const res = evaluateSafeExpression(expression, lastAnsValue);
    if (!res.ok) {
      setCalcError(getSafeCalcErrorMessage(res.errorCode, uiLang));
      return;
    }
    setCalcError(null);
    setLastAnsValue(res.value);
    setLastResultDisplay(res.formatted);
    setTape((prev) => [{ expression: expression.trim(), result: res.formatted }, ...prev].slice(0, 5));
    setExpression(res.formatted);
  }, [expression, lastAnsValue, uiLang]);

  const appendToken = (token: string) => {
    setCalcError(null);
    setExpression((prev) => prev + token);
  };

  const handleBackspace = () => {
    setCalcError(null);
    setExpression((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setCalcError(null);
    setExpression('');
  };

  if (!open) return null;

  const stopBubble = (e: React.KeyboardEvent) => {
    e.stopPropagation();
  };

  const renderCalculatorBody = () => (
    <div className="space-y-2.5 p-3">
      {/* Display + Expression Input */}
      <div className="rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-2.5">
        <div className="mono flex items-center justify-between text-[10px] text-subtle">
          <span>Ans = {lastResultDisplay}</span>
          {tape.length > 0 && (
            <span className="truncate pl-2 text-right">{tape[0].expression}</span>
          )}
        </div>
        <input
          type="text"
          value={expression}
          onChange={(e) => {
            setCalcError(null);
            setExpression(e.target.value);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') {
              e.preventDefault();
              evaluateCurrent();
            }
          }}
          placeholder="0"
          aria-label={pick(uiLang, 'Ekspresi kalkulator', 'Calculator expression')}
          className="mono mt-1 w-full bg-transparent text-right text-base font-semibold text-fg outline-none tabular-nums placeholder:text-subtle"
        />
        {calcError && (
          <p role="alert" className="mt-1 text-right text-[10px] leading-snug text-wa">
            {calcError}
          </p>
        )}
      </div>

      {/* Scientific Function Row */}
      <div className="grid grid-cols-5 gap-1">
        {(
          [
            ['sqrt(', '√'],
            ['ln(', 'ln'],
            ['log(', 'log'],
            ['exp(', 'exp'],
            ['^', 'xʸ'],
          ] as const
        ).map(([tok, label]) => (
          <button
            key={label}
            type="button"
            onClick={() => appendToken(tok)}
            className="mono h-7 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] text-[11px] font-medium text-muted transition-colors hover:border-[var(--accent-primary)] hover:text-fg"
          >
            {label}
          </button>
        ))}
      </div>

      {/* Main 4-Column Keypad */}
      <div className="grid grid-cols-4 gap-1">
        <button
          type="button"
          onClick={handleClear}
          className="mono h-8 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] text-xs font-semibold text-wa transition-colors hover:border-wa"
        >
          C
        </button>
        <button
          type="button"
          onClick={() => appendToken('(')}
          className="mono h-8 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] text-xs text-fg hover:border-[var(--accent-primary)]"
        >
          (
        </button>
        <button
          type="button"
          onClick={() => appendToken(')')}
          className="mono h-8 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] text-xs text-fg hover:border-[var(--accent-primary)]"
        >
          )
        </button>
        <button
          type="button"
          onClick={handleBackspace}
          aria-label={pick(uiLang, 'Hapus satu karakter', 'Backspace')}
          className="inline-flex h-8 items-center justify-center rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] text-muted hover:border-[var(--accent-primary)] hover:text-fg"
        >
          <Delete className="h-3.5 w-3.5" strokeWidth={1.6} />
        </button>

        {(
          [
            ['7', '7'],
            ['8', '8'],
            ['9', '9'],
            ['/', '÷'],
            ['4', '4'],
            ['5', '5'],
            ['6', '6'],
            ['*', '×'],
            ['1', '1'],
            ['2', '2'],
            ['3', '3'],
            ['-', '−'],
            ['0', '0'],
            ['.', '.'],
            ['%', '%'],
            ['+', '+'],
          ] as const
        ).map(([tok, label]) => {
          const isOp = tok === '/' || tok === '*' || tok === '-' || tok === '+';
          return (
            <button
              key={label}
              type="button"
              onClick={() => appendToken(tok)}
              className={`mono h-8 rounded-sm border text-xs font-medium tabular-nums transition-colors ${
                isOp
                  ? 'border-[var(--border-hairline)] bg-[var(--surface-recessed)] font-semibold text-[var(--accent-primary)] hover:border-[var(--accent-primary)]'
                  : 'border-[var(--border-hairline)] bg-[var(--surface-canvas)] text-fg hover:border-[var(--border-strong)]'
              }`}
            >
              {label}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => appendToken('Ans')}
          className="mono col-span-2 h-8 rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-recessed)] text-xs font-medium text-fg hover:border-[var(--accent-primary)]"
        >
          Ans
        </button>
        <button
          type="button"
          onClick={evaluateCurrent}
          className="mono col-span-2 h-8 rounded-sm border border-[var(--accent-primary)] bg-[var(--accent-primary)] text-xs font-semibold text-[#141A10] transition-opacity hover:opacity-90"
        >
          =
        </button>
      </div>

      {/* Compact History Tape */}
      {tape.length > 0 && (
        <div className="space-y-1 border-t border-[var(--border-hairline)] pt-2">
          {tape.map((item, idx) => (
            <button
              key={`${item.expression}-${idx}`}
              type="button"
              onClick={() => appendToken(item.result)}
              className="mono flex w-full items-center justify-between gap-2 rounded-sm px-1.5 py-0.5 text-left text-[10px] text-muted transition-colors hover:bg-[var(--surface-recessed)] hover:text-fg"
            >
              <span className="truncate">{item.expression}</span>
              <span className="shrink-0 font-semibold text-fg tabular-nums">= {item.result}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const renderScratchpadBody = () => (
    <div className="space-y-2 p-3">
      <div className="flex items-center justify-between text-[11px] text-muted">
        <span>
          {pick(uiLang, 'Catatan sementara sesi ini', 'Session-only rough notes')}
        </span>
        {scratchText.length > 0 && (
          <button
            type="button"
            onClick={() => handleScratchChange('')}
            className="inline-flex items-center gap-1 text-[10px] text-muted hover:text-wa"
          >
            <Trash2 className="h-3 w-3" strokeWidth={1.6} />
            <span>{pick(uiLang, 'Bersihkan', 'Clear')}</span>
          </button>
        )}
      </div>
      <textarea
        rows={8}
        value={scratchText}
        onChange={(e) => handleScratchChange(e.target.value)}
        onKeyDown={stopBubble}
        placeholder={pick(
          uiLang,
          'Tulis rumus, elastisitas, persamaan MC = MR, atau perhitungan sementara…',
          'Jot down formulas, elasticities, MC = MR derivations, or intermediate steps…'
        )}
        aria-label={pick(uiLang, 'Catatan coretan', 'Exam scratchpad')}
        className="input mono peak-scroll w-full resize-none text-xs leading-relaxed"
      />
    </div>
  );

  // Minimized pill (both desktop draggable & mobile bottom-right pill)
  if (minimized) {
    return (
      <div
        data-floating-calculator="true"
        onKeyDown={stopBubble}
        className="fixed bottom-16 right-4 z-40 sm:bottom-auto"
        style={
          typeof window !== 'undefined' && window.innerWidth >= 640
            ? { left: `${pos.x}px`, top: `${pos.y}px`, right: 'auto', bottom: 'auto' }
            : undefined
        }
      >
        <div className="inline-flex items-center gap-1 rounded-sm border border-[var(--border-strong)] bg-[var(--surface-card)] px-2.5 py-1.5 text-xs text-fg">
          <button
            type="button"
            onClick={() => setMinimized(false)}
            className="mono inline-flex items-center gap-1.5 font-medium text-fg hover:text-[var(--accent-primary)] tabular-nums"
          >
            <Calculator className="h-3.5 w-3.5 text-[var(--accent-primary)]" strokeWidth={1.7} />
            <span>Calc: {lastResultDisplay}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={pick(uiLang, 'Tutup kalkulator', 'Close calculator')}
            className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-sm text-muted hover:text-fg"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Desktop (>= 640px): Draggable Non-Blocking Fixed Panel */}
      <div
        ref={panelRef}
        data-floating-calculator="true"
        role="region"
        aria-label={pick(uiLang, 'Kalkulator & Coretan Ujian', 'Exam Calculator & Scratchpad')}
        onKeyDown={stopBubble}
        style={{ left: `${pos.x}px`, top: `${pos.y}px`, width: `${DESKTOP_WIDTH}px` }}
        className="fixed z-40 hidden max-w-[calc(100vw-16px)] flex-col rounded-sm border border-[var(--border-strong)] bg-[var(--surface-card)] text-fg sm:flex"
      >
        {/* Drag Handle Header */}
        <div
          onPointerDown={onDragPointerDown}
          onPointerMove={onDragPointerMove}
          onPointerUp={onDragPointerUp}
          onPointerCancel={onDragPointerUp}
          className="flex cursor-grab select-none items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-2.5 py-1.5 active:cursor-grabbing"
        >
          <div className="flex items-center gap-1.5">
            <GripHorizontal className="h-3.5 w-3.5 text-subtle" strokeWidth={1.6} />
            <div className="inline-flex rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-card)] text-[10px]">
              <button
                type="button"
                onClick={() => setActiveTab('calc')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 font-medium transition-colors ${
                  activeTab === 'calc'
                    ? 'bg-[var(--accent-primary)] text-[#141A10]'
                    : 'text-muted hover:text-fg'
                }`}
              >
                <Calculator className="h-3 w-3" />
                <span>{pick(uiLang, 'Kalkulator', 'Calc')}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('scratch')}
                className={`inline-flex items-center gap-1 border-l border-[var(--border-hairline)] px-2 py-0.5 font-medium transition-colors ${
                  activeTab === 'scratch'
                    ? 'bg-[var(--accent-primary)] text-[#141A10]'
                    : 'text-muted hover:text-fg'
                }`}
              >
                <NotebookPen className="h-3 w-3" />
                <span>{pick(uiLang, 'Coretan', 'Notes')}</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setMinimized(true)}
              aria-label={pick(uiLang, 'Kecilkan', 'Minimize')}
              title={pick(uiLang, 'Kecilkan', 'Minimize')}
              className="inline-flex h-6 w-6 items-center justify-center rounded-sm text-muted hover:text-fg"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={pick(uiLang, 'Tutup', 'Close')}
              title={pick(uiLang, 'Tutup', 'Close')}
              className="inline-flex h-6 w-6 items-center justify-center rounded-sm text-muted hover:text-fg"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {activeTab === 'calc' ? renderCalculatorBody() : renderScratchpadBody()}
      </div>

      {/* Mobile (< 640px): Non-Blocking Anchored Collapsible Bottom Panel */}
      <div
        data-floating-calculator="true"
        role="region"
        aria-label={pick(uiLang, 'Kalkulator & Coretan Ujian', 'Exam Calculator & Scratchpad')}
        onKeyDown={stopBubble}
        className="fixed inset-x-0 bottom-0 z-40 flex max-h-[54vh] flex-col border-t border-[var(--border-strong)] bg-[var(--surface-card)] text-fg sm:hidden"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-3 py-2">
          <div className="inline-flex rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-card)] text-[11px]">
            <button
              type="button"
              onClick={() => setActiveTab('calc')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 font-medium ${
                activeTab === 'calc'
                  ? 'bg-[var(--accent-primary)] text-[#141A10]'
                  : 'text-muted'
              }`}
            >
              <Calculator className="h-3 w-3" />
              <span>{pick(uiLang, 'Kalkulator', 'Calculator')}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('scratch')}
              className={`inline-flex items-center gap-1 border-l border-[var(--border-hairline)] px-2.5 py-1 font-medium ${
                activeTab === 'scratch'
                  ? 'bg-[var(--accent-primary)] text-[#141A10]'
                  : 'text-muted'
              }`}
            >
              <NotebookPen className="h-3 w-3" />
              <span>{pick(uiLang, 'Coretan', 'Scratchpad')}</span>
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setMinimized(true)}
              aria-label={pick(uiLang, 'Kecilkan', 'Minimize')}
              className="inline-flex h-7 w-7 items-center justify-center rounded-sm border border-[var(--border-hairline)] text-muted"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={pick(uiLang, 'Tutup', 'Close')}
              className="inline-flex h-7 w-7 items-center justify-center rounded-sm border border-[var(--border-hairline)] text-muted"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="peak-scroll min-h-0 flex-1 overflow-y-auto">
          {activeTab === 'calc' ? renderCalculatorBody() : renderScratchpadBody()}
        </div>
      </div>
    </>
  );
}
