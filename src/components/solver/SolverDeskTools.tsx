'use client';

import React, { useEffect, useState } from 'react';
import { Calculator as CalcIcon, Delete, Eraser, NotebookPen, X } from 'lucide-react';
import { pick } from '@/lib/i18n/dictionary';
import { evaluateCalculatorExpression } from '@/lib/markdown-builders';
import type { UiLanguage } from '@/lib/types';

interface ScratchpadPanelProps {
  problemCode: string;
  uiLang: UiLanguage;
  onClose: () => void;
}

export function ScratchpadPanel({ problemCode, uiLang, onClose }: ScratchpadPanelProps) {
  const storageKey = `pkc_scratch_${problemCode}`;
  const [notes, setNotes] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      setNotes(saved ?? '');
    } catch {
      setNotes('');
    }
    setLoaded(true);
  }, [storageKey]);

  const updateNotes = (val: string) => {
    setNotes(val);
    try {
      if (val) window.localStorage.setItem(storageKey, val);
      else window.localStorage.removeItem(storageKey);
    } catch {
      // Ignore storage quota errors
    }
  };

  return (
    <div className="rounded-[2px] border border-line-strong bg-panel p-3.5">
      <div className="mb-2 flex items-center justify-between border-b border-line pb-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-gold">
          <NotebookPen className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>{pick(uiLang, 'Catatan Coretan', 'Scratchpad')}</span>
        </span>
        <div className="flex items-center gap-2">
          {notes.length > 0 && (
            <button
              type="button"
              onClick={() => updateNotes('')}
              className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-wa"
            >
              <Eraser className="h-3 w-3" strokeWidth={1.5} />
              <span>{pick(uiLang, 'Bersihkan', 'Clear')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scratchpad"
            className="text-muted hover:text-fg"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <textarea
        rows={6}
        value={loaded ? notes : ''}
        onChange={(e) => updateNotes(e.target.value)}
        placeholder={pick(
          uiLang,
          'Catat persamaan, langkah substitusi, atau eliminasi opsi di sini. Tersimpan otomatis per soal.',
          'Jot down equations, derivations, or elimination notes here. Auto-saved locally per problem.'
        )}
        className="input mono bg-canvas text-xs leading-relaxed"
      />
      <div className="mt-1.5 flex justify-between text-[10px] text-subtle">
        <span>{pick(uiLang, 'Tersimpan lokal di peramban', 'Saved locally in browser')}</span>
        <span className="mono tabular-nums">{notes.length} chars</span>
      </div>
    </div>
  );
}

interface CalculatorPanelProps {
  uiLang: UiLanguage;
  onClose: () => void;
}

const KEYPAD_ROWS = [
  ['(', ')', '%', '^'],
  ['7', '8', '9', '/'],
  ['4', '5', '6', '*'],
  ['1', '2', '3', '-'],
  ['0', '.', '=', '+'],
] as const;

export function CalculatorPanel({ uiLang, onClose }: CalculatorPanelProps) {
  const [expr, setExpr] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [history, setHistory] = useState<{ expr: string; ans: string }[]>([]);

  const compute = () => {
    if (!expr.trim()) return;
    const val = evaluateCalculatorExpression(expr);
    if (val === null) {
      setError(true);
      setResult(null);
      return;
    }
    const formatted = String(val);
    setError(false);
    setResult(formatted);
    setHistory((prev) => [{ expr: expr.trim(), ans: formatted }, ...prev].slice(0, 5));
  };

  const pressKey = (key: string) => {
    setError(false);
    if (key === '=') {
      compute();
      return;
    }
    setExpr((prev) => `${prev}${key}`);
  };

  return (
    <div className="rounded-[2px] border border-line-strong bg-panel p-3.5">
      <div className="mb-2.5 flex items-center justify-between border-b border-line pb-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-gold">
          <CalcIcon className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>{pick(uiLang, 'Kalkulator Olimpiade', 'Desk Calculator')}</span>
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close calculator"
          className="text-muted hover:text-fg"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Expression Display */}
      <div className="mb-2.5 rounded-[2px] border border-line bg-canvas p-2.5">
        <input
          type="text"
          value={expr}
          onChange={(e) => {
            setError(false);
            setExpr(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              compute();
            }
          }}
          placeholder="(100 - 20) / 2^2"
          aria-label="Calculator expression"
          className="mono w-full bg-transparent text-right text-sm text-fg placeholder:text-subtle focus:outline-none"
        />
        <div className="mono tabular-nums mt-1 min-h-[20px] text-right text-sm font-semibold">
          {error ? (
            <span className="text-wa">{pick(uiLang, 'Ekspresi tidak valid', 'Invalid expression')}</span>
          ) : result !== null ? (
            <span className="text-gold">= {result}</span>
          ) : (
            <span className="text-[11px] font-normal text-subtle">
              {pick(uiLang, 'Mendukung + − × ÷ ^ % ( )', 'Supports + − × ÷ ^ % ( )')}
            </span>
          )}
        </div>
      </div>

      {/* Control Row */}
      <div className="mb-1.5 grid grid-cols-3 gap-1">
        <button
          type="button"
          onClick={() => {
            setExpr('');
            setResult(null);
            setError(false);
          }}
          className="mono rounded-[2px] border border-line bg-canvas py-1.5 text-xs font-medium text-muted hover:border-line-strong hover:text-fg"
        >
          AC
        </button>
        <button
          type="button"
          onClick={() => setExpr((prev) => prev.slice(0, -1))}
          className="inline-flex items-center justify-center rounded-[2px] border border-line bg-canvas py-1.5 text-muted hover:border-line-strong hover:text-fg"
          aria-label="Backspace"
        >
          <Delete className="h-3.5 w-3.5" strokeWidth={1.5} />
        </button>
        <button
          type="button"
          disabled={result === null}
          onClick={() => result !== null && setExpr(result)}
          className="mono rounded-[2px] border border-line bg-canvas py-1.5 text-xs font-medium text-gold hover:border-gold disabled:opacity-35"
        >
          ANS
        </button>
      </div>

      {/* Keypad */}
      <div className="grid grid-cols-4 gap-1">
        {KEYPAD_ROWS.flat().map((k) => {
          const isEquals = k === '=';
          const isOp = ['+', '-', '*', '/', '^', '%', '(', ')'].includes(k);
          return (
            <button
              key={k}
              type="button"
              onClick={() => pressKey(k)}
              className={`mono rounded-[2px] border py-2 text-xs font-semibold transition-colors ${
                isEquals
                  ? 'border-gold bg-gold text-[#141A10] hover:bg-gold-hover'
                  : isOp
                    ? 'border-line bg-panel-alt/70 text-gold hover:border-gold/60'
                    : 'border-line bg-canvas text-fg hover:border-line-strong hover:bg-panel-alt/40'
              }`}
            >
              {k === '*' ? '×' : k === '/' ? '÷' : k}
            </button>
          );
        })}
      </div>

      {history.length > 0 && (
        <div className="mt-2.5 space-y-1 border-t border-line pt-2 text-[11px]">
          {history.map((h, i) => (
            <button
              key={`${h.expr}-${i}`}
              type="button"
              onClick={() => setExpr(h.ans)}
              className="mono flex w-full items-center justify-between text-left text-muted hover:text-fg"
            >
              <span className="truncate">{h.expr}</span>
              <span className="ml-2 shrink-0 font-semibold text-gold">= {h.ans}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
