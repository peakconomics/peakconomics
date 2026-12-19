'use client';

import React, { useRef } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { pick } from '@/lib/i18n/dictionary';
import {
  createEssayPartId,
  MAX_ESSAY_PARTS,
  MIN_ESSAY_PARTS,
  relabelEssayParts,
  validateEssaySubQuestions,
  type EssaySubQuestionKey,
  type EssaySubQuestionPublic,
} from '@/lib/essay-types';
import type { UiLanguage } from '@/lib/types';
import { MathWarningBanner, QuickMathInsertButton } from './RichTextToolbar';

export interface EssaySubQuestionsEditorProps {
  parts: EssaySubQuestionPublic[];
  partKeys: EssaySubQuestionKey[];
  editLang: UiLanguage;
  uiLang: UiLanguage;
  onChange: (nextParts: EssaySubQuestionPublic[], nextKeys: EssaySubQuestionKey[]) => void;
  /** Called whenever a sub-question is deleted so rubric criteria referencing `partId` reset to `null`. */
  onDeletePartId?: (deletedPartId: string) => void;
}

function SubQuestionRow({
  part,
  partKey,
  index,
  total,
  editLang,
  uiLang,
  onUpdatePart,
  onUpdateKey,
  onMove,
  onDelete,
}: {
  part: EssaySubQuestionPublic;
  partKey: EssaySubQuestionKey;
  index: number;
  total: number;
  editLang: UiLanguage;
  uiLang: UiLanguage;
  onUpdatePart: (patch: Partial<EssaySubQuestionPublic>) => void;
  onUpdateKey: (patch: Partial<EssaySubQuestionKey>) => void;
  onMove: (dir: -1 | 1) => void;
  onDelete: () => void;
}) {
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const promptVal = editLang === 'id' ? part.prompt_id : part.prompt_en;
  const keyVal = editLang === 'id' ? partKey.key_points_id : partKey.key_points_en;

  return (
    <div className="space-y-3 rounded-[2px] border border-line bg-panel/40 p-3.5">
      {/* Row Header: Label badge + Points + Up/Down/Delete */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 pb-2.5">
        <div className="flex items-center gap-2.5">
          <span className="mono inline-flex h-7 min-w-[32px] items-center justify-center rounded-[2px] border border-gold/60 bg-gold/10 px-2 text-xs font-semibold text-gold">
            {part.label})
          </span>
          <label className="inline-flex items-center gap-1.5 text-xs text-muted">
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em]">
              {pick(uiLang, 'Poin', 'Points')}
            </span>
            <input
              type="number"
              min={1}
              max={100}
              value={part.max_points}
              onChange={(e) => {
                const n = Number(e.target.value);
                onUpdatePart({ max_points: Number.isFinite(n) ? Math.max(1, Math.min(100, Math.round(n))) : 1 });
              }}
              aria-label={pick(uiLang, `Poin bagian ${part.label}`, `Part ${part.label} points`)}
              className="input mono tabular-nums w-20 py-1 text-center text-xs"
            />
          </label>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={index === 0}
            onClick={() => onMove(-1)}
            aria-label={pick(uiLang, `Pindah bagian ${part.label} ke atas`, `Move part ${part.label} up`)}
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[2px] border border-line bg-canvas text-muted transition-colors hover:border-line-strong hover:text-fg disabled:opacity-35"
          >
            <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            disabled={index === total - 1}
            onClick={() => onMove(1)}
            aria-label={pick(uiLang, `Pindah bagian ${part.label} ke bawah`, `Move part ${part.label} down`)}
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[2px] border border-line bg-canvas text-muted transition-colors hover:border-line-strong hover:text-fg disabled:opacity-35"
          >
            <ArrowDown className="h-3.5 w-3.5" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            disabled={total <= MIN_ESSAY_PARTS}
            onClick={onDelete}
            aria-label={pick(uiLang, `Hapus bagian ${part.label}`, `Delete part ${part.label}`)}
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[2px] border border-line bg-canvas text-muted transition-colors hover:border-wa/60 hover:text-wa disabled:opacity-35"
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
          </button>
        </div>
      </div>

      {/* Sub-question prompt */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="label mb-0">
            {editLang === 'id'
              ? `Pertanyaan Bagian ${part.label}) (ID)`
              : `Prompt ${part.label}) (EN)`}
          </label>
          <QuickMathInsertButton
            value={promptVal}
            onChange={(nextVal) =>
              onUpdatePart(editLang === 'id' ? { prompt_id: nextVal } : { prompt_en: nextVal })
            }
            textareaRef={promptRef}
            uiLang={uiLang}
          />
        </div>
        <textarea
          ref={promptRef}
          rows={3}
          value={promptVal}
          onChange={(e) =>
            onUpdatePart(
              editLang === 'id'
                ? { prompt_id: e.target.value }
                : { prompt_en: e.target.value }
            )
          }
          placeholder={pick(
            editLang,
            `Tuliskan instruksi atau pertanyaan spesifik untuk bagian ${part.label})…`,
            `Write the specific question or instruction for part ${part.label})…`
          )}
          className="input peak-scrollbar text-base leading-relaxed md:text-sm"
        />
        <MathWarningBanner value={promptVal} uiLang={uiLang} />
      </div>

      {/* Per-part Private Grading Key Points (Optional) */}
      <div className="space-y-1 border-t border-line/60 pt-2.5">
        <label className="label mb-0">
          {pick(
            uiLang,
            `Poin Kunci Penilaian (Opsional) — Bagian ${part.label}) (${editLang.toUpperCase()})`,
            `Grading Key Points (Optional) — Part ${part.label}) (${editLang.toUpperCase()})`
          )}
        </label>
        <p className="text-[11px] text-subtle">
          {pick(
            uiLang,
            'Referensi privat yang digunakan penilai esai otomatis dan ditampilkan bersama pembahasan setelah pengiriman.',
            'Private reference used by the automated essay grader and revealed alongside the editorial after submission.'
          )}
        </p>
        <textarea
          rows={2}
          value={keyVal}
          onChange={(e) =>
            onUpdateKey(
              editLang === 'id'
                ? { key_points_id: e.target.value }
                : { key_points_en: e.target.value }
            )
          }
          placeholder={pick(
            editLang,
            'Contoh: Sebutkan efek substitusi vs efek pendapatan, hitung elastisitas = -1,5, jelaskan pergeseran kurva…',
            'e.g., State substitution vs. income effect, compute elasticity = -1.5, explain curve shift…'
          )}
          className="input peak-scrollbar text-base leading-relaxed md:text-xs"
        />
        <MathWarningBanner value={keyVal} uiLang={uiLang} />
      </div>
    </div>
  );
}

