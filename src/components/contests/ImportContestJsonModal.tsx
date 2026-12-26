'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileJson,
  Trash2,
  Upload,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { invalidateCachePrefix } from '@/lib/client-cache';
import {
  ALLOWED_CONTEST_DOMAINS,
  ALLOWED_CONTEST_FORMATS,
  autoMapDomainsInJson,
  buildContestJsonTemplate,
  buildCopyAiPromptText,
  formatQuestionKeySummary,
  importFormatLabel,
  MAX_IMPORT_BYTES,
  preprocessContestJsonInput,
  repairLatexEscapes,
  validateContestImportBatch,
  type ExistingContestQuestionHint,
  type ValidatedImportRow,
} from '@/lib/contest-json-import';
import { pick, t } from '@/lib/i18n/dictionary';
import { resolveLocalizedTitle } from '@/lib/localize';
import { ESSAY_PART_LABELS } from '@/lib/essay-types';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import type { SavedContestQuestionSummary } from '@/components/contests/EmbeddedQuestionDrawer';

export interface ImportContestJsonModalProps {
  open: boolean;
  contestId: string | null;
  existingQuestions: ExistingContestQuestionHint[];
  onClose: () => void;
  onQuestionsAttached: (questions: SavedContestQuestionSummary[], batchIds: string[]) => void;
}

interface ServerImportErrorResponse {
  error?: string;
  message_en?: string;
  message_id?: string;
  items?: Array<{
    index: number;
    field: string;
    message_en: string;
    message_id: string;
  }>;
}

interface ServerImportSuccessResponse {
  insertedCount: number;
  contestId: string | null;
  batchIds: string[];
  questions: SavedContestQuestionSummary[];
}

function readBilingualPreview(
  pair: { id: string | null; en: string | null } | null | undefined,
  lang: 'id' | 'en'
): string {
  if (!pair) return '';
  return (lang === 'id' ? pair.id || pair.en : pair.en || pair.id) ?? '';
}

