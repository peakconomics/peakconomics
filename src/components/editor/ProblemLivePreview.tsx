'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { ChevronDown, ChevronRight, Lightbulb } from 'lucide-react';
import { domainLabel, pick, resolveLocalizedText } from '@/lib/i18n/dictionary';
import type { AnyDiagramConfig } from '@/lib/universal-graph';
import type { EssaySubQuestionKey, EssaySubQuestionPublic } from '@/lib/essay-types';
import {
  archiveFormatMicroLabel,
  getKompleks1234Options,
  getSebabAkibatOptions,
  type Kompleks1234Payload,
  type KompleksBsPayload,
  type SebabAkibatPayload,
} from '@/lib/osn-formats';
import type {
  AnswerKey,
  EconomicsDomain,
  ProblemSource,
  QuestionFormat,
  UiLanguage,
} from '@/lib/types';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { OsnStatementBlock } from '@/components/solver/OsnStatementBlock';

const InteractiveEconDiagram = dynamic(
  () => import('@/components/InteractiveEconDiagram').then((m) => m.InteractiveEconDiagram),
  {
    ssr: false,
    loading: () => (
      <div className="my-3 h-56 w-full rounded-[2px] border border-line bg-panel/40" />
    ),
  }
);

export interface ProblemLivePreviewProps {
  code: string;
  domain: EconomicsDomain;
  rating: number;
  sourceBadgeLabel?: string;
  problemSource?: ProblemSource;
  category: 'MCQ' | 'ESSAY';
  questionFormat: QuestionFormat;
  titleId: string;
  titleEn: string;
  bodyId: string;
  bodyEn: string;
  statementDiagram: AnyDiagramConfig | null;
  editorialDiagram: AnyDiagramConfig | null;
  editorialId: string;
  editorialEn: string;
  hintId?: string;
  hintEn?: string;
  answerKey: AnswerKey;
  sebabPayload?: SebabAkibatPayload;
  k1234Payload?: Kompleks1234Payload;
  kbsPayload?: KompleksBsPayload;
  essayParts?: EssaySubQuestionPublic[];
  essayPartKeys?: EssaySubQuestionKey[];
  previewLang: UiLanguage;
  onChangePreviewLang: (lang: UiLanguage) => void;
  showEditorial: boolean;
  onToggleEditorial: () => void;
  /** Optional split-pane controls: hide built-in header & toggle between 'preview' and 'editorial' tabs. */
  hideHeader?: boolean;
  activePaneTab?: 'preview' | 'editorial';
  uiLang: UiLanguage;
}

/**
 * Shared Live Preview pane for Problem Setter Studio (`PKC-` / `PKO-`) and
 * Contest Question Modal (`CNT-`). Renders MCQ subtypes, multi-part essays,
 * legacy single-part essays, rubric targets, diagrams, and editorial previews.
 */
