'use client';

import React, { useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { pick } from '@/lib/i18n/dictionary';
import {
  compressAndValidateImage,
  ImageUploadError,
  uploadProblemMedia,
} from '@/lib/image-upload';
import {
  buildFractionSnippet,
  buildMarkdownTable,
  buildPayoffMatrixBlock,
  OSN_FORMULA_TEMPLATES,
  type PayoffMatrixData,
  QUICK_MATH_SYMBOLS,
  QUICK_SUB_SUP,
} from '@/lib/markdown-builders';
import type { UiLanguage } from '@/lib/types';

export type RichTextDrawerKind = 'math' | 'table' | 'payoff' | 'image';

export interface RichTextDrawersProps {
  drawer: RichTextDrawerKind;
  uiLang: UiLanguage;
  supabase?: SupabaseClient | null;
  userId?: string | null;
  problemId?: string;
  onInsertAtCursor: (snippet: string, wrapBefore?: string, wrapAfter?: string) => void;
  onInsertMathAtCursor: (snippet: string, isDisplay?: boolean) => void;
  onMediaUploaded?: (storagePath: string) => void;
  onUploadSuccess?: (statusMessage: string) => void;
  onClose: () => void;
}

export function RichTextDrawers({
  drawer,
  uiLang,
  supabase,
  userId,
  problemId,
  onInsertAtCursor,
  onInsertMathAtCursor,
  onMediaUploaded,
  onUploadSuccess,
  onClose,
}: RichTextDrawersProps) {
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
    onInsertAtCursor(md);
    onClose();
  };

  const handleInsertPayoff = () => {
    onInsertAtCursor(buildPayoffMatrixBlock(payoff));
    onClose();
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadErr(null);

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
      const compressed = await compressAndValidateImage(file);
      const safeSub = (problemId || 'draft').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'draft';
      const uploaded = await uploadProblemMedia(supabase, compressed.blob, `${userId}/${safeSub}`);
      const caption = imageCaption.trim() || file.name.replace(/\.[^.]+$/, '');
      onInsertAtCursor(`\n![${caption}](${uploaded.publicUrl})\n`);
      onMediaUploaded?.(uploaded.storagePath);
      const kb = Math.max(1, Math.round(uploaded.sizeBytes / 1024));
      onUploadSuccess?.(
        pick(uiLang, `Terunggah (${kb} KB WebP)`, `Uploaded (${kb} KB WebP)`)
      );
      setImageCaption('');
      onClose();
    } catch (err) {
      if (err instanceof ImageUploadError) {
        setUploadErr(err.localized(uiLang));
      } else {
        setUploadErr(err instanceof Error ? err.message : 'Upload failed.');
      }
    } finally {
      setUploading(false);
    }
  };

  if (drawer === 'math') {
    return (
      <div className="space-y-3 rounded-[2px] border border-line-strong bg-panel p-3 text-xs">
        <div className="flex items-center justify-between border-b border-line pb-2">
          <span className="eyebrow text-gold">
            {pick(uiLang, 'Simbol Cepat & Template Rumus Ekonomi', 'Quick Symbols & Economics Formula Templates')}
          </span>
          <button
            type="button"
            onClick={onClose}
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
                onClick={() => onInsertMathAtCursor(sym, false)}
                className="mono inline-flex h-7 min-w-[28px] items-center justify-center rounded-[2px] border border-line bg-panel-alt/50 px-1.5 text-xs text-fg transition-colors hover:border-gold hover:text-gold"
              >
                {sym}
              </button>
            ))}
            {QUICK_SUB_SUP.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => onInsertMathAtCursor(item.snippet, false)}
                className="mono inline-flex h-7 items-center justify-center rounded-[2px] border border-line bg-panel-alt/30 px-2 text-xs text-muted transition-colors hover:border-gold hover:text-fg"
              >
                {item.label}
              </button>
            ))}
          </div>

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
              onClick={() => onInsertMathAtCursor(buildFractionSnippet(fracNum, fracDen), false)}
              className="btn-ghost py-1 text-[11px]"
            >
              {pick(uiLang, 'Sisipkan Pecahan', 'Insert Fraction')}
            </button>
            <button
              type="button"
              onClick={() => onInsertMathAtCursor('$$MR = MC$$', true)}
              className="btn-ghost py-1 text-[11px]"
            >
              {pick(uiLang, 'Blok Persamaan $$', 'Display Block $$')}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-1.5 border-t border-line pt-2.5 sm:grid-cols-2">
            {OSN_FORMULA_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => onInsertMathAtCursor(tpl.snippet, false)}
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
    );
  }

  if (drawer === 'table') {
    return (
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
              onClick={onClose}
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
          <button type="button" onClick={onClose} className="btn-ghost py-1 text-xs">
            {pick(uiLang, 'Batal', 'Cancel')}
          </button>
          <button type="button" onClick={handleInsertTable} className="btn-gold py-1 text-xs">
            {pick(uiLang, 'Sisipkan Tabel', 'Insert Table')}
          </button>
        </div>
      </div>
    );
  }

  if (drawer === 'payoff') {
    return (
      <div className="space-y-3 rounded-[2px] border border-line-strong bg-panel p-3 text-xs">
        <div className="flex items-center justify-between border-b border-line pb-2">
          <span className="eyebrow text-gold">
            {pick(uiLang, 'Pembuat Matriks Payoff 2×2 (Teori Permainan)', '2×2 Game Theory Payoff Matrix Builder')}
          </span>
          <button
            type="button"
            onClick={onClose}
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
          <button type="button" onClick={onClose} className="btn-ghost py-1 text-xs">
            {pick(uiLang, 'Batal', 'Cancel')}
          </button>
          <button type="button" onClick={handleInsertPayoff} className="btn-gold py-1 text-xs">
            {pick(uiLang, 'Sisipkan Matriks', 'Insert Payoff Matrix')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-[2px] border border-line-strong bg-panel p-3 text-xs">
      <div className="flex items-center justify-between border-b border-line pb-2">
        <span className="eyebrow text-gold">
          {pick(uiLang, 'Unggah Grafik / Gambar Soal', 'Upload Chart or Figure')}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="text-muted hover:text-fg"
          aria-label="Close"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label className="label">
            {pick(uiLang, 'Keterangan Gambar (Opsional)', 'Figure Caption (Optional)')}
          </label>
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
            accept="image/png,image/jpeg,image/webp"
            onChange={handleImageFileChange}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="btn-gold min-h-[38px] w-full py-1.5 text-xs"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            <span>
              {uploading
                ? pick(uiLang, 'Mengompresi & Mengunggah…', 'Compressing & Uploading…')
                : pick(uiLang, 'Pilih Gambar', 'Choose Image')}
            </span>
          </button>
        </div>
      </div>

      {uploadErr && <p className="text-xs text-wa">{uploadErr}</p>}
      <p className="text-[11px] text-subtle">
        {pick(
          uiLang,
          'PNG, JPG, atau WebP hingga 10 MB. Otomatis diubah ukuran (maks 1280 px) dan dikompresi ke WebP ≤ 300 KB di browser sebelum diunggah.',
          'PNG, JPG, or WebP up to 10 MB. Automatically resized (max 1280 px) and compressed to WebP ≤ 300 KB in your browser before upload.'
        )}
      </p>
    </div>
  );
}
