'use client';

import React, { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  Bold,
  BookOpen,
  Grid2x2,
  ImagePlus,
  Italic,
  List,
  ListOrdered,
  Table2,
  Tag,
  X,
} from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { pick } from '@/lib/i18n/dictionary';
import {
  buildCaseStudyCallout,
  buildFractionSnippet,
  OSN_FORMULA_TEMPLATES,
  QUICK_MATH_SYMBOLS,
  QUICK_SUB_SUP,
} from '@/lib/markdown-builders';
import { insertMathSnippet, preprocessMathText } from '@/lib/math-text';
import type { UiLanguage } from '@/lib/types';
import type { RichTextDrawerKind } from '@/components/editor/RichTextDrawers';

const RichTextDrawers = dynamic(
  () => import('@/components/editor/RichTextDrawers').then((m) => m.RichTextDrawers),
  {
    ssr: false,
    loading: () => (
      <div className="rounded-[2px] border border-line bg-panel px-3 py-3 text-xs text-muted">
        Loading editor tool…
      </div>
    ),
  }
);

export interface RichTextToolbarProps {
  value: string;
  onChange: (nextValue: string) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  uiLang: UiLanguage;
  /** Active content-tab language (`id` or `en`) so inserted excerpts & snippets match the edited version. */
  contentLang?: UiLanguage;
  supabase?: SupabaseClient | null;
  userId?: string | null;
  /** Optional problem or draft identifier used for clean storage folder grouping. */
  problemId?: string;
  /** Invoked whenever an image is uploaded so the parent editor can track orphan cleanup. */
  onMediaUploaded?: (storagePath: string) => void;
  /** When true (e.g. Zero-Storage Journal studio), hides the Supabase Storage image upload trigger. */
  hideMediaUpload?: boolean;
}

/**
 * Compact inline hairline math syntax warning banner rendered directly beneath
 * any textarea whose content triggers `preprocessMathText(value).warnings`.
 */
export function MathWarningBanner({
  value,
  uiLang,
}: {
  value: string;
  uiLang: UiLanguage;
}) {
  const warnings = useMemo(() => {
    if (!value || (!value.includes('$') && !value.includes('\\(') && !value.includes('\\['))) {
      return [];
    }
    return preprocessMathText(value).warnings;
  }, [value]);

  if (warnings.length === 0) return null;

  return (
    <div
      role="alert"
      className="mt-1.5 flex items-start gap-2 rounded-[2px] border border-[#C95B4C] bg-[#C95B4C]/10 px-2.5 py-1.5 text-xs text-[#C95B4C]"
    >
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
      <span>
        {pick(
          uiLang,
          'Peringatan sintaks matematika: periksa tanda $ yang belum tertutup atau sintaks LaTeX yang tidak valid.',
          'Math syntax warning: check unclosed $ delimiters or invalid LaTeX syntax.'
        )}
      </span>
    </div>
  );
}

/**
 * Compact `∑ Math` / `∑ Rumus` insert popover button for sub-question prompt textareas.
 */
