'use client';

import React, { useState } from 'react';
import { Eye, EyeOff, Maximize2, Minimize2 } from 'lucide-react';
import { pick } from '@/lib/i18n/dictionary';
import type { UiLanguage } from '@/lib/types';
import { MarkdownMath } from '@/components/ui/MarkdownMath';

interface ControllableAnswerPreviewProps {
  uiLang: UiLanguage;
  previewLang: UiLanguage;
  onChangePreviewLang?: (lang: UiLanguage) => void;
  /** Primary markdown/LaTeX content representing the current draft answer (numeric expression, selected MCQ label, etc.) */
  answerContent: string;
  /** Optional unit badge or tolerance caption shown cleanly inside the preview */
  metaBadge?: string | null;
  /** Optional gentle validation warning (e.g., if user typed LaTeX inside a plain numeric answer) */
  warningNote?: string | null;
  /** Optional math scratchpad input allowing students to verify LaTeX expressions right in the preview */
  allowFormulaNote?: boolean;
  emptyText: string;
  defaultOpen?: boolean;
}

/**
 * Controllable live LaTeX & formatting preview pane for the Olympiad Solver Desk.
 * Provides explicit On/Off toggle, Compact/Expanded density, A-/A+ text scale, and ID|EN language controls.
 */
export function ControllableAnswerPreview({
  uiLang,
  previewLang,
  onChangePreviewLang,
  answerContent,
  metaBadge,
  warningNote,
  allowFormulaNote = false,
  emptyText,
  defaultOpen = true,
}: ControllableAnswerPreviewProps) {
  const [enabled, setEnabled] = useState(defaultOpen);
  const [expanded, setExpanded] = useState(false);
  const [largeFont, setLargeFont] = useState(false);
  const [localLang, setLocalLang] = useState<UiLanguage>(previewLang);
  const [formulaNote, setFormulaNote] = useState('');

  const activeLang = onChangePreviewLang ? previewLang : localLang;
  const setLang = (next: UiLanguage) => {
    setLocalLang(next);
    onChangePreviewLang?.(next);
  };

  return (
    <div className="rounded-[2px] border border-line bg-panel/60">
      {/* Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/80 px-3 py-1.5 text-[11px]">
        <button
          type="button"
          onClick={() => setEnabled((v) => !v)}
          aria-pressed={enabled}
          className="inline-flex items-center gap-1.5 font-medium text-fg transition-colors hover:text-gold"
        >
          {enabled ? (
            <Eye className="h-3.5 w-3.5 text-gold" strokeWidth={1.5} />
          ) : (
            <EyeOff className="h-3.5 w-3.5 text-subtle" strokeWidth={1.5} />
          )}
          <span>
            {pick(uiLang, 'Pratinjau:', 'Preview:')}{' '}
            <strong className={enabled ? 'text-gold' : 'text-muted'}>
              {enabled ? pick(uiLang, 'Aktif', 'On') : pick(uiLang, 'Mati', 'Off')}
            </strong>
          </span>
        </button>

        {enabled && (
          <div className="flex flex-wrap items-center gap-2 text-[10px]">
            {/* Compact vs Expanded */}
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mono inline-flex items-center gap-1 rounded-[2px] border border-line px-1.5 py-0.5 uppercase tracking-wider text-muted hover:border-line-strong hover:text-fg"
              title={
                expanded
                  ? pick(uiLang, 'Tampilan ringkas', 'Compact preview')
                  : pick(uiLang, 'Perluas pratinjau', 'Expanded preview')
              }
            >
              {expanded ? (
                <Minimize2 className="h-3 w-3" strokeWidth={1.5} />
              ) : (
                <Maximize2 className="h-3 w-3" strokeWidth={1.5} />
              )}
              <span>{expanded ? pick(uiLang, 'Ringkas', 'Compact') : pick(uiLang, 'Luas', 'Expanded')}</span>
            </button>

            {/* A- / A+ scale */}
            <div className="mono inline-flex items-center rounded-[2px] border border-line">
              <button
                type="button"
                onClick={() => setLargeFont(false)}
                className={`px-1.5 py-0.5 ${!largeFont ? 'bg-panel-alt font-semibold text-gold' : 'text-muted hover:text-fg'}`}
              >
                A-
              </button>
              <button
                type="button"
                onClick={() => setLargeFont(true)}
                className={`border-l border-line px-1.5 py-0.5 ${largeFont ? 'bg-panel-alt font-semibold text-gold' : 'text-muted hover:text-fg'}`}
              >
                A+
              </button>
            </div>

            {/* ID | EN switcher */}
            <div className="mono inline-flex items-center gap-1 border-l border-line pl-2 text-muted">
              <button
                type="button"
                onClick={() => setLang('id')}
                className={activeLang === 'id' ? 'font-semibold text-gold underline' : 'hover:text-fg'}
              >
                ID
              </button>
              <span className="text-subtle">|</span>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={activeLang === 'en' ? 'font-semibold text-gold underline' : 'hover:text-fg'}
              >
                EN
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Live Rendered Preview Body */}
      {enabled && (
        <div className={`space-y-2.5 px-3.5 ${expanded ? 'py-4' : 'py-2.5'}`}>
          {metaBadge && (
            <div className="mono text-[11px] uppercase tracking-[0.08em] text-subtle">
              {metaBadge}
            </div>
          )}

          <div
            className={`rounded-[2px] border border-line/70 bg-canvas ${
              expanded ? 'min-h-[112px] p-4' : 'min-h-[48px] p-2.5'
            }`}
          >
            {answerContent.trim() ? (
              <MarkdownMath
                content={answerContent}
                className={`${largeFont ? 'text-base leading-relaxed' : 'text-sm'} [&>p:last-child]:mb-0`}
              />
            ) : (
              <span className="text-xs italic text-subtle">{emptyText}</span>
            )}
          </div>

          {warningNote && (
            <p className="border-l-2 border-pr bg-pr/10 px-2.5 py-1.5 text-[11px] text-pr">
              {warningNote}
            </p>
          )}

          {allowFormulaNote && (
            <div className="space-y-1.5 border-t border-line/60 pt-2">
              <label className="text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">
                {pick(
                  uiLang,
                  'Catatan Rumus / Verifikasi LaTeX ($...$ atau $$...$$)',
                  'Formula Scratch / LaTeX Preview ($...$ or $$...$$)'
                )}
              </label>
              <input
                type="text"
                value={formulaNote}
                onChange={(e) => setFormulaNote(e.target.value)}
                placeholder="e.g. $MR = 100 - 4Q = 20 \Rightarrow Q^* = 20$"
                className="input mono bg-canvas py-1 text-xs"
              />
              {formulaNote.trim() && (
                <div className="rounded-[2px] border border-line/60 bg-canvas px-3 py-2">
                  <MarkdownMath
                    content={formulaNote}
                    className={`${largeFont ? 'text-base' : 'text-xs'} [&>p:last-child]:mb-0`}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