function RowMathPreview({
  row,
  uiLang,
}: {
  row: ValidatedImportRow;
  uiLang: 'id' | 'en';
}) {
  const q = row.normalized;

  return (
    <div className="space-y-4 bg-[var(--surface-recessed)]/70 px-4 py-4 text-xs">
      {/* Errors list (if invalid) */}
      {row.errors.length > 0 && (
        <div className="space-y-1 rounded-[2px] border border-[#C95B4C]/60 bg-[#C95B4C]/10 p-3 text-[#C95B4C]">
          <div className="mono text-[10px] font-semibold uppercase tracking-wider">
            {pick(uiLang, 'Kesalahan Validasi', 'Validation Errors')}
          </div>
          <ul className="list-disc space-y-0.5 pl-4">
            {row.errors.map((err, idx) => (
              <li key={`${err.field}-${idx}`}>
                <span className="mono font-semibold">{err.field}:</span>{' '}
                {uiLang === 'id' ? err.message_id : err.message_en}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Warnings list (if any) */}
      {row.warnings.length > 0 && (
        <div className="space-y-1 rounded-[2px] border border-gold/60 bg-gold/10 p-3 text-gold">
          <div className="mono text-[10px] font-semibold uppercase tracking-wider">
            {pick(uiLang, 'Peringatan Duplikat', 'Duplicate Warnings')}
          </div>
          <ul className="list-disc space-y-0.5 pl-4">
            {row.warnings.map((w, idx) => (
              <li key={`${w.code}-${idx}`}>{uiLang === 'id' ? w.message_id : w.message_en}</li>
            ))}
          </ul>
        </div>
      )}

      {!q ? (
        <p className="text-muted">
          {pick(
            uiLang,
            'Perbaiki kesalahan validasi di atas untuk melihat pratinjau rumus LaTeX lengkap.',
            'Fix the validation errors above to render the full LaTeX preview.'
          )}
        </p>
      ) : (
        <div className="space-y-3.5">
          {/* Bilingual Titles */}
          <div className="space-y-1 border-b border-line pb-2.5">
            {q.title.id && (
              <div className="font-serif text-base font-medium text-fg">
                <span className="mono mr-2 text-[10px] uppercase text-subtle">ID</span>
                {q.title.id}
              </div>
            )}
            {q.title.en && (
              <div className="font-serif text-base font-medium text-fg">
                <span className="mono mr-2 text-[10px] uppercase text-subtle">EN</span>
                {q.title.en}
              </div>
            )}
            {q.source && (
              <div className="text-[11px] italic text-subtle">
                {pick(uiLang, 'Sumber:', 'Source:')} {q.source}
              </div>
            )}
          </div>

          {/* Statement / Case Context / Premise + Reason */}
          {(q.format === 'multiple_choice' ||
            q.format === 'multi_statement' ||
            q.format === 'true_false') &&
            readBilingualPreview(q.statement, uiLang) && (
              <div>
                <div className="mono mb-1 text-[10px] font-semibold uppercase tracking-wider text-subtle">
                  {pick(uiLang, 'Pernyataan Soal', 'Problem Statement')}
                </div>
                <MarkdownMath
                  content={readBilingualPreview(q.statement, uiLang)}
                  className="problem-prose text-sm text-fg"
                />
              </div>
            )}

          {q.format === 'cause_effect' && (
            <div className="space-y-2.5">
              {readBilingualPreview(q.statement, uiLang) && (
                <MarkdownMath
                  content={readBilingualPreview(q.statement, uiLang)}
                  className="problem-prose text-sm text-fg"
                />
              )}
              <div className="rounded-[2px] border border-line bg-[var(--surface-card)] p-3">
                <div className="mono mb-1 text-[10px] font-semibold uppercase tracking-wider text-gold">
                  {pick(uiLang, 'Pernyataan (Premis)', 'Statement (Premise)')}
                </div>
                <MarkdownMath
                  content={readBilingualPreview(q.premise, uiLang)}
                  className="problem-prose text-sm text-fg"
                />
              </div>
              <div className="mono text-center text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">
                {pick(uiLang, 'SEBAB', 'BECAUSE')}
              </div>
              <div className="rounded-[2px] border border-line bg-[var(--surface-card)] p-3">
                <div className="mono mb-1 text-[10px] font-semibold uppercase tracking-wider text-gold">
                  {pick(uiLang, 'Alasan', 'Reason')}
                </div>
                <MarkdownMath
                  content={readBilingualPreview(q.reason, uiLang)}
                  className="problem-prose text-sm text-fg"
                />
              </div>
              <div className="mono text-xs text-ac">
                {pick(uiLang, 'Kunci Jawaban:', 'Answer Key:')} <strong>{q.correctKey}</strong>
              </div>
            </div>
          )}

          {q.format === 'multiple_choice' && q.options && (
            <div className="space-y-1.5">
              <div className="mono text-[10px] font-semibold uppercase tracking-wider text-subtle">
                {pick(uiLang, 'Pilihan Jawaban', 'Options')}
              </div>
              {q.options.map((opt) => {
                const isKey = opt.key === q.correctKey;
                const optText = (uiLang === 'id' ? opt.id || opt.en : opt.en || opt.id) ?? '';
                return (
                  <div
                    key={opt.key}
                    className={`flex items-start gap-2.5 rounded-[2px] border px-3 py-2 ${
                      isKey
                        ? 'border-ac/60 bg-ac/10'
                        : 'border-line bg-[var(--surface-card)]'
                    }`}
                  >
                    <span
                      className={`mono mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] border text-[11px] font-semibold ${
                        isKey ? 'border-ac bg-ac text-[#111410]' : 'border-line text-muted'
                      }`}
                    >
                      {opt.key}
                    </span>
                    <div className="min-w-0 flex-1">
                      <MarkdownMath content={optText} className="problem-prose text-sm [&>p:last-child]:mb-0" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {q.format === 'multi_statement' && q.statements && (
            <div className="space-y-2">
              <div className="rounded-[2px] border border-line bg-[var(--surface-card)] divide-y divide-line/70">
                {q.statements.map((st, idx) => (
                  <div key={idx} className="flex items-start gap-2.5 px-3 py-2">
                    <span className="mono mt-0.5 w-7 shrink-0 text-xs font-semibold text-gold">
                      ({idx + 1})
                    </span>
                    <div className="min-w-0 flex-1">
                      <MarkdownMath
                        content={readBilingualPreview(st, uiLang)}
                        className="problem-prose text-sm [&>p:last-child]:mb-0"
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div className="mono text-xs text-ac">
                {pick(uiLang, 'Kunci Jawaban (1-2-3-4):', 'Answer Key (1-2-3-4):')}{' '}
                <strong>{q.correctKey}</strong>
              </div>
            </div>
          )}

          {q.format === 'true_false' && q.rows && (
            <div className="rounded-[2px] border border-line bg-[var(--surface-card)] divide-y divide-line/70">
              {q.rows.map((r, idx) => (
                <div key={idx} className="flex items-start justify-between gap-3 px-3 py-2">
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <span className="mono mt-0.5 shrink-0 text-xs font-semibold text-subtle">
                      {idx + 1}.
                    </span>
                    <div className="min-w-0 flex-1">
                      <MarkdownMath
                        content={readBilingualPreview(r.statement, uiLang)}
                        className="problem-prose text-sm [&>p:last-child]:mb-0"
                      />
                    </div>
                  </div>
                  <span
                    className={`mono shrink-0 rounded-[2px] border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      r.isTrue
                        ? 'border-ac/50 bg-ac/10 text-ac'
                        : 'border-[#C95B4C]/50 bg-[#C95B4C]/10 text-[#C95B4C]'
                    }`}
                  >
                    {r.isTrue ? pick(uiLang, 'Benar', 'True') : pick(uiLang, 'Salah', 'False')}
                  </span>
                </div>
              ))}
            </div>
          )}

          {(q.format === 'case_analysis' || q.format === 'curves_calculations') && (
            <div className="space-y-3">
              <div>
                <div className="mono mb-1 text-[10px] font-semibold uppercase tracking-wider text-subtle">
                  {pick(uiLang, 'Konteks Kasus', 'Case Context')}
                </div>
                <MarkdownMath
                  content={readBilingualPreview(q.caseContext, uiLang)}
                  className="problem-prose text-sm text-fg"
                />
              </div>
              {q.parts && q.parts.length > 0 && (
                <div className="space-y-2">
                  <div className="mono text-[10px] font-semibold uppercase tracking-wider text-subtle">
                    {pick(uiLang, 'Sub-Soal Esai', 'Essay Sub-Questions')}
                  </div>
                  {q.parts.map((part, idx) => {
                    const label = ESSAY_PART_LABELS[idx] ?? String.fromCharCode(97 + idx);
                    const rubricText = readBilingualPreview(part.rubric, uiLang);
                    const refText = readBilingualPreview(part.referenceKey, uiLang);
                    return (
                      <div
                        key={idx}
                        className="space-y-2 rounded-[2px] border border-line bg-[var(--surface-card)] p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="mono font-semibold text-gold">({label})</span>
                          <span className="mono tabular-nums text-[11px] text-muted">
                            {part.maxPoints} pts
                          </span>
                        </div>
                        <MarkdownMath
                          content={readBilingualPreview(part.prompt, uiLang)}
                          className="problem-prose text-sm [&>p:last-child]:mb-0"
                        />
                        {rubricText && (
                          <div className="border-t border-line/60 pt-2 text-[11px] text-muted">
                            <span className="mono mr-1.5 font-semibold uppercase text-subtle">
                              {pick(uiLang, 'Rubrik:', 'Rubric:')}
                            </span>
                            <MarkdownMath content={rubricText} className="inline [&>p]:inline" />
                          </div>
                        )}
                        {refText && (
                          <div className="border-t border-line/60 pt-2 text-[11px] text-ac">
                            <span className="mono mr-1.5 font-semibold uppercase">
                              {pick(uiLang, 'Referensi:', 'Reference:')}
                            </span>
                            <MarkdownMath content={refText} className="inline [&>p]:inline" />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Optional Hint */}
          {readBilingualPreview(q.hint, uiLang) && (
            <div className="border-l-2 border-gold bg-gold/5 px-3 py-2 text-xs">
              <div className="mono mb-0.5 text-[10px] font-semibold uppercase text-gold">
                {pick(uiLang, 'Petunjuk', 'Hint')}
              </div>
              <MarkdownMath
                content={readBilingualPreview(q.hint, uiLang)}
                className="problem-prose text-xs [&>p:last-child]:mb-0"
              />
            </div>
          )}

          {/* Optional Editorial */}
          {readBilingualPreview(q.editorial, uiLang) && (
            <div className="border-t border-line pt-2.5">
              <div className="mono mb-1 text-[10px] font-semibold uppercase tracking-wider text-subtle">
                {pick(uiLang, 'Pembahasan', 'Editorial')}
              </div>
              <MarkdownMath
                content={readBilingualPreview(q.editorial, uiLang)}
                className="problem-prose text-sm text-fg/90"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ImportContestJsonModal({
  open,
  contestId,
  existingQuestions,
  onClose,
  onQuestionsAttached,
}: ImportContestJsonModalProps) {
  const { uiLang } = useAuth();
  const [mounted, setMounted] = useState(false);

  const [inputTab, setInputTab] = useState<'upload' | 'paste'>('upload');
  const [rawInput, setRawInput] = useState('');
  const [debouncedInput, setDebouncedInput] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const [autoGenerateCodes, setAutoGenerateCodes] = useState(true);
  const [overwriteCodes, setOverwriteCodes] = useState(false);
  const [importValidOnly, setImportValidOnly] = useState(false);
  const [expandedRows, setExpandedRows] = useState<Set<number>>(() => new Set());

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const submittingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Reset transient state each time modal opens fresh
  useEffect(() => {
    if (!open) return;
    setServerError(null);
    setFileError(null);
  }, [open]);

  // Escape closes modal strictly when not submitting
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submittingRef.current) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Debounce paste validation by 300ms
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedInput(rawInput);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [rawInput]);

  const applyImmediateInput = useCallback((nextText: string) => {
    setRawInput(nextText);
    setDebouncedInput(nextText);
    setServerError(null);
    setExpandedRows(new Set());
  }, []);

  const existingCodes = useMemo(
    () => existingQuestions.map((q) => q.code).filter(Boolean),
    [existingQuestions]
  );

  const preprocessed = useMemo(
    () => (debouncedInput.trim() ? preprocessContestJsonInput(debouncedInput) : null),
    [debouncedInput]
  );

  const validatedRows = useMemo(() => {
    if (!preprocessed || !preprocessed.ok) return [] as ValidatedImportRow[];
    return validateContestImportBatch(preprocessed.rawQuestions, {
      autoGenerateCodes,
      overwriteCodes,
      existingContestCodes: existingCodes,
      existingContestQuestions: existingQuestions,
    });
  }, [preprocessed, autoGenerateCodes, overwriteCodes, existingCodes, existingQuestions]);

  const { totalCount, validCount, invalidCount, warningCount, domainAliasCount } = useMemo(() => {
    let valid = 0;
    let invalid = 0;
    let warnings = 0;
    let domainAliases = 0;
    for (const r of validatedRows) {
      if (r.isValid) valid += 1;
      else invalid += 1;
      if (r.warnings.length > 0) warnings += r.warnings.length;
      if (r.errors.some((e) => e.code === 'domain_alias')) domainAliases += 1;
    }
    return {
      totalCount: validatedRows.length,
      validCount: valid,
      invalidCount: invalid,
      warningCount: warnings,
      domainAliasCount: domainAliases,
    };
  }, [validatedRows]);

  // Reset importValidOnly automatically when no invalid rows remain
  useEffect(() => {
    if (invalidCount === 0 && importValidOnly) {
      setImportValidOnly(false);
    }
  }, [invalidCount, importValidOnly]);

  const handleDownloadTemplate = () => {
    const templateObj = buildContestJsonTemplate(ALLOWED_CONTEST_DOMAINS, ALLOWED_CONTEST_FORMATS);
    const jsonText = JSON.stringify(templateObj, null, 2);
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'peakconomics_contest_template.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCopyPrompt = async () => {
    const promptText = buildCopyAiPromptText(ALLOWED_CONTEST_DOMAINS, ALLOWED_CONTEST_FORMATS);
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(promptText);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = promptText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        copied = true;
      } catch {
        // ignore clipboard denial
      }
    }
    if (copied) {
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2000);
    }
  };

  const processFile = (file: File | null | undefined) => {
    if (!file) return;
    setFileError(null);
    setServerError(null);

    const lowerName = file.name.toLowerCase();
    const isJsonType =
      lowerName.endsWith('.json') ||
      file.type === 'application/json' ||
      file.type === 'text/json';

    if (!isJsonType) {
      setFileError(t(uiLang, 'contest_import_file_invalid_type'));
      return;
    }
    if (file.size > MAX_IMPORT_BYTES) {
      setFileError(t(uiLang, 'contest_import_file_too_large'));
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      setUploadedFileName(`${file.name} (${(file.size / 1024).toFixed(1)} KB)`);
      applyImmediateInput(content);
    };
    reader.onerror = () => {
      setFileError(pick(uiLang, 'Gagal membaca file JSON.', 'Failed to read JSON file.'));
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleFixLatex = () => {
    const repaired = repairLatexEscapes(rawInput);
    applyImmediateInput(repaired);
  };

  const handleAutoMapDomains = () => {
    const { text, mappedCount } = autoMapDomainsInJson(rawInput);
    if (mappedCount > 0) {
      applyImmediateInput(text);
    }
  };

  const handleRemoveRow = (rowIndex: number) => {
    if (!preprocessed || !preprocessed.ok) return;
    try {
      const parsed = JSON.parse(preprocessed.cleanedText) as unknown;
      if (Array.isArray(parsed)) {
        const next = parsed.filter((_, i) => i !== rowIndex);
        applyImmediateInput(JSON.stringify(next, null, 2));
      } else if (
        parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { questions?: unknown }).questions)
      ) {
        const obj = parsed as { questions: unknown[] };
        const nextObj = {
          ...obj,
          questions: obj.questions.filter((_, i) => i !== rowIndex),
        };
        applyImmediateInput(JSON.stringify(nextObj, null, 2));
      }
    } catch {
      // ignore if text was mutated concurrently
    }
  };

  const toggleExpandRow = (rowIndex: number) => {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(rowIndex)) next.delete(rowIndex);
      else next.add(rowIndex);
      return next;
    });
  };

  const targetCount = importValidOnly ? validCount : totalCount;
  const canSubmit =
    !isSubmitting &&
    Boolean(preprocessed?.ok) &&
    targetCount > 0 &&
    (invalidCount === 0 || (importValidOnly && validCount > 0));

  const handleSubmitImport = async () => {
    if (!canSubmit || submittingRef.current || !preprocessed?.ok) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    setServerError(null);

    try {
      const res = await fetch('/api/contests/import-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawJson: preprocessed.cleanedText,
          contestId,
          autoGenerateCodes,
          overwriteCodes: autoGenerateCodes ? overwriteCodes : false,
          importValidOnly: invalidCount > 0 ? importValidOnly : false,
        }),
      });

      const json = (await res.json().catch(() => ({}))) as ServerImportSuccessResponse &
        ServerImportErrorResponse;

      if (!res.ok) {
        const primaryMsg =
          (uiLang === 'id' ? json.message_id : json.message_en) ||
          json.error ||
          pick(uiLang, 'Gagal mengimpor soal kontes.', 'Failed to import contest questions.');
        const firstDetail = json.items?.[0]
          ? ` (#${json.items[0].index + 1} ${json.items[0].field}: ${
              uiLang === 'id' ? json.items[0].message_id : json.items[0].message_en
            })`
          : '';
        setServerError(`${primaryMsg}${firstDetail}`);
        return;
      }

      invalidateCachePrefix('contests:');
      invalidateCachePrefix('problems:');

      const attached = Array.isArray(json.questions) ? json.questions : [];
      const batchIds = Array.isArray(json.batchIds) ? json.batchIds : attached.map((q) => q.id);

      // Clear local modal draft after successful import
      setRawInput('');
      setDebouncedInput('');
      setUploadedFileName(null);
      setExpandedRows(new Set());
      setImportValidOnly(false);

      onQuestionsAttached(attached, batchIds);
      onClose();
    } catch (err) {
      setServerError(
        err instanceof Error
          ? err.message
          : pick(uiLang, 'Kesalahan jaringan. Coba lagi.', 'Network error. Please try again.')
      );
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  if (!open || !mounted) return null;

  const modal = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submittingRef.current) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-contest-json-title"
        className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-sm border border-[var(--border-hairline)] bg-[var(--surface-card)] text-fg"
      >
        {/* Fixed Header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <FileJson className="h-4 w-4 shrink-0 text-gold" strokeWidth={1.6} />
            <h2
              id="import-contest-json-title"
              className="font-serif text-lg font-medium tracking-tight text-fg"
            >
              {t(uiLang, 'contest_import_title')}
            </h2>
            <span className="mono rounded-[2px] border border-gold/40 bg-gold/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-gold">
              {t(uiLang, 'contest_import_badge_cnt')}
            </span>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label={pick(uiLang, 'Tutup', 'Close')}
            className="inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-[2px] border border-[var(--border-hairline)] text-muted transition-colors hover:border-line-strong hover:text-fg disabled:opacity-40"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </header>

        {/* Scrollable Center Body */}
        <div className="peak-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
          {/* Template & AI Prompt Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)]/60 px-3.5 py-2.5">
            <p className="text-xs text-muted">
              {pick(
                uiLang,
                'Unduh templat contoh atau salin prompt AI untuk mengonversi soal PDF menjadi JSON khusus kontes.',
                'Download the example template or copy the AI prompt to convert PDF problems into contest-only JSON.'
              )}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="btn-ghost min-h-[36px] px-3 py-1.5 text-xs"
              >
                <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>{t(uiLang, 'contest_import_download_template')}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopyPrompt()}
                className="btn-ghost min-h-[36px] px-3 py-1.5 text-xs"
              >
                {copiedPrompt ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-ac" strokeWidth={1.75} />
                    <span className="text-ac">{t(uiLang, 'contest_import_copied')}</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>{t(uiLang, 'contest_import_copy_prompt')}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Input Tabs: Upload .json File | Paste JSON */}
          <div className="space-y-3">
            <div
              className="flex items-center gap-5 border-b border-[var(--border-hairline)]"
              role="tablist"
            >
              <button
                type="button"
                role="tab"
                aria-selected={inputTab === 'upload'}
                onClick={() => setInputTab('upload')}
                className={`border-b-2 pb-2 text-xs font-medium transition-colors ${
                  inputTab === 'upload'
                    ? 'border-gold text-fg'
                    : 'border-transparent text-muted hover:text-fg'
                }`}
              >
                {t(uiLang, 'contest_import_tab_upload')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inputTab === 'paste'}
                onClick={() => setInputTab('paste')}
                className={`border-b-2 pb-2 text-xs font-medium transition-colors ${
                  inputTab === 'paste'
                    ? 'border-gold text-fg'
                    : 'border-transparent text-muted hover:text-fg'
                }`}
              >
                {t(uiLang, 'contest_import_tab_paste')}
              </button>
            </div>

            {inputTab === 'upload' ? (
              <div className="space-y-2">
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    processFile(e.dataTransfer.files?.[0]);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[2px] border border-dashed px-4 py-6 text-center transition-colors ${
                    isDragging
                      ? 'border-gold bg-gold/10'
                      : 'border-line-strong bg-[var(--surface-recessed)]/40 hover:border-gold'
                  }`}
                >
                  <Upload className="h-5 w-5 text-gold" strokeWidth={1.5} />
                  <div className="text-xs font-medium text-fg">
                    {t(uiLang, 'contest_import_drop_prompt')}
                  </div>
                  <div className="text-[11px] text-subtle">
                    {t(uiLang, 'contest_import_drop_hint')}
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={(e) => {
                      processFile(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </div>

                {uploadedFileName && (
                  <div className="flex items-center justify-between gap-2 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)]/50 px-3 py-1.5 text-xs">
                    <span className="mono truncate text-fg">{uploadedFileName}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setUploadedFileName(null);
                        setFileError(null);
                        applyImmediateInput('');
                      }}
                      className="text-xs font-medium text-muted hover:text-[#C95B4C]"
                    >
                      {t(uiLang, 'contest_import_clear')}
                    </button>
                  </div>
                )}

                {fileError && (
                  <div
                    role="alert"
                    className="rounded-[2px] border border-[#C95B4C]/60 bg-[#C95B4C]/10 px-3 py-2 text-xs text-[#C95B4C]"
                  >
                    {fileError}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <textarea
                  value={rawInput}
                  onChange={(e) => {
                    setRawInput(e.target.value);
                    setServerError(null);
                  }}
                  rows={8}
                  spellCheck={false}
                  placeholder={t(uiLang, 'contest_import_paste_placeholder')}
                  className="input mono peak-scrollbar min-h-[160px] w-full resize-y text-xs leading-relaxed"
                />
                <div className="flex items-center justify-between gap-2 text-[11px] text-subtle">
                  <span className="mono tabular-nums">
                    {rawInput.length.toLocaleString()} {t(uiLang, 'contest_import_chars')}
                  </span>
                  {rawInput.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setUploadedFileName(null);
                        applyImmediateInput('');
                      }}
                      className="text-xs font-medium text-muted hover:text-[#C95B4C]"
                    >
                      {t(uiLang, 'contest_import_clear')}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Quiet notice when outer Markdown fences were stripped */}
            {preprocessed?.strippedFences && (
              <p className="text-[11px] text-muted">
                {t(uiLang, 'contest_import_fences_stripped')}
              </p>
            )}
          </div>

          {/* Actionable Repair / Error Banners */}
          {preprocessed && preprocessed.detectedLatexIssues > 0 && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-gold/60 bg-gold/10 px-3.5 py-2.5 text-xs"
            >
              <div className="min-w-0 flex-1 space-y-0.5 text-fg">
                <div className="flex items-center gap-1.5 font-semibold text-gold">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                  <span>
                    {uiLang === 'id'
                      ? `Terdeteksi ${preprocessed.detectedLatexIssues} backslash LaTeX tunggal yang belum di-escape.`
                      : `Detected ${preprocessed.detectedLatexIssues} unescaped LaTeX backslash(es).`}
                  </span>
                </div>
                {preprocessed.issueSamples.length > 0 && (
                  <div className="mono text-[11px] text-muted">
                    {pick(uiLang, 'Contoh:', 'Examples:')} {preprocessed.issueSamples.join(', ')}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={handleFixLatex}
                className="btn-gold min-h-[34px] shrink-0 px-3 py-1 text-xs"
              >
                <Wrench className="h-3.5 w-3.5" strokeWidth={1.6} />
                <span>{t(uiLang, 'contest_import_latex_fix_btn')}</span>
              </button>
            </div>
          )}

          {domainAliasCount > 0 && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-gold/60 bg-gold/10 px-3.5 py-2.5 text-xs"
            >
              <div className="flex items-center gap-1.5 font-medium text-fg">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-gold" strokeWidth={1.6} />
                <span>
                  {uiLang === 'id'
                    ? `${domainAliasCount} soal menggunakan sinonim domain yang dapat dipetakan otomatis ke domain resmi.`
                    : `${domainAliasCount} question(s) use domain synonyms that can be mapped automatically.`}
                </span>
              </div>
              <button
                type="button"
                onClick={handleAutoMapDomains}
                className="btn-gold min-h-[34px] shrink-0 px-3 py-1 text-xs"
              >
                {t(uiLang, 'contest_import_domain_map_btn')}
              </button>
            </div>
          )}

          {preprocessed?.syntaxError && (
            <div
              role="alert"
              className="space-y-1.5 rounded-[2px] border border-[#C95B4C]/60 bg-[#C95B4C]/10 px-3.5 py-2.5 text-xs text-[#C95B4C]"
            >
              <div className="font-semibold">
                {uiLang === 'id'
                  ? `Kesalahan Sintaks JSON — Baris ${preprocessed.syntaxError.line}, Kolom ${preprocessed.syntaxError.column}`
                  : `JSON Syntax Error — Line ${preprocessed.syntaxError.line}, Column ${preprocessed.syntaxError.column}`}
              </div>
              <p className="text-[11px] opacity-90">
                {uiLang === 'id'
                  ? preprocessed.syntaxError.message_id
                  : preprocessed.syntaxError.message_en}
              </p>
              {preprocessed.syntaxError.snippet && (
                <pre className="mono overflow-x-auto rounded-[2px] border border-[#C95B4C]/30 bg-canvas/70 px-2.5 py-1.5 text-[11px] text-fg">
                  {preprocessed.syntaxError.snippet}
                </pre>
              )}
            </div>
          )}

          {preprocessed?.rootError && preprocessed.rootError.code !== 'empty_input' && (
            <div
              role="alert"
              className="rounded-[2px] border border-[#C95B4C]/60 bg-[#C95B4C]/10 px-3.5 py-2.5 text-xs text-[#C95B4C]"
            >
              {uiLang === 'id'
                ? preprocessed.rootError.message_id
                : preprocessed.rootError.message_en}
            </div>
          )}

          {serverError && (
            <div
              role="alert"
              className="rounded-[2px] border border-[#C95B4C]/60 bg-[#C95B4C]/10 px-3.5 py-2.5 text-xs text-[#C95B4C]"
            >
              {serverError}
            </div>
          )}

          {/* Code Allocation Options Row */}
          <div className="flex flex-wrap items-start justify-between gap-3 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)]/40 px-3.5 py-2.5 text-xs">
            <label className="flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                checked={autoGenerateCodes}
                onChange={(e) => setAutoGenerateCodes(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                <span className="block font-medium text-fg">
                  {t(uiLang, 'contest_import_auto_code')}
                </span>
                <span className="text-[11px] text-subtle">
                  {t(uiLang, 'contest_import_auto_code_hint')}
                </span>
              </span>
            </label>

            {autoGenerateCodes && (
              <label className="flex cursor-pointer items-center gap-2 text-fg">
                <input
                  type="checkbox"
                  checked={overwriteCodes}
                  onChange={(e) => setOverwriteCodes(e.target.checked)}
                />
                <span>{t(uiLang, 'contest_import_overwrite_code')}</span>
              </label>
            )}
          </div>

          {/* Validation Summary Bar & Preview Table */}
          {totalCount > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="mono tabular-nums flex flex-wrap items-center gap-3">
                  <span className="text-fg">
                    {t(uiLang, 'contest_import_total')}: <strong>{totalCount}</strong>
                  </span>
                  <span className="text-ac">
                    {t(uiLang, 'contest_import_valid')}: <strong>{validCount}</strong>
                  </span>
                  <span className={invalidCount > 0 ? 'text-[#C95B4C]' : 'text-subtle'}>
                    {t(uiLang, 'contest_import_invalid')}: <strong>{invalidCount}</strong>
                  </span>
                  <span className={warningCount > 0 ? 'text-gold' : 'text-subtle'}>
                    {t(uiLang, 'contest_import_warnings')}: <strong>{warningCount}</strong>
                  </span>
                </div>
                <span className="text-[11px] text-subtle">
                  {t(uiLang, 'contest_import_preview_hint')}
                </span>
              </div>

              <div className="peak-scrollbar w-full overflow-x-auto rounded-[2px] border border-[var(--border-hairline)]">
                <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="mono border-b border-[var(--border-hairline)] bg-[var(--surface-recessed)]/70 text-[10px] uppercase tracking-wider text-subtle">
                      <th className="w-12 px-2.5 py-2">#</th>
                      <th className="px-2.5 py-2">{t(uiLang, 'contest_import_col_code_title')}</th>
                      <th className="px-2.5 py-2">{t(uiLang, 'col_domain')}</th>
                      <th className="px-2.5 py-2">{t(uiLang, 'contest_import_col_format')}</th>
                      <th className="w-16 px-2.5 py-2 text-right">{t(uiLang, 'contest_import_col_pts')}</th>
                      <th className="w-16 px-2.5 py-2 text-right">{t(uiLang, 'col_rating')}</th>
                      <th className="px-2.5 py-2">{t(uiLang, 'contest_import_col_key')}</th>
                      <th className="px-2.5 py-2">{t(uiLang, 'col_status')}</th>
                      <th className="w-12 px-2.5 py-2 text-right" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {validatedRows.map((row) => {
                      const isExpanded = expandedRows.has(row.index);
                      const q = row.normalized;
                      const rawTitleObj =
                        row.raw.title && typeof row.raw.title === 'object'
                          ? (row.raw.title as { id?: string | null; en?: string | null })
                          : null;
                      const displayCode = row.allocatedCode || 'CNT-????';
                      const resolvedTitle = resolveLocalizedTitle(
                        {
                          code: displayCode,
                          title_id: q ? q.title.id : rawTitleObj?.id ?? null,
                          title_en: q ? q.title.en : rawTitleObj?.en ?? null,
                        },
                        uiLang
                      );

                      return (
                        <React.Fragment key={row.index}>
                          <tr
                            onClick={() => toggleExpandRow(row.index)}
                            className={`cursor-pointer transition-colors hover:bg-[var(--surface-recessed)]/60 ${
                              !row.isValid ? 'bg-[#C95B4C]/[0.04]' : ''
                            }`}
                          >
                            <td className="mono tabular-nums whitespace-nowrap px-2.5 py-2.5 text-subtle">
                              <span className="inline-flex items-center gap-1">
                                {isExpanded ? (
                                  <ChevronDown className="h-3.5 w-3.5 text-gold" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5" />
                                )}
                                <span>{row.index + 1}</span>
                              </span>
                            </td>
                            <td className="max-w-[260px] px-2.5 py-2.5">
                              <div className="mono text-[11px] font-semibold text-gold">
                                {displayCode}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5">
                                <span className="truncate font-medium text-fg">
                                  {resolvedTitle.text}
                                </span>
                                <LangFallbackBadge
                                  isFallback={resolvedTitle.isFallback}
                                  sourceLang={resolvedTitle.sourceLang}
                                  uiLang={uiLang}
                                />
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-2.5 py-2.5 text-muted">
                              {q
                                ? q.domain
                                : typeof row.raw.domain === 'string' && row.raw.domain.trim()
                                  ? row.raw.domain
                                  : '—'}
                            </td>
                            <td className="whitespace-nowrap px-2.5 py-2.5 text-muted">
                              {q
                                ? importFormatLabel(q.format, uiLang)
                                : typeof row.raw.format === 'string' && row.raw.format.trim()
                                  ? row.raw.format
                                  : '—'}
                            </td>
                            <td className="mono tabular-nums whitespace-nowrap px-2.5 py-2.5 text-right text-fg">
                              {q ? q.contestPts : typeof row.raw.contestPts === 'number' ? row.raw.contestPts : '—'}
                            </td>
                            <td className="mono tabular-nums whitespace-nowrap px-2.5 py-2.5 text-right text-muted">
                              {q ? q.rating : typeof row.raw.rating === 'number' ? row.raw.rating : '—'}
                            </td>
                            <td className="mono whitespace-nowrap px-2.5 py-2.5 text-fg">
                              {q ? formatQuestionKeySummary(q, uiLang) : '—'}
                            </td>
                            <td className="px-2.5 py-2.5">
                              {!row.isValid ? (
                                <div className="space-y-0.5 text-[#C95B4C]">
                                  <span className="inline-flex items-center gap-1 font-medium">
                                    <XCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                                    <span>
                                      {row.errors.length}{' '}
                                      {pick(uiLang, 'kesalahan', row.errors.length === 1 ? 'error' : 'errors')}
                                    </span>
                                  </span>
                                  <div className="max-w-[200px] truncate text-[11px] opacity-90">
                                    {uiLang === 'id'
                                      ? row.errors[0].message_id
                                      : row.errors[0].message_en}
                                  </div>
                                </div>
                              ) : row.warnings.length > 0 ? (
                                <span
                                  className="inline-flex items-center gap-1 font-medium text-gold"
                                  title={row.warnings
                                    .map((w) => (uiLang === 'id' ? w.message_id : w.message_en))
                                    .join('\n')}
                                >
                                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                                  <span>
                                    {row.warnings[0].refLabel}
                                  </span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 font-medium text-ac">
                                  <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                                  <span>{t(uiLang, 'contest_import_valid')}</span>
                                </span>
                              )}
                            </td>
                            <td
                              className="px-2.5 py-2.5 text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => handleRemoveRow(row.index)}
                                aria-label={`${t(uiLang, 'contest_import_remove')} #${row.index + 1}`}
                                title={t(uiLang, 'contest_import_remove')}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-[2px] text-subtle transition-colors hover:text-[#C95B4C]"
                              >
                                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                              </button>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr>
                              <td colSpan={9} className="p-0">
                                <RowMathPreview row={row} uiLang={uiLang} />
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Fixed Footer */}
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] px-4 py-3 sm:px-5">
          <div>
            {invalidCount > 0 && validCount > 0 && (
              <label className="flex cursor-pointer items-center gap-2 text-xs text-fg">
                <input
                  type="checkbox"
                  checked={importValidOnly}
                  disabled={isSubmitting}
                  onChange={(e) => setImportValidOnly(e.target.checked)}
                />
                <span>
                  {t(uiLang, 'contest_import_valid_only')} ({validCount})
                </span>
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="btn-ghost min-h-[38px] px-3.5 py-1.5 text-xs"
            >
              {t(uiLang, 'cancel')}
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void handleSubmitImport()}
              className="btn-gold min-h-[38px] px-4 py-1.5 text-xs"
            >
              {isSubmitting
                ? t(uiLang, 'contest_import_submitting')
                : importValidOnly && invalidCount > 0
                  ? `${t(uiLang, 'contest_import_valid_only')} (${validCount})`
                  : `${t(uiLang, 'contest_import_submit_all')} (${targetCount})`}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}