export function QuickMathInsertButton({
  value,
  onChange,
  textareaRef,
  uiLang,
}: {
  value: string;
  onChange: (nextValue: string) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  uiLang: UiLanguage;
}) {
  const [open, setOpen] = useState(false);
  const [fracNum, setFracNum] = useState('ΔQ');
  const [fracDen, setFracDen] = useState('ΔP');

  const handleInsert = (snippet: string) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const { nextValue, nextCursor } = insertMathSnippet(value, start, end, snippet);
    onChange(nextValue);
    if (el) {
      window.requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      });
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={pick(uiLang, 'Rumus Matematika & Ekonomi', 'Math & Economics Formulas')}
        className={`inline-flex min-h-[32px] items-center gap-1 whitespace-nowrap rounded-[2px] border px-2 py-1 text-xs leading-none transition-colors ${
          open
            ? 'border-gold bg-gold/10 text-gold'
            : 'border-line bg-panel text-fg hover:border-line-strong'
        }`}
      >
        <span>{pick(uiLang, '∑ Rumus', '∑ Math')}</span>
      </button>

      {open && (
        <div className="mt-2 space-y-2.5 rounded-[2px] border border-line-strong bg-panel p-2.5 text-xs">
          <div className="flex items-center justify-between border-b border-line pb-1.5">
            <span className="eyebrow text-gold">
              {pick(uiLang, 'Sisipkan Rumus & Simbol', 'Insert Formula & Symbols')}
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-muted hover:text-fg"
              aria-label="Close"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap gap-1">
            {QUICK_MATH_SYMBOLS.map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => handleInsert(sym)}
                className="mono inline-flex h-7 min-w-[28px] items-center justify-center rounded-[2px] border border-line bg-panel-alt/50 px-1.5 text-xs text-fg hover:border-gold hover:text-gold"
              >
                {sym}
              </button>
            ))}
            {QUICK_SUB_SUP.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => handleInsert(item.snippet)}
                className="mono inline-flex h-7 items-center justify-center rounded-[2px] border border-line bg-panel-alt/30 px-2 text-xs text-muted hover:border-gold hover:text-fg"
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2">
            <input
              type="text"
              value={fracNum}
              onChange={(e) => setFracNum(e.target.value)}
              placeholder={pick(uiLang, 'Pembilang', 'Numerator')}
              className="input mono w-24 py-1 text-xs"
            />
            <span className="mono text-subtle">/</span>
            <input
              type="text"
              value={fracDen}
              onChange={(e) => setFracDen(e.target.value)}
              placeholder={pick(uiLang, 'Penyebut', 'Denominator')}
              className="input mono w-24 py-1 text-xs"
            />
            <button
              type="button"
              onClick={() => handleInsert(buildFractionSnippet(fracNum, fracDen))}
              className="btn-ghost py-1 text-[11px]"
            >
              {pick(uiLang, 'Pecahan', 'Fraction')}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-1.5 border-t border-line pt-2 sm:grid-cols-2">
            {OSN_FORMULA_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => handleInsert(tpl.snippet)}
                className="flex items-center justify-between gap-2 rounded-[2px] border border-line bg-canvas px-2 py-1 text-left transition-colors hover:border-gold"
              >
                <span className="truncate font-medium text-fg">
                  {uiLang === 'id' ? tpl.labelId : tpl.labelEn}
                </span>
                <span className="mono shrink-0 text-[10px] text-gold">{tpl.preview}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function RichTextToolbar({
  value,
  onChange,
  textareaRef,
  uiLang,
  contentLang,
  supabase,
  userId,
  problemId,
  onMediaUploaded,
  hideMediaUpload = false,
}: RichTextToolbarProps) {
  const snippetLang = contentLang ?? uiLang;
  const [drawer, setDrawer] = useState<'none' | RichTextDrawerKind>('none');
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);

  const insertAtCursor = (snippet: string, wrapBefore?: string, wrapAfter?: string) => {
    const el = textareaRef.current;
    if (!el) {
      const next = wrapBefore ? `${value}${wrapBefore}${snippet}${wrapAfter ?? ''}` : `${value}${snippet}`;
      onChange(next);
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const selected = value.slice(start, end);
    const replacement = wrapBefore
      ? `${wrapBefore}${selected || snippet}${wrapAfter ?? wrapBefore}`
      : snippet;
    const next = `${value.slice(0, start)}${replacement}${value.slice(end)}`;
    onChange(next);

    window.requestAnimationFrame(() => {
      el.focus();
      const cursorPos = start + replacement.length;
      el.setSelectionRange(cursorPos, cursorPos);
    });
  };

  const insertMathAtCursor = (snippet: string, isDisplay?: boolean) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const { nextValue, nextCursor } = insertMathSnippet(value, start, end, snippet, isDisplay);
    onChange(nextValue);

    if (el) {
      window.requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      });
    }
  };

  const toggleDrawer = (target: RichTextDrawerKind) => {
    setUploadNotice(null);
    setDrawer((cur) => (cur === target ? 'none' : target));
  };

  const handleUploadSuccess = (msg: string) => {
    setUploadNotice(msg);
    window.setTimeout(() => {
      setUploadNotice((cur) => (cur === msg ? null : cur));
    }, 5000);
  };

  const btnBase =
    'inline-flex min-h-[36px] lg:min-h-0 items-center justify-center gap-1 whitespace-nowrap rounded-[2px] px-2 py-1 lg:px-1.5 text-xs leading-none transition-colors';

  return (
    <div className="mb-1.5 space-y-2">
      {/* Single-Row Desktop Formatting Toolbar (wraps cleanly on < 1024px) */}
      <div className="flex flex-wrap items-center gap-1 rounded-[2px] border border-line border-b bg-panel-alt/50 px-2 py-1.5 lg:flex-nowrap">
        <button
          type="button"
          title={pick(uiLang, 'Tebal', 'Bold')}
          onClick={() => insertAtCursor('bold text', '**')}
          className={`${btnBase} text-muted hover:bg-panel hover:text-fg`}
        >
          <Bold className="h-3.5 w-3.5" strokeWidth={1.6} />
        </button>
        <button
          type="button"
          title={pick(uiLang, 'Miring', 'Italic')}
          onClick={() => insertAtCursor('italic text', '*')}
          className={`${btnBase} text-muted hover:bg-panel hover:text-fg`}
        >
          <Italic className="h-3.5 w-3.5" strokeWidth={1.6} />
        </button>
        <button
          type="button"
          title={pick(uiLang, 'Sorot Istilah Kunci', 'Key Term Highlight')}
          onClick={() => insertAtCursor('key term', '`')}
          className={`${btnBase} font-medium text-muted hover:bg-panel hover:text-fg`}
        >
          <Tag className="h-3 w-3 shrink-0" strokeWidth={1.6} />
          <span>{pick(uiLang, 'Istilah', 'Term')}</span>
        </button>
        <button
          type="button"
          title={pick(uiLang, 'Daftar Poin', 'Bullet List')}
          onClick={() => insertAtCursor('\n- Item 1\n- Item 2\n')}
          className={`${btnBase} text-muted hover:bg-panel hover:text-fg`}
        >
          <List className="h-3.5 w-3.5" strokeWidth={1.6} />
        </button>
        <button
          type="button"
          title={pick(uiLang, 'Daftar Bernomor', 'Numbered List')}
          onClick={() => insertAtCursor('\n1. Step 1\n2. Step 2\n')}
          className={`${btnBase} text-muted hover:bg-panel hover:text-fg`}
        >
          <ListOrdered className="h-3.5 w-3.5" strokeWidth={1.6} />
        </button>
        <button
          type="button"
          title={pick(uiLang, 'Kotak Studi Kasus / Kutipan', 'Case Study / Excerpt Box')}
          onClick={() =>
            insertAtCursor(
              `\n${buildCaseStudyCallout(
                pick(snippetLang, 'Studi Kasus', 'Case Study'),
                pick(
                  snippetLang,
                  'Tulis kutipan data atau konteks ekonomi di sini.',
                  'Write the economic excerpt or case context here.'
                )
              )}\n`
            )
          }
          className={`${btnBase} font-medium text-muted hover:bg-panel hover:text-fg`}
        >
          <BookOpen className="h-3 w-3 shrink-0" strokeWidth={1.6} />
          <span>{pick(uiLang, 'Kutipan', 'Excerpt')}</span>
        </button>

        <span className="mx-0.5 h-4 w-[1px] shrink-0 bg-line" aria-hidden="true" />

        <button
          type="button"
          onClick={() => toggleDrawer('math')}
          title={pick(uiLang, 'Rumus Matematika & Ekonomi', 'Math & Economics Formulas')}
          className={`${btnBase} border font-medium ${
            drawer === 'math'
              ? 'border-gold bg-gold/10 text-gold'
              : 'border-transparent text-fg hover:bg-panel'
          }`}
        >
          <span>{pick(uiLang, '∑ Rumus', '∑ Math')}</span>
        </button>

        <button
          type="button"
          onClick={() => toggleDrawer('table')}
          title={pick(uiLang, 'Pembuat Tabel Data', 'Data Table Builder')}
          className={`${btnBase} border font-medium ${
            drawer === 'table'
              ? 'border-gold bg-gold/10 text-gold'
              : 'border-transparent text-muted hover:bg-panel hover:text-fg'
          }`}
        >
          <Table2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
          <span>{pick(uiLang, 'Tabel', 'Table')}</span>
        </button>

        <button
          type="button"
          onClick={() => toggleDrawer('payoff')}
          title={pick(uiLang, 'Matriks Payoff 2×2', '2×2 Payoff Matrix')}
          className={`${btnBase} border font-medium ${
            drawer === 'payoff'
              ? 'border-gold bg-gold/10 text-gold'
              : 'border-transparent text-muted hover:bg-panel hover:text-fg'
          }`}
        >
          <Grid2x2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
          <span>{pick(uiLang, 'Matriks 2x2', '2x2 Matrix')}</span>
        </button>

        {!hideMediaUpload && (
          <button
            type="button"
            onClick={() => toggleDrawer('image')}
            title={pick(uiLang, 'Unggah Grafik / Gambar', 'Upload Chart / Image')}
            className={`${btnBase} border font-medium ${
              drawer === 'image'
                ? 'border-gold bg-gold/10 text-gold'
                : 'border-transparent text-muted hover:bg-panel hover:text-fg'
            }`}
          >
            <ImagePlus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
            <span>{pick(uiLang, 'Gambar', 'Image')}</span>
          </button>
        )}
      </div>

      {uploadNotice && (
        <div
          role="status"
          className="mono rounded-[2px] border border-ac/40 bg-ac/10 px-2.5 py-1 text-[11px] text-ac"
        >
          {uploadNotice}
        </div>
      )}

      {drawer !== 'none' && (
        <RichTextDrawers
          drawer={drawer}
          uiLang={uiLang}
          supabase={supabase}
          userId={userId}
          problemId={problemId}
          onInsertAtCursor={insertAtCursor}
          onInsertMathAtCursor={insertMathAtCursor}
          onMediaUploaded={onMediaUploaded}
          onUploadSuccess={handleUploadSuccess}
          onClose={() => setDrawer('none')}
        />
      )}
    </div>
  );
}
