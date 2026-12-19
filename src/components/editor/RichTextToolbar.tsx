'use client';

import React, { useMemo, useRef, useState } from 'react';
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
  buildMarkdownTable,
  buildPayoffMatrixBlock,
  OSN_FORMULA_TEMPLATES,
  type PayoffMatrixData,
  QUICK_MATH_SYMBOLS,
  QUICK_SUB_SUP,
} from '@/lib/markdown-builders';
import { insertMathSnippet, preprocessMathText } from '@/lib/math-text';
import type { UiLanguage } from '@/lib/types';

export interface RichTextToolbarProps {
  value: string;
  onChange: (nextValue: string) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  uiLang: UiLanguage;
  /** Active content-tab language (`id` or `en`) so inserted excerpts & snippets match the edited version. */
  contentLang?: UiLanguage;
  supabase?: SupabaseClient | null;
  userId?: string | null;
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/gif']);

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
}: RichTextToolbarProps) {
  const snippetLang = contentLang ?? uiLang;
  const [drawer, setDrawer] = useState<'none' | 'math' | 'table' | 'payoff' | 'image'>('none');

  // Fraction builder state
  const [fracNum, setFracNum] = useState('ΔQ');
  const [fracDen, setFracDen] = useState('ΔP');

  // Visual Table builder state
  const [tableCols, setTableCols] = useState(3);
  const [tableRows, setTableRows] = useState(3);
  const [includeHeader, setIncludeHeader] = useState(true);
  const [headers, setHeaders] = useState<string[]>(['Year', 'Nominal GDP', 'CPI']);
  const [cells, setCells] = useState<string[][]>([
    ['2023', '1,000', '100'],
    ['2024', '1,150', '105'],
    ['2025', '1,320', '110'],
  ]);

  // 2x2 Payoff Matrix builder state
  const [payoff, setPayoff] = useState<PayoffMatrixData>({
    title: '',
    player1: 'Firm A',
    player2: 'Firm B',
    p1Strategies: ['Low Price', 'High Price'],
    p2Strategies: ['Low Price', 'High Price'],
    cells: [
      [
        { p1: '40', p2: '40' },
        { p1: '85', p2: '20' },
      ],
      [
        { p1: '20', p2: '85' },
        { p1: '65', p2: '65' },
      ],
    ],
  });

  // Image upload state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [imageCaption, setImageCaption] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);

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

  const resizeTableGrid = (nextRows: number, nextCols: number) => {
    const r = Math.max(1, Math.min(8, nextRows));
    const c = Math.max(2, Math.min(6, nextCols));
    setTableRows(r);
    setTableCols(c);
    setHeaders((prev) => Array.from({ length: c }, (_, i) => prev[i] ?? `Col ${i + 1}`));
    setCells((prev) =>
      Array.from({ length: r }, (_, ri) =>
        Array.from({ length: c }, (_, ci) => prev[ri]?.[ci] ?? '')
      )
    );
  };

  const handleInsertTable = () => {
    const md = `\n${buildMarkdownTable(headers.slice(0, tableCols), cells.slice(0, tableRows), includeHeader)}\n`;
    insertAtCursor(md);
    setDrawer('none');
  };

  const handleInsertPayoff = () => {
    insertAtCursor(buildPayoffMatrixBlock(payoff));
    setDrawer('none');
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadErr(null);

    if (!ALLOWED_MIME.has(file.type)) {
      setUploadErr(
        pick(
          uiLang,
          'Format gambar harus PNG, JPG, WEBP, atau GIF.',
          'Image must be PNG, JPG, WEBP, or GIF.'
        )
      );
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setUploadErr(pick(uiLang, 'Ukuran gambar maksimal 5 MB.', 'Maximum image size is 5 MB.'));
      return;
    }
    if (!supabase || !userId) {
      setUploadErr(
        pick(
          uiLang,
          'Sesi unggah belum tersedia. Pastikan Anda sudah masuk.',
          'Upload session unavailable. Please sign in first.'
        )
      );
      return;
    }

    setUploading(true);
    try {
      const ext = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
      const storagePath = `${userId}/fig-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('problem-media')
        .upload(storagePath, file, {
          contentType: file.type,
          upsert: false,
        });
      if (upErr) {
        throw new Error(upErr.message);
      }
      const { data: pub } = supabase.storage.from('problem-media').getPublicUrl(storagePath);
      const caption = imageCaption.trim() || file.name.replace(/\.[^.]+$/, '');
      insertAtCursor(`\n![${caption}](${pub.publicUrl})\n`);
      setImageCaption('');
      setDrawer('none');
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const toggleDrawer = (target: typeof drawer) => {
    setUploadErr(null);
    setDrawer((cur) => (cur === target ? 'none' : target));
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
      </div>

      {/* 1. ∑ Math Drawer (Whitespace-Guaranteed Click-to-Insert) */}
      {drawer === 'math' && (
        <div className="space-y-3 rounded-[2px] border border-line-strong bg-panel p-3 text-xs">
          <div className="flex items-center justify-between border-b border-line pb-2">
            <span className="eyebrow text-gold">
              {pick(uiLang, 'Simbol Cepat & Template Rumus Ekonomi', 'Quick Symbols & Economics Formula Templates')}
            </span>
            <button
              type="button"
              onClick={() => setDrawer('none')}
              className="text-muted hover:text-fg"
              aria-label="Close"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap gap-1">
              {QUICK_MATH_SYMBOLS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => insertMathAtCursor(sym, false)}
                  className="mono inline-flex h-7 min-w-[28px] items-center justify-center rounded-[2px] border border-line bg-panel-alt/50 px-1.5 text-xs text-fg transition-colors hover:border-gold hover:text-gold"
                >
                  {sym}
                </button>
              ))}
              {QUICK_SUB_SUP.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => insertMathAtCursor(item.snippet, false)}
                  className="mono inline-flex h-7 items-center justify-center rounded-[2px] border border-line bg-panel-alt/30 px-2 text-xs text-muted transition-colors hover:border-gold hover:text-fg"
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* 2-Field Fraction Builder */}
            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2.5">
              <span className="text-[11px] font-medium text-muted">
                {pick(uiLang, 'Pecahan:', 'Fraction:')}
              </span>
              <input
                type="text"
                value={fracNum}
                onChange={(e) => setFracNum(e.target.value)}
                placeholder={pick(uiLang, 'Pembilang', 'Numerator')}
                className="input mono w-28 py-1 text-xs"
              />
              <span className="mono text-subtle">/</span>
              <input
                type="text"
                value={fracDen}
                onChange={(e) => setFracDen(e.target.value)}
                placeholder={pick(uiLang, 'Penyebut', 'Denominator')}
                className="input mono w-28 py-1 text-xs"
              />
              <button
                type="button"
                onClick={() => insertMathAtCursor(buildFractionSnippet(fracNum, fracDen), false)}
                className="btn-ghost py-1 text-[11px]"
              >
                {pick(uiLang, 'Sisipkan Pecahan', 'Insert Fraction')}
              </button>
              <button
                type="button"
                onClick={() => insertMathAtCursor('$$MR = MC$$', true)}
                className="btn-ghost py-1 text-[11px]"
              >
                {pick(uiLang, 'Blok Persamaan $$', 'Display Block $$')}
              </button>
            </div>

            {/* 8 One-Click OSN Formula Templates */}
            <div className="grid grid-cols-1 gap-1.5 border-t border-line pt-2.5 sm:grid-cols-2">
              {OSN_FORMULA_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => insertMathAtCursor(tpl.snippet, false)}
                  className="flex items-center justify-between gap-2 rounded-[2px] border border-line bg-canvas px-2.5 py-1.5 text-left transition-colors hover:border-gold"
                >
                  <span className="truncate font-medium text-fg">
                    {uiLang === 'id' ? tpl.labelId : tpl.labelEn}
                  </span>
                  <span className="mono shrink-0 text-[10px] text-gold">{tpl.preview}</span>
                </button>
              ))}
            </div>

            <p className="text-[11px] text-subtle">
              {pick(
                uiLang,
                'Teks biasa seperti P = 100 - 2Q atau Rp 50.000 bekerja langsung. Pengguna mahir tetap dapat menulis $LaTeX$.',
                'Plain text like P = 100 - 2Q or Rp 50,000 works directly. Power users can also type $inline$ or $$display$$ LaTeX.'
              )}
            </p>
          </div>
        </div>
      )}

      {/* 2. Visual Data Table Builder */}
      {drawer === 'table' && (
        <div className="space-y-3 rounded-[2px] border border-line-strong bg-panel p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
            <span className="eyebrow text-gold">
              {pick(uiLang, 'Pembuat Tabel Data', 'Visual Data Table Builder')}
            </span>
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-muted">
                <span>{pick(uiLang, 'Baris', 'Rows')}</span>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={tableRows}
                  onChange={(e) => resizeTableGrid(Number(e.target.value) || 2, tableCols)}
                  className="input mono w-14 py-0.5 text-center text-xs"
                />
              </label>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-muted">
                <span>{pick(uiLang, 'Kolom', 'Cols')}</span>
                <input
                  type="number"
                  min={2}
                  max={6}
                  value={tableCols}
                  onChange={(e) => resizeTableGrid(tableRows, Number(e.target.value) || 2)}
                  className="input mono w-14 py-0.5 text-center text-xs"
                />
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-fg">
                <input
                  type="checkbox"
                  checked={includeHeader}
                  onChange={(e) => setIncludeHeader(e.target.checked)}
                />
                <span>{pick(uiLang, 'Header', 'Header')}</span>
              </label>
              <button
                type="button"
                onClick={() => setDrawer('none')}
                className="text-muted hover:text-fg"
                aria-label="Close"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              {includeHeader && (
                <thead>
                  <tr>
                    {Array.from({ length: tableCols }, (_, ci) => (
                      <th key={ci} className="p-1">
                        <input
                          type="text"
                          value={headers[ci] ?? ''}
                          onChange={(e) =>
                            setHeaders((prev) =>
                              prev.map((h, i) => (i === ci ? e.target.value : h))
                            )
                          }
                          placeholder={`Header ${ci + 1}`}
                          className="input py-1 text-xs font-semibold"
                        />
                      </th>
                    ))}
                  </tr>
                </thead>
              )}
              <tbody>
                {Array.from({ length: tableRows }, (_, ri) => (
                  <tr key={ri}>
                    {Array.from({ length: tableCols }, (_, ci) => (
                      <td key={ci} className="p-1">
                        <input
                          type="text"
                          value={cells[ri]?.[ci] ?? ''}
                          onChange={(e) =>
                            setCells((prev) =>
                              prev.map((row, rIdx) =>
                                rIdx === ri
                                  ? row.map((val, cIdx) => (cIdx === ci ? e.target.value : val))
                                  : row
                              )
                            )
                          }
                          className="input mono py-1 text-xs"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDrawer('none')} className="btn-ghost py-1 text-xs">
              {pick(uiLang, 'Batal', 'Cancel')}
            </button>
            <button type="button" onClick={handleInsertTable} className="btn-gold py-1 text-xs">
              {pick(uiLang, 'Sisipkan Tabel', 'Insert Table')}
            </button>
          </div>
        </div>
      )}

      {/* 3. Visual 2x2 Game Theory Payoff Matrix Builder */}
      {drawer === 'payoff' && (
        <div className="space-y-3 rounded-[2px] border border-line-strong bg-panel p-3 text-xs">
          <div className="flex items-center justify-between border-b border-line pb-2">
            <span className="eyebrow text-gold">
              {pick(uiLang, 'Pembuat Matriks Payoff 2×2 (Teori Permainan)', '2×2 Game Theory Payoff Matrix Builder')}
            </span>
            <button
              type="button"
              onClick={() => setDrawer('none')}
              className="text-muted hover:text-fg"
              aria-label="Close"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div>
              <label className="label">{pick(uiLang, 'Judul Matriks (Opsional)', 'Matrix Title (Optional)')}</label>
              <input
                type="text"
                value={payoff.title ?? ''}
                onChange={(e) => setPayoff({ ...payoff, title: e.target.value })}
                placeholder={pick(uiLang, 'Dilema Tahanan', "Prisoner's Dilemma")}
                className="input py-1 text-xs"
              />
            </div>
            <div>
              <label className="label">{pick(uiLang, 'Pemain 1 (Baris)', 'Player 1 (Rows)')}</label>
              <input
                type="text"
                value={payoff.player1}
                onChange={(e) => setPayoff({ ...payoff, player1: e.target.value })}
                className="input py-1 text-xs"
              />
            </div>
            <div>
              <label className="label">{pick(uiLang, 'Pemain 2 (Kolom)', 'Player 2 (Columns)')}</label>
              <input
                type="text"
                value={payoff.player2}
                onChange={(e) => setPayoff({ ...payoff, player2: e.target.value })}
                className="input py-1 text-xs"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="p-1 text-left text-[10px] uppercase tracking-wider text-subtle">
                    {payoff.player1} \ {payoff.player2}
                  </th>
                  {[0, 1].map((colIdx) => (
                    <th key={colIdx} className="p-1">
                      <input
                        type="text"
                        value={payoff.p2Strategies[colIdx]}
                        onChange={(e) => {
                          const next: [string, string] = [...payoff.p2Strategies] as [string, string];
                          next[colIdx] = e.target.value;
                          setPayoff({ ...payoff, p2Strategies: next });
                        }}
                        placeholder={`P2 Strategy ${colIdx + 1}`}
                        className="input py-1 text-center text-xs font-medium"
                      />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[0, 1].map((rowIdx) => (
                  <tr key={rowIdx}>
                    <td className="p-1">
                      <input
                        type="text"
                        value={payoff.p1Strategies[rowIdx]}
                        onChange={(e) => {
                          const next: [string, string] = [...payoff.p1Strategies] as [string, string];
                          next[rowIdx] = e.target.value;
                          setPayoff({ ...payoff, p1Strategies: next });
                        }}
                        placeholder={`P1 Strategy ${rowIdx + 1}`}
                        className="input py-1 text-xs font-medium"
                      />
                    </td>
                    {[0, 1].map((colIdx) => {
                      const cell = payoff.cells[rowIdx][colIdx];
                      const updateCell = (field: 'p1' | 'p2', val: string) => {
                        const nextCells: PayoffMatrixData['cells'] = [
                          [{ ...payoff.cells[0][0] }, { ...payoff.cells[0][1] }],
                          [{ ...payoff.cells[1][0] }, { ...payoff.cells[1][1] }],
                        ];
                        nextCells[rowIdx][colIdx][field] = val;
                        setPayoff({ ...payoff, cells: nextCells });
                      };
                      return (
                        <td key={colIdx} className="p-1">
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={cell.p1}
                              onChange={(e) => updateCell('p1', e.target.value)}
                              aria-label="Player 1 payoff"
                              className="input mono py-1 text-center text-xs"
                            />
                            <span className="text-subtle">,</span>
                            <input
                              type="text"
                              value={cell.p2}
                              onChange={(e) => updateCell('p2', e.target.value)}
                              aria-label="Player 2 payoff"
                              className="input mono py-1 text-center text-xs text-gold"
                            />
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDrawer('none')} className="btn-ghost py-1 text-xs">
              {pick(uiLang, 'Batal', 'Cancel')}
            </button>
            <button type="button" onClick={handleInsertPayoff} className="btn-gold py-1 text-xs">
              {pick(uiLang, 'Sisipkan Matriks', 'Insert Payoff Matrix')}
            </button>
          </div>
        </div>
      )}

      {/* 4. Direct Image / Chart Upload to Supabase Storage `problem-media` */}
      {drawer === 'image' && (
        <div className="space-y-3 rounded-[2px] border border-line-strong bg-panel p-3 text-xs">
          <div className="flex items-center justify-between border-b border-line pb-2">
            <span className="eyebrow text-gold">
              {pick(uiLang, 'Unggah Grafik / Gambar Soal', 'Upload Chart or Figure')}
            </span>
            <button
              type="button"
              onClick={() => setDrawer('none')}
              className="text-muted hover:text-fg"
              aria-label="Close"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="label">{pick(uiLang, 'Keterangan Gambar (Opsional)', 'Figure Caption (Optional)')}</label>
              <input
                type="text"
                value={imageCaption}
                onChange={(e) => setImageCaption(e.target.value)}
                placeholder={pick(uiLang, 'Gambar 1. Kurva biaya jangka pendek', 'Figure 1. Short-run cost curves')}
                className="input py-1.5 text-xs"
              />
            </div>
            <div className="flex items-end">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleImageFileChange}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="btn-gold w-full py-1.5 text-xs"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                <span>
                  {uploading
                    ? pick(uiLang, 'Mengunggah…', 'Uploading…')
                    : pick(uiLang, 'Pilih Gambar', 'Choose Image')}
                </span>
              </button>
            </div>
          </div>

          {uploadErr && <p className="text-xs text-wa">{uploadErr}</p>}
          <p className="text-[11px] text-subtle">
            {pick(
              uiLang,
              'Mendukung PNG, JPG, WEBP, GIF hingga 5 MB. Tersimpan aman di bucket problem-media.',
              'Supports PNG, JPG, WEBP, GIF up to 5 MB. Hosted cleanly in Supabase problem-media storage.'
            )}
          </p>
        </div>
      )}
    </div>
  );
}