export function ProblemLivePreview({
  code,
  domain,
  rating,
  sourceBadgeLabel,
  problemSource = 'community',
  category,
  questionFormat,
  titleId,
  titleEn,
  bodyId,
  bodyEn,
  statementDiagram,
  editorialDiagram,
  editorialId,
  editorialEn,
  hintId = '',
  hintEn = '',
  answerKey,
  sebabPayload,
  k1234Payload,
  kbsPayload,
  essayParts = [],
  essayPartKeys = [],
  previewLang,
  onChangePreviewLang,
  showEditorial,
  onToggleEditorial,
  hideHeader = false,
  activePaneTab,
  uiLang,
}: ProblemLivePreviewProps) {
  const title = resolveLocalizedText({ id: titleId, en: titleEn }, previewLang);
  const body = resolveLocalizedText({ id: bodyId, en: bodyEn }, previewLang);
  const editorial = resolveLocalizedText({ id: editorialId, en: editorialEn }, previewLang);
  const hint = resolveLocalizedText({ id: hintId, en: hintEn }, previewLang);

  const previewFormatPayload =
    category === 'MCQ' && questionFormat === 'sebab_akibat'
      ? sebabPayload
      : category === 'MCQ' && questionFormat === 'kompleks_1234'
        ? k1234Payload
        : category === 'MCQ' && questionFormat === 'kompleks_bs'
          ? kbsPayload
          : null;

  const formatMicro = archiveFormatMicroLabel(category, questionFormat);
  const mcqOptions =
    answerKey.format === 'MCQ'
      ? questionFormat === 'sebab_akibat'
        ? getSebabAkibatOptions()
        : questionFormat === 'kompleks_1234'
          ? getKompleks1234Options()
          : answerKey.options
      : [];

  const partLabelById = new Map<string, string>();
  for (const p of essayParts) {
    partLabelById.set(p.id, p.label);
  }
  const partKeyById = new Map<string, EssaySubQuestionKey>();
  for (const k of essayPartKeys) {
    partKeyById.set(k.part_id, k);
  }

  const tabbedMode = activePaneTab === 'preview' || activePaneTab === 'editorial';

  return (
    <div className="space-y-4">
      {/* Preview Top Bar (omitted when parent split pane renders a fixed header bar) */}
      {!hideHeader && (
        <div className="flex items-center justify-between gap-2 border-b border-line pb-2.5">
          <span className="eyebrow text-gold">
            {pick(uiLang, 'Pratinjau Tampilan Peserta', 'Live Student-View Preview')}
          </span>
          <div className="flex items-center gap-1 rounded-[2px] border border-line bg-canvas p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => onChangePreviewLang('id')}
              className={`px-2 py-0.5 font-semibold transition-colors ${
                previewLang === 'id' ? 'bg-panel-alt text-gold' : 'text-muted hover:text-fg'
              }`}
            >
              ID
            </button>
            <button
              type="button"
              onClick={() => onChangePreviewLang('en')}
              className={`px-2 py-0.5 font-semibold transition-colors ${
                previewLang === 'en' ? 'bg-panel-alt text-gold' : 'text-muted hover:text-fg'
              }`}
            >
              EN
            </button>
          </div>
        </div>
      )}

      {/* Editorial-only Tab View (when parent split pane activates EDITORIAL tab) */}
      {tabbedMode && activePaneTab === 'editorial' ? (
        <div className="space-y-4">
          {category === 'ESSAY' && essayParts.length > 0 && (
            <div className="space-y-2.5">
              <div className="eyebrow text-gold">
                {pick(previewLang, 'Poin Kunci Penilaian per Bagian', 'Per-Part Grading Key Points')}
              </div>
              {essayParts.map((part) => {
                const k = partKeyById.get(part.id);
                const kp = k
                  ? resolveLocalizedText({ id: k.key_points_id, en: k.key_points_en }, previewLang)
                  : '';
                return (
                  <div
                    key={part.id}
                    className="border-l-2 border-gold bg-canvas px-3 py-2.5 text-xs"
                  >
                    <div className="mono text-[10px] font-semibold uppercase tracking-wider text-gold">
                      {pick(previewLang, `Bagian ${part.label})`, `Part ${part.label})`)} · [{part.max_points}{' '}
                      {pick(previewLang, 'poin', 'pts')}]
                    </div>
                    {kp ? (
                      <MarkdownMath content={kp} className="mt-1 text-xs [&>p:last-child]:mb-0" />
                    ) : (
                      <p className="mt-1 italic text-subtle">
                        {pick(
                          previewLang,
                          'Poin kunci bagian ini belum diisi.',
                          'Key points for this part are empty.'
                        )}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="space-y-2">
            <div className="eyebrow">
              {pick(previewLang, 'Pembahasan Resmi', 'Official Editorial')}
            </div>
            {editorial ? (
              <MarkdownMath content={editorial} />
            ) : (
              <p className="text-xs italic text-subtle">
                {pick(previewLang, 'Pembahasan belum ditulis.', 'No editorial written yet.')}
              </p>
            )}
          </div>

          {editorialDiagram && <InteractiveEconDiagram config={editorialDiagram} />}
        </div>
      ) : (
      <>
      {/* Metadata Strip */}
      <div
        id="preview-anchor-context"
        className="mono flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] uppercase tracking-[0.12em] text-subtle scroll-mt-4"
      >
        <span className="text-gold">
          {sourceBadgeLabel ?? (problemSource === 'official' ? 'OFFICIAL' : 'COMMUNITY')}
        </span>
        <span>·</span>
        <span className="font-semibold text-fg">{code || 'PKC-000'}</span>
        <span>·</span>
        <span>{domainLabel(previewLang, domain)}</span>
        <span>·</span>
        <span className="tabular-nums text-fg">{rating}</span>
        {formatMicro && (
          <>
            <span>·</span>
            <span>{formatMicro}</span>
          </>
        )}
      </div>

      {/* Title */}
      <h3 className="font-serif text-xl font-medium leading-snug text-fg">
        {title || pick(previewLang, 'Judul soal belum diisi…', 'Untitled problem…')}
      </h3>

      {/* Statement / Case Shared Context */}
      {category === 'ESSAY' && essayParts.length > 0 && (
        <div className="mono text-[10px] font-semibold uppercase tracking-[0.12em] text-subtle">
          {pick(previewLang, 'Konteks Kasus / Informasi Bersama', 'Case / Shared Context')}
        </div>
      )}

      {body ? (
        <MarkdownMath content={body} />
      ) : questionFormat === 'sebab_akibat' &&
        sebabPayload &&
        (sebabPayload.statement.id.trim() ||
          sebabPayload.statement.en.trim() ||
          sebabPayload.reason.id.trim() ||
          sebabPayload.reason.en.trim()) ? null : (
        <p className="text-xs italic text-subtle">
          {category === 'ESSAY'
            ? pick(
                previewLang,
                'Konteks kasus akan tampil di sini…',
                'Case context will appear here…'
              )
            : pick(
                previewLang,
                'Pernyataan soal akan tampil di sini…',
                'Problem statement will appear here…'
              )}
        </p>
      )}

      {/* Statement Exam Figure */}
      {statementDiagram && <InteractiveEconDiagram config={statementDiagram} readOnly />}

      {/* MCQ Formats Preview */}
      {category === 'MCQ' && (
        <div className="space-y-3 border-t border-line pt-3">
          {previewFormatPayload && (
            <OsnStatementBlock
              problemFormat={category}
              questionFormat={questionFormat}
              formatPayload={previewFormatPayload}
              statementLang={previewLang}
            />
          )}

          {questionFormat === 'kompleks_bs' && kbsPayload ? (
            <div className="overflow-x-auto rounded-[2px] border border-line">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-line bg-panel-alt/50">
                    <th className="px-2.5 py-2 text-left text-[10px] uppercase tracking-wider text-subtle">
                      #
                    </th>
                    <th className="px-2.5 py-2 text-left text-[10px] uppercase tracking-wider text-subtle">
                      {pick(previewLang, 'Pernyataan', 'Statement')}
                    </th>
                    <th className="w-16 px-2 py-2 text-center text-[10px] uppercase tracking-wider text-subtle">
                      {pick(previewLang, 'B / S', 'T / F')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {kbsPayload.statements.map((st, idx) => (
                    <tr key={idx} className="border-b border-line/60 last:border-b-0">
                      <td className="mono px-2.5 py-2 text-subtle">{idx + 1}.</td>
                      <td className="px-2.5 py-2 text-fg">
                        <MarkdownMath
                          content={resolveLocalizedText(st, previewLang) || '—'}
                          className="text-xs [&>p]:mb-0"
                        />
                      </td>
                      <td className="mono px-2 py-2 text-center text-[11px] text-subtle">
                        {pick(previewLang, 'B | S', 'T | F')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="space-y-1.5">
              {mcqOptions.map((opt) => {
                const label = resolveLocalizedText(
                  { id: opt.labelId, en: opt.labelEn },
                  previewLang
                );
                return (
                  <div
                    key={opt.id}
                    className="flex items-start gap-2.5 rounded-[2px] border border-line bg-canvas px-3 py-2 text-xs text-fg"
                  >
                    <span className="mono mt-0.5 font-semibold text-gold">{opt.id}.</span>
                    <div className="min-w-0 flex-1">
                      <MarkdownMath content={label || '—'} className="text-xs [&>p]:mb-0" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ESSAY Formats Preview (Multi-Part vs Legacy Single-Part) */}
      {category === 'ESSAY' && (
        <div className="space-y-4 border-t border-line pt-3">
          {essayParts.length > 0 ? (
            <div className="space-y-3">
              {essayParts.map((part) => {
                const promptText = resolveLocalizedText(
                  { id: part.prompt_id, en: part.prompt_en },
                  previewLang
                );
                return (
                  <div
                    key={part.id}
                    id={`preview-anchor-part-${part.label}`}
                    className="scroll-mt-4 space-y-2 rounded-[2px] border border-line bg-canvas p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="mono text-xs font-semibold text-gold">{part.label})</span>
                      <span className="mono tabular-nums rounded-[2px] border border-line bg-panel px-1.5 py-0.5 text-[10px] text-muted">
                        [{part.max_points} {pick(previewLang, 'poin', 'pts')}]
                      </span>
                    </div>
                    {promptText ? (
                      <MarkdownMath content={promptText} className="text-xs [&>p:last-child]:mb-0" />
                    ) : (
                      <p className="text-xs italic text-subtle">
                        {pick(
                          previewLang,
                          `Pertanyaan bagian ${part.label}) belum diisi…`,
                          `Prompt for part ${part.label}) is empty…`
                        )}
                      </p>
                    )}
                    <div className="rounded-[2px] border border-dashed border-line-strong bg-panel/30 px-3 py-2.5 text-xs text-subtle">
                      {pick(
                        previewLang,
                        `Area jawaban peserta untuk bagian ${part.label})…`,
                        `Solver response area for part ${part.label})…`
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-[2px] border border-dashed border-line-strong bg-panel/30 px-3 py-4 text-xs text-subtle">
              {pick(
                previewLang,
                'Area jawaban esai peserta…',
                'Solver essay response area…'
              )}
            </div>
          )}

          {/* Scoring Rubric Table */}
          {answerKey.format === 'ESSAY' && answerKey.criteria.length > 0 && (
            <div id="preview-anchor-rubric" className="scroll-mt-4 space-y-2 border-t border-line pt-3">
              <div className="eyebrow">
                {pick(previewLang, 'Rubrik Penilaian', 'Scoring Rubric')}
              </div>
              <div className="overflow-x-auto rounded-[2px] border border-line">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-line bg-panel-alt/50 text-[10px] uppercase tracking-wider text-subtle">
                      <th className="px-2.5 py-1.5 text-left">
                        {pick(previewLang, 'Kriteria', 'Criterion')}
                      </th>
                      <th className="px-2.5 py-1.5 text-left">
                        {pick(previewLang, 'Target', 'Applies To')}
                      </th>
                      <th className="w-16 px-2.5 py-1.5 text-right">
                        {pick(previewLang, 'Bobot', 'Weight')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {answerKey.criteria.map((c) => {
                      const linkedId = c.partId ?? c.part_id ?? null;
                      const linkedLabel = linkedId ? partLabelById.get(linkedId) : null;
                      return (
                        <tr key={c.id} className="border-b border-line/60 last:border-b-0">
                          <td className="px-2.5 py-2">
                            <div className="font-medium text-fg">
                              {resolveLocalizedText({ id: c.titleId, en: c.titleEn }, previewLang) || '—'}
                            </div>
                            {(c.guidanceId || c.guidanceEn) && (
                              <div className="mt-0.5 text-[11px] text-subtle">
                                {resolveLocalizedText(
                                  { id: c.guidanceId, en: c.guidanceEn },
                                  previewLang
                                )}
                              </div>
                            )}
                          </td>
                          <td className="mono whitespace-nowrap px-2.5 py-2 text-[10px] text-muted">
                            {linkedLabel
                              ? pick(previewLang, `Bagian ${linkedLabel})`, `Part ${linkedLabel})`)
                              : pick(previewLang, 'Keseluruhan', 'Overall')}
                          </td>
                          <td className="mono tabular-nums whitespace-nowrap px-2.5 py-2 text-right font-semibold text-gold">
                            {c.maxPoints}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Optional Hint Preview */}
      {hint && (
        <div className="flex items-start gap-2 rounded-[2px] border border-line bg-panel/40 px-3 py-2 text-xs text-muted">
          <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold" strokeWidth={1.5} />
          <div className="min-w-0 flex-1">
            <span className="font-semibold text-fg">{pick(previewLang, 'Petunjuk: ', 'Hint: ')}</span>
            {hint}
          </div>
        </div>
      )}

      {/* Collapsible Editorial & Grading Key Points Preview (standalone mode only) */}
      {!tabbedMode && (
      <div className="border-t border-line pt-3">
        <button
          type="button"
          onClick={onToggleEditorial}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted transition-colors hover:text-fg"
        >
          {showEditorial ? (
            <ChevronDown className="h-3.5 w-3.5 text-gold" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-gold" />
          )}
          <span>
            {pick(uiLang, 'Pratinjau Pembahasan & Poin Kunci', 'Preview Editorial & Key Points')}
          </span>
        </button>

        {showEditorial && (
          <div className="mt-3 space-y-3 rounded-[2px] border border-line bg-canvas p-3">
            {category === 'ESSAY' && essayParts.length > 0 && (
              <div className="space-y-2">
                {essayParts.map((part) => {
                  const k = partKeyById.get(part.id);
                  const kp = k
                    ? resolveLocalizedText({ id: k.key_points_id, en: k.key_points_en }, previewLang)
                    : '';
                  if (!kp) return null;
                  return (
                    <div key={part.id} className="border-l-2 border-gold bg-panel/50 px-3 py-2 text-xs">
                      <div className="mono text-[10px] font-semibold uppercase tracking-wider text-gold">
                        {pick(previewLang, `Poin Kunci Bagian ${part.label})`, `Part ${part.label}) Key Points`)}
                      </div>
                      <MarkdownMath content={kp} className="mt-1 text-xs [&>p:last-child]:mb-0" />
                    </div>
                  );
                })}
              </div>
            )}

            {editorial ? (
              <MarkdownMath content={editorial} />
            ) : (
              <p className="text-xs italic text-subtle">
                {pick(previewLang, 'Pembahasan belum ditulis.', 'No editorial written yet.')}
              </p>
            )}

            {editorialDiagram && <InteractiveEconDiagram config={editorialDiagram} />}
          </div>
        )}
      </div>
      )}
      </>
      )}
    </div>
  );
}