/**
 * Structured Multi-Part Essay Sub-Questions authoring widget (`a)` through `j)`).
 * Shared identically between Problem Setter Studio (`PKC-` / `PKO-`) and Contest Question Modal (`CNT-`).
 */
export function EssaySubQuestionsEditor({
  parts,
  partKeys,
  editLang,
  uiLang,
  onChange,
  onDeletePartId,
}: EssaySubQuestionsEditorProps) {
  const keyMap = new Map<string, EssaySubQuestionKey>();
  for (const k of partKeys) {
    keyMap.set(k.part_id, k);
  }

  const getKeyFor = (part: EssaySubQuestionPublic): EssaySubQuestionKey =>
    keyMap.get(part.id) ?? {
      part_id: part.id,
      label: part.label,
      key_points_id: '',
      key_points_en: '',
    };

  const syncKeysWithParts = (
    nextParts: EssaySubQuestionPublic[],
    overrideKey?: EssaySubQuestionKey
  ): EssaySubQuestionKey[] =>
    nextParts.map((p) => {
      if (overrideKey && overrideKey.part_id === p.id) {
        return { ...overrideKey, label: p.label };
      }
      const existing = keyMap.get(p.id);
      return existing
        ? { ...existing, label: p.label }
        : { part_id: p.id, label: p.label, key_points_id: '', key_points_en: '' };
    });

  const handleAdd = () => {
    if (parts.length >= MAX_ESSAY_PARTS) return;
    const sumSoFar = parts.reduce((acc, p) => acc + (Number(p.max_points) || 0), 0);
    const remaining = Math.max(5, Math.min(100, 100 - sumSoFar));
    const newId = createEssayPartId();
    const nextParts = relabelEssayParts([
      ...parts,
      {
        id: newId,
        label: 'a',
        prompt_id: '',
        prompt_en: '',
        max_points: sumSoFar >= 100 ? 10 : remaining,
      },
    ]);
    onChange(nextParts, syncKeysWithParts(nextParts));
  };

  const handleMove = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= parts.length) return;
    const copy = [...parts];
    const tmp = copy[index];
    copy[index] = copy[target];
    copy[target] = tmp;
    const relabeled = relabelEssayParts(copy);
    onChange(relabeled, syncKeysWithParts(relabeled));
  };

  const handleDelete = (partId: string) => {
    if (parts.length <= MIN_ESSAY_PARTS) return;
    const remaining = relabelEssayParts(parts.filter((p) => p.id !== partId));
    onChange(remaining, syncKeysWithParts(remaining));
    onDeletePartId?.(partId);
  };

  const validation = validateEssaySubQuestions(parts, editLang);

  return (
    <div className="space-y-3 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <label className="label mb-0">
            {pick(uiLang, 'Sub-Pertanyaan Esai', 'Essay Sub-Questions')}
          </label>
          <p className="mt-0.5 text-[11px] text-subtle">
            {pick(
              uiLang,
              'Tambahkan 1 hingga 10 bagian berurutan (a–j). Peserta menjawab setiap bagian di kotak terpisah.',
              'Add 1 to 10 sequential parts (a–j). Solvers respond to each part in a dedicated answer box.'
            )}
          </p>
        </div>
        <span
          className={`mono tabular-nums text-xs font-semibold ${
            validation.totalPoints === 100 ? 'text-ac' : 'text-wa'
          }`}
        >
          {pick(
            uiLang,
            `Total Sub-Pertanyaan: ${validation.totalPoints} / 100 poin`,
            `Sub-Questions Total: ${validation.totalPoints} / 100 pts`
          )}
        </span>
      </div>

      <div className="space-y-3">
        {parts.map((part, idx) => (
          <SubQuestionRow
            key={part.id}
            part={part}
            partKey={getKeyFor(part)}
            index={idx}
            total={parts.length}
            editLang={editLang}
            uiLang={uiLang}
            onUpdatePart={(patch) => {
              const nextParts = parts.map((p) => (p.id === part.id ? { ...p, ...patch } : p));
              onChange(nextParts, syncKeysWithParts(nextParts));
            }}
            onUpdateKey={(patch) => {
              const updatedKey = { ...getKeyFor(part), ...patch };
              onChange(parts, syncKeysWithParts(parts, updatedKey));
            }}
            onMove={(dir) => handleMove(idx, dir)}
            onDelete={() => handleDelete(part.id)}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <button
          type="button"
          disabled={parts.length >= MAX_ESSAY_PARTS}
          onClick={handleAdd}
          className="btn-ghost min-h-[40px] py-1.5 text-xs"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={1.6} />
          <span>{pick(uiLang, '+ Tambah Sub-Pertanyaan', '+ Add Sub-Question')}</span>
        </button>

        {validation.totalPoints !== 100 && (
          <span className="text-xs font-medium text-wa" role="alert">
            {pick(
              uiLang,
              'Total poin sub-pertanyaan harus tepat 100.',
              'Sub-question points must total exactly 100.'
            )}
          </span>
        )}
      </div>
    </div>
  );
}
