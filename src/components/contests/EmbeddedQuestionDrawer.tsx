'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  Lock,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  defaultKompleks1234Payload,
  defaultKompleksBsPayload,
  defaultSebabAkibatPayload,
  ESSAY_QUESTION_FORMATS,
  MAX_BS_STATEMENTS,
  MCQ_QUESTION_FORMATS,
  MIN_BS_STATEMENTS,
  normalizeQuestionFormat,
  parseKompleks1234Payload,
  parseKompleksBsPayload,
  parseSebabAkibatPayload,
  questionFormatLabel,
  resizeBsSequence,
  type Kompleks1234Payload,
  type KompleksBsPayload,
  type SebabAkibatPayload,
} from '@/lib/osn-formats';
import { defaultAnswerKey, derivePublicSpec, validateAnswerKey } from '@/lib/problemSpec';
import { parseEconDiagramConfig, type EconDiagramConfig } from '@/lib/econ-models';
import { domainLabel, pick } from '@/lib/i18n/dictionary';
import { fetchProblemEditorial, normalizeProblemRow, saveProblemEditorial } from '@/lib/problems-api';
import {
  addMcqOption,
  MAX_MCQ_OPTIONS,
  MIN_MCQ_OPTIONS,
  moveMcqOption,
  removeMcqOption,
} from '@/lib/setter-options';
import type {
  AnswerKey,
  EconomicsDomain,
  ProblemFormat,
  QuestionFormat,
  UiLanguage,
} from '@/lib/types';
import { EditorialSelect, type EditorialSelectOption } from '@/components/ui/EditorialSelect';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { VisualAuthoringToolbar } from '@/components/setter/VisualAuthoringToolbar';
import { DiagramConfigEditor } from '@/components/setter/DiagramConfigEditor';
import { OsnStatementBlock } from '@/components/solver/OsnStatementBlock';
import { InteractiveEconDiagram } from '@/components/InteractiveEconDiagram';

export interface SavedContestQuestionSummary {
  id: string;
  code: string;
  titleId: string;
  titleEn: string;
  format: ProblemFormat;
  questionFormat: QuestionFormat;
  rating: number;
  points: number;
  visibility: 'public' | 'contest_only';
}

interface EmbeddedQuestionDrawerProps {
  open: boolean;
  onClose: () => void;
  /** Optional contest ID when editing an already-created contest; null while drafting a new contest. */
  contestId?: string | null;
  /** Optional existing problem ID to edit inline; null/undefined creates a brand-new contest-only question. */
  editProblemId?: string | null;
  /** Suggested default points for this question slot. */
  defaultPoints?: number;
  onSaved: (summary: SavedContestQuestionSummary) => void;
}

const DOMAINS: EconomicsDomain[] = [
  'microeconomics',
  'macroeconomics',
  'accounting',
  'international',
  'financial_literacy',
  'mathematical_economics',
];

function generateContestQuestionCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `CNT-${num}`;
}

function questionFormatHint(qf: QuestionFormat, uiLang: UiLanguage): string {
  switch (qf) {
    case 'sebab_akibat':
      return pick(uiLang, 'Pernyataan SEBAB Alasan (A–E)', 'Statement BECAUSE Reason (A–E)');
    case 'kompleks_1234':
      return pick(uiLang, 'Kombinasi pernyataan (1)–(4)', 'Combinations of statements (1)–(4)');
    case 'kompleks_bs':
      return pick(uiLang, 'Tabel 3–5 pernyataan Benar/Salah', 'Table of 3–5 True/False rows');
    case 'derivation':
      return pick(uiLang, 'Penurunan matematis & kurva', 'Mathematical derivation & curves');
    case 'case_analysis':
      return pick(uiLang, 'Analisis kasus & kebijakan', 'Case & policy analysis');
    default:
      return pick(uiLang, 'Pilihan ganda klasik A–F', 'Classic multiple choice A–F');
  }
}

export function EmbeddedQuestionDrawer({
  open,
  onClose,
  contestId = null,
  editProblemId = null,
  defaultPoints = 100,
  onSaved,
}: EmbeddedQuestionDrawerProps) {
  const { supabase, user, uiLang } = useAuth();

  const [loadingExisting, setLoadingExisting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editLang, setEditLang] = useState<UiLanguage>(uiLang);
  const [showPreview, setShowPreview] = useState(true);

  const [code, setCode] = useState(generateContestQuestionCode);
  const [domain, setDomain] = useState<EconomicsDomain>('microeconomics');
  const [format, setFormat] = useState<'MCQ' | 'ESSAY'>('MCQ');
  const [questionFormat, setQuestionFormat] = useState<QuestionFormat>('standard');
  const [rating, setRating] = useState(1300);
  const [points, setPoints] = useState(defaultPoints);
  const [source, setSource] = useState('');

  const [titleId, setTitleId] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [bodyId, setBodyId] = useState('');
  const [bodyEn, setBodyEn] = useState('');
  const [editorialId, setEditorialId] = useState('');
  const [editorialEn, setEditorialEn] = useState('');

  const [sebabPayload, setSebabPayload] = useState<SebabAkibatPayload>(defaultSebabAkibatPayload);
  const [k1234Payload, setK1234Payload] = useState<Kompleks1234Payload>(defaultKompleks1234Payload);
  const [kbsPayload, setKbsPayload] = useState<KompleksBsPayload>(() => defaultKompleksBsPayload(4));

  const [answerKey, setAnswerKey] = useState<AnswerKey>(() => defaultAnswerKey('MCQ', 'standard'));
  const [statementDiagram, setStatementDiagram] = useState<EconDiagramConfig | null>(null);
  const [editorialDiagram, setEditorialDiagram] = useState<EconDiagramConfig | null>(null);

  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const editorialRef = useRef<HTMLTextAreaElement>(null);

  // Reset or load existing problem whenever drawer opens
  useEffect(() => {
    if (!open) return;
    setError(null);
    setEditLang(uiLang);

    if (!editProblemId || !supabase) {
      setCode(generateContestQuestionCode());
      setDomain('microeconomics');
      setFormat('MCQ');
      setQuestionFormat('standard');
      setRating(1300);
      setPoints(defaultPoints);
      setSource('');
      setTitleId('');
      setTitleEn('');
      setBodyId('');
      setBodyEn('');
      setEditorialId('');
      setEditorialEn('');
      setSebabPayload(defaultSebabAkibatPayload());
      setK1234Payload(defaultKompleks1234Payload());
      setKbsPayload(defaultKompleksBsPayload(4));
      setAnswerKey(defaultAnswerKey('MCQ', 'standard'));
      setStatementDiagram(null);
      setEditorialDiagram(null);
      setLoadingExisting(false);
      return;
    }

    let cancelled = false;
    setLoadingExisting(true);
    Promise.all([
      supabase.from('problems_public').select('*').eq('id', editProblemId).maybeSingle(),
      supabase.from('problem_keys').select('answer_key').eq('problem_id', editProblemId).maybeSingle(),
      fetchProblemEditorial(supabase, editProblemId),
    ])
      .then(([pRes, kRes, edRes]) => {
        if (cancelled) return;
        if (pRes.error || !pRes.data) {
          setError(pRes.error?.message ?? 'Question not found.');
          return;
        }
        const p = normalizeProblemRow(pRes.data);
        const effFormat: 'MCQ' | 'ESSAY' = p.format === 'ESSAY' ? 'ESSAY' : 'MCQ';
        const qf = normalizeQuestionFormat(p.question_format, effFormat);

        setCode(p.code);
        setDomain(p.domain);
        setFormat(effFormat);
        setQuestionFormat(qf);
        setRating(p.rating);
        setPoints(p.points || defaultPoints);
        setSource(p.source ?? '');
        setTitleId(p.statements.id?.title ?? '');
        setTitleEn(p.statements.en?.title ?? '');
        setBodyId(p.statements.id?.body ?? '');
        setBodyEn(p.statements.en?.body ?? '');
        setEditorialId(edRes.editorial_id ?? '');
        setEditorialEn(edRes.editorial_en ?? '');
        setStatementDiagram(parseEconDiagramConfig(p.statement_diagram_config));
        setEditorialDiagram(parseEconDiagramConfig(edRes.diagram_config));

        if (qf === 'sebab_akibat') setSebabPayload(parseSebabAkibatPayload(p.format_payload));
        if (qf === 'kompleks_1234') setK1234Payload(parseKompleks1234Payload(p.format_payload));
        if (qf === 'kompleks_bs') setKbsPayload(parseKompleksBsPayload(p.format_payload));

        const keyData = kRes.data?.answer_key as AnswerKey | undefined;
        setAnswerKey(keyData ?? defaultAnswerKey(effFormat, qf));
      })
      .finally(() => {
        if (!cancelled) setLoadingExisting(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, editProblemId, supabase, defaultPoints, uiLang]);

  // Escape closes drawer safely
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  const switchCategory = (nextCat: 'MCQ' | 'ESSAY') => {
    setFormat(nextCat);
    const nextQf: QuestionFormat = nextCat === 'ESSAY' ? 'case_analysis' : 'standard';
    setQuestionFormat(nextQf);
    setAnswerKey(defaultAnswerKey(nextCat, nextQf));
  };

  const switchSubsection = (nextQf: QuestionFormat) => {
    setQuestionFormat(nextQf);
    if (format === 'MCQ') {
      if (nextQf === 'kompleks_bs') {
        const len = kbsPayload.statements.length;
        const seq = resizeBsSequence(
          answerKey.format === 'MCQ' ? answerKey.bsSequence : undefined,
          len
        );
        setAnswerKey({
          format: 'MCQ',
          multiSelect: false,
          options: [],
          correctOptionIds: [seq],
          bsSequence: seq,
        });
      } else {
        setAnswerKey(defaultAnswerKey('MCQ', nextQf));
      }
    } else {
      setAnswerKey(defaultAnswerKey('ESSAY', nextQf));
    }
  };

  const activeFormatPayload =
    questionFormat === 'sebab_akibat'
      ? sebabPayload
      : questionFormat === 'kompleks_1234'
        ? k1234Payload
        : questionFormat === 'kompleks_bs'
          ? kbsPayload
          : null;

  const handleSave = async () => {
    if (!supabase || !user || saving) return;
    setError(null);

    const trimmedCode = code.trim().toUpperCase();
    if (!trimmedCode || trimmedCode.length < 3) {
      setError(pick(uiLang, 'Kode soal minimal 3 karakter.', 'Question code must be at least 3 characters.'));
      return;
    }
    if (!titleId.trim() && !titleEn.trim()) {
      setError(pick(uiLang, 'Judul soal wajib diisi (ID atau EN).', 'Question title is required (ID or EN).'));
      return;
    }

    const keyErrors = validateAnswerKey(answerKey, questionFormat);
    if (keyErrors.length > 0) {
      setError(keyErrors[0]);
      return;
    }

    if (questionFormat === 'sebab_akibat') {
      const hasStmt = Boolean(sebabPayload.statement.id.trim() || sebabPayload.statement.en.trim());
      const hasReason = Boolean(sebabPayload.reason.id.trim() || sebabPayload.reason.en.trim());
      if (!hasStmt || !hasReason) {
        setError(
          pick(
            uiLang,
            'Format Sebab-Akibat memerlukan Pernyataan dan Alasan.',
            'Cause-and-Effect format requires both Statement and Reason.'
          )
        );
        return;
      }
    }
    if (questionFormat === 'kompleks_1234') {
      if (k1234Payload.statements.some((s) => !(s.id.trim() || s.en.trim()))) {
        setError(pick(uiLang, 'Keempat pernyataan (1)–(4) wajib diisi.', 'All four statements (1)–(4) are required.'));
        return;
      }
    }
    if (questionFormat === 'kompleks_bs') {
      if (kbsPayload.statements.some((s) => !(s.id.trim() || s.en.trim()))) {
        setError(pick(uiLang, 'Setiap baris pernyataan Benar/Salah wajib diisi.', 'Every True/False statement row is required.'));
        return;
      }
    }

    setSaving(true);
    try {
      const publicSpec = derivePublicSpec(answerKey);
      const statementsPayload = {
        id: { title: titleId.trim() || titleEn.trim(), body: bodyId.trim() || bodyEn.trim() },
        en: { title: titleEn.trim() || titleId.trim(), body: bodyEn.trim() || bodyId.trim() },
      };

      const problemRow = {
        code: trimmedCode,
        author_id: user.id,
        domain,
        tags: [] as string[],
        format,
        question_format: questionFormat,
        format_payload: activeFormatPayload,
        osn_level: 'OSN-P',
        rating: Math.max(600, Math.min(2600, Math.round(rating || 1300))),
        points: Math.max(1, Math.round(points || 100)),
        suggested_minutes: 5,
        source: source.trim() || null,
        statements: statementsPayload,
        public_spec: publicSpec,
        statement_diagram_config: statementDiagram,
        status: 'published',
        problem_source: 'official',
        visibility: 'contest_only',
        contest_id: contestId || null,
      };

      let savedId = editProblemId ?? '';
      if (editProblemId) {
        const { error: updErr } = await supabase
          .from('problems')
          .update(problemRow)
          .eq('id', editProblemId);
        if (updErr) throw new Error(updErr.message);
      } else {
        let insRes = await supabase
          .from('problems')
          .insert(problemRow)
          .select('id')
          .single();

        // Fallback if migration 012 columns not yet applied
        if (insRes.error && /visibility|contest_id/i.test(insRes.error.message)) {
          const { visibility: _v, contest_id: _cid, ...legacyRow } = problemRow;
          insRes = await supabase.from('problems').insert(legacyRow).select('id').single();
        }
        if (insRes.error || !insRes.data) {
          throw new Error(insRes.error?.message || 'Failed to save question.');
        }
        savedId = insRes.data.id;
      }

      // Upsert secret answer key
      const { error: keyErr } = await supabase
        .from('problem_keys')
        .upsert({ problem_id: savedId, answer_key: answerKey }, { onConflict: 'problem_id' });
      if (keyErr) throw new Error(keyErr.message);

      // Persist editorial & editorial diagram strictly in problem_secrets
      await saveProblemEditorial(supabase, {
        problemId: savedId,
        editorialId: editorialId.trim(),
        editorialEn: editorialEn.trim(),
        diagramConfig: editorialDiagram,
        modelAnswerId: answerKey.format === 'ESSAY' ? answerKey.modelAnswerId : null,
        modelAnswerEn: answerKey.format === 'ESSAY' ? answerKey.modelAnswerEn : null,
      });

      onSaved({
        id: savedId,
        code: trimmedCode,
        titleId: statementsPayload.id.title,
        titleEn: statementsPayload.en.title,
        format,
        questionFormat,
        rating: problemRow.rating,
        points: problemRow.points,
        visibility: 'contest_only',
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save contest question.');
    } finally {
      setSaving(false);
    }
  };

  const domainOptions: EditorialSelectOption<EconomicsDomain>[] = DOMAINS.map((d) => ({
    value: d,
    label: domainLabel(uiLang, d),
  }));

  const currentSubsections = format === 'MCQ' ? MCQ_QUESTION_FORMATS : ESSAY_QUESTION_FORMATS;
  const activeTitle = editLang === 'id' ? titleId : titleEn;
  const activeBody = editLang === 'id' ? bodyId : bodyEn;
  const activeEditorial = editLang === 'id' ? editorialId : editorialEn;

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-end bg-black/65 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={pick(uiLang, 'Buat Soal Kontes', 'Author Contest Question')}
    >
      <div className="flex h-full w-full max-w-6xl flex-col border-l border-line bg-canvas shadow-2xl">
        {/* Top Utility Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-panel px-5 py-3">
          <div className="min-w-0">
            <div className="mono flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-gold">
              <Lock className="h-3 w-3" strokeWidth={1.75} />
              <span>
                {pick(
                  uiLang,
                  'SOAL KHUSUS KONTES · TERSEMBUNYI DARI ARSIP PUBLIK',
                  'CONTEST-ONLY QUESTION · HIDDEN FROM PUBLIC ARCHIVE'
                )}
              </span>
            </div>
            <h2 className="mt-0.5 font-serif text-lg font-medium text-fg">
              {editProblemId
                ? pick(uiLang, `Edit Soal ${code}`, `Edit Question ${code}`)
                : pick(uiLang, 'Buat Soal Baru untuk Kontes', 'Create New Contest Question')}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-[2px] border border-line bg-canvas text-xs">
              <button
                type="button"
                onClick={() => setEditLang('id')}
                className={`px-2.5 py-1 font-medium ${editLang === 'id' ? 'bg-panel-alt text-gold' : 'text-muted hover:text-fg'}`}
              >
                ID
              </button>
              <button
                type="button"
                onClick={() => setEditLang('en')}
                className={`border-l border-line px-2.5 py-1 font-medium ${editLang === 'en' ? 'bg-panel-alt text-gold' : 'text-muted hover:text-fg'}`}
              >
                EN
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowPreview((v) => !v)}
              className={`btn-ghost px-2.5 py-1.5 text-xs ${showPreview ? 'border-gold text-gold' : ''}`}
            >
              <Eye className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span className="hidden sm:inline">{pick(uiLang, 'Pratinjau', 'Preview')}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || loadingExisting}
              className="btn-gold px-3.5 py-1.5 text-xs"
            >
              <Save className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>
                {saving
                  ? pick(uiLang, 'Menyimpan…', 'Saving…')
                  : pick(uiLang, 'Simpan & Lampirkan', 'Save & Attach')}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              aria-label="Close drawer"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[2px] border border-line text-muted hover:border-line-strong hover:text-fg"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {error && (
            <div className="mb-4 border-l-2 border-wa bg-wa/10 px-3.5 py-2.5 text-xs text-wa">
              {error}
            </div>
          )}

          {loadingExisting ? (
            <div className="flex min-h-[260px] items-center justify-center text-xs text-muted">
              {pick(uiLang, 'Memuat data soal…', 'Loading question data…')}
            </div>
          ) : (
            <div className={`grid grid-cols-1 gap-6 ${showPreview ? 'lg:grid-cols-12' : ''}`}>
              {/* Left Editor Column */}
              <div className={`space-y-5 ${showPreview ? 'lg:col-span-7' : ''}`}>
                {/* Row 1: Code | Type | Points | Rating */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div>
                    <label className="label">{pick(uiLang, 'Kode', 'Code')}</label>
                    <input
                      type="text"
                      value={code}
                      onChange={(e) => setCode(e.target.value.toUpperCase())}
                      className="input mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="label">{pick(uiLang, 'Kategori', 'Type')}</label>
                    <div className="grid grid-cols-2 rounded-[2px] border border-line bg-panel p-0.5 text-xs">
                      {(['MCQ', 'ESSAY'] as const).map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => switchCategory(cat)}
                          className={`mono rounded-[1px] py-1.5 font-semibold transition-colors ${
                            format === cat ? 'bg-olive text-[#F0EDE4]' : 'text-muted hover:text-fg'
                          }`}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="label">{pick(uiLang, 'Poin Kontes', 'Contest Pts')}</label>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={points}
                      onChange={(e) => setPoints(Number(e.target.value) || 100)}
                      className="input mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="label">{pick(uiLang, 'Rating (600–2600)', 'Rating (600–2600)')}</label>
                    <input
                      type="number"
                      min={600}
                      max={2600}
                      step={50}
                      value={rating}
                      onChange={(e) => setRating(Number(e.target.value) || 1200)}
                      className="input mono text-xs"
                    />
                  </div>
                </div>

                {/* Row 2: Question Subsection Cards */}
                <div>
                  <label className="label">{pick(uiLang, 'Format Soal', 'Question Format')}</label>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {currentSubsections.map((qf) => (
                      <button
                        key={qf}
                        type="button"
                        onClick={() => switchSubsection(qf)}
                        className={`rounded-[2px] border p-2.5 text-left transition-colors ${
                          questionFormat === qf
                            ? 'border-gold bg-gold/10 text-fg'
                            : 'border-line bg-panel text-muted hover:border-line-strong hover:text-fg'
                        }`}
                      >
                        <div className="text-xs font-semibold">
                          {questionFormatLabel(qf, format, uiLang)}
                        </div>
                        <div className="mt-0.5 line-clamp-2 text-[10px] text-subtle">
                          {questionFormatHint(qf, uiLang)}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Row 3: Domain | Source */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="label">{pick(uiLang, 'Bidang', 'Domain')}</label>
                    <EditorialSelect value={domain} options={domainOptions} onChange={setDomain} />
                  </div>
                  <div>
                    <label className="label">{pick(uiLang, 'Sumber / Atribusi', 'Source / Attribution')}</label>
                    <input
                      type="text"
                      value={source}
                      onChange={(e) => setSource(e.target.value)}
                      placeholder={pick(uiLang, 'Original / Buku Teks / Kompetisi', 'Original / Textbook / Competition')}
                      className="input text-xs"
                    />
                  </div>
                </div>

                {/* Title & Statement */}
                <div className="space-y-3 border-t border-line pt-4">
                  <div>
                    <label className="label">
                      {pick(uiLang, `Judul Soal (${editLang.toUpperCase()})`, `Question Title (${editLang.toUpperCase()})`)}
                    </label>
                    <input
                      type="text"
                      value={activeTitle}
                      onChange={(e) =>
                        editLang === 'id' ? setTitleId(e.target.value) : setTitleEn(e.target.value)
                      }
                      placeholder={pick(uiLang, 'Contoh: Keseimbangan Pasar Oligopoli', 'e.g., Oligopoly Market Equilibrium')}
                      className="input text-sm"
                    />
                  </div>

                  <div>
                    <label className="label">
                      {pick(uiLang, `Narasi / Teks Soal (${editLang.toUpperCase()})`, `Statement Body (${editLang.toUpperCase()})`)}
                    </label>
                    <VisualAuthoringToolbar
                      value={activeBody}
                      onChange={(next) => (editLang === 'id' ? setBodyId(next) : setBodyEn(next))}
                      textareaRef={bodyRef}
                      uiLang={uiLang}
                      supabase={supabase}
                      userId={user?.id}
                    />
                    <textarea
                      ref={bodyRef}
                      rows={5}
                      value={activeBody}
                      onChange={(e) =>
                        editLang === 'id' ? setBodyId(e.target.value) : setBodyEn(e.target.value)
                      }
                      placeholder={pick(
                        uiLang,
                        'Tulis narasi soal, data angka, atau persamaan matematika ($P = 100 - 2Q$)…',
                        'Write the problem scenario, data, or equations ($P = 100 - 2Q$)…'
                      )}
                      className="input mt-1.5 text-sm"
                    />
                  </div>

                  <DiagramConfigEditor
                    value={statementDiagram}
                    onChange={setStatementDiagram}
                    editLang={editLang}
                    uiLang={uiLang}
                    toggleLabel={pick(
                      uiLang,
                      'Lampirkan diagram ekonomi pada soal',
                      'Attach interactive economics diagram to statement'
                    )}
                  />
                </div>

                {/* Subsection-Specific Payload Builders */}
                {questionFormat === 'sebab_akibat' && (
                  <div className="space-y-3 rounded-[2px] border border-line bg-panel/40 p-4">
                    <div>
                      <label className="label">
                        {pick(uiLang, `Pernyataan (${editLang.toUpperCase()})`, `Statement (${editLang.toUpperCase()})`)}
                      </label>
                      <textarea
                        rows={2}
                        value={sebabPayload.statement[editLang]}
                        onChange={(e) =>
                          setSebabPayload((prev) => ({
                            ...prev,
                            statement: { ...prev.statement, [editLang]: e.target.value },
                          }))
                        }
                        className="input text-sm"
                      />
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="h-[1px] flex-1 bg-line" />
                      <span className="mono text-[10px] font-semibold uppercase tracking-[0.2em] text-gold">
                        {editLang === 'id' ? 'SEBAB' : 'BECAUSE'}
                      </span>
                      <div className="h-[1px] flex-1 bg-line" />
                    </div>
                    <div>
                      <label className="label">
                        {pick(uiLang, `Alasan (${editLang.toUpperCase()})`, `Reason (${editLang.toUpperCase()})`)}
                      </label>
                      <textarea
                        rows={2}
                        value={sebabPayload.reason[editLang]}
                        onChange={(e) =>
                          setSebabPayload((prev) => ({
                            ...prev,
                            reason: { ...prev.reason, [editLang]: e.target.value },
                          }))
                        }
                        className="input text-sm"
                      />
                    </div>
                  </div>
                )}

                {questionFormat === 'kompleks_1234' && (
                  <div className="space-y-2.5 rounded-[2px] border border-line bg-panel/40 p-4">
                    <label className="label">
                      {pick(uiLang, `Pernyataan (1)–(4) (${editLang.toUpperCase()})`, `Statements (1)–(4) (${editLang.toUpperCase()})`)}
                    </label>
                    {k1234Payload.statements.map((st, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <span className="mono w-6 text-xs font-semibold text-gold">({idx + 1})</span>
                        <input
                          type="text"
                          value={st[editLang]}
                          onChange={(e) =>
                            setK1234Payload((prev) => {
                              const next = [...prev.statements] as Kompleks1234Payload['statements'];
                              next[idx] = { ...next[idx], [editLang]: e.target.value };
                              return { statements: next };
                            })
                          }
                          className="input text-sm"
                        />
                      </div>
                    ))}
                  </div>
                )}

                {questionFormat === 'kompleks_bs' && answerKey.format === 'MCQ' && (
                  <div className="space-y-3 rounded-[2px] border border-line bg-panel/40 p-4">
                    <div className="flex items-center justify-between">
                      <label className="label mb-0">
                        {pick(uiLang, 'Tabel Pernyataan Benar / Salah', 'True / False Statement Table')}
                      </label>
                      <button
                        type="button"
                        disabled={kbsPayload.statements.length >= MAX_BS_STATEMENTS}
                        onClick={() => {
                          const nextLen = kbsPayload.statements.length + 1;
                          setKbsPayload((prev) => ({
                            statements: [...prev.statements, { id: '', en: '' }],
                          }));
                          const nextSeq = resizeBsSequence(answerKey.bsSequence, nextLen);
                          setAnswerKey({
                            ...answerKey,
                            bsSequence: nextSeq,
                            correctOptionIds: [nextSeq],
                          });
                        }}
                        className="btn-ghost px-2 py-1 text-[11px]"
                      >
                        <Plus className="h-3 w-3" /> {pick(uiLang, 'Tambah Baris', 'Add Row')}
                      </button>
                    </div>

                    {kbsPayload.statements.map((st, idx) => {
                      const seq = resizeBsSequence(answerKey.bsSequence, kbsPayload.statements.length);
                      const isTrue = seq[idx] === 'T';
                      return (
                        <div key={idx} className="flex items-center gap-2">
                          <span className="mono w-5 text-xs text-subtle">{idx + 1}.</span>
                          <input
                            type="text"
                            value={st[editLang]}
                            onChange={(e) =>
                              setKbsPayload((prev) => ({
                                statements: prev.statements.map((row, rIdx) =>
                                  rIdx === idx ? { ...row, [editLang]: e.target.value } : row
                                ),
                              }))
                            }
                            placeholder={pick(uiLang, 'Tulis pernyataan…', 'Enter statement…')}
                            className="input flex-1 text-xs"
                          />
                          <div className="inline-flex rounded-[2px] border border-line text-[11px]">
                            <button
                              type="button"
                              onClick={() => {
                                const chars = seq.split('');
                                chars[idx] = 'T';
                                const nextSeq = chars.join('');
                                setAnswerKey({ ...answerKey, bsSequence: nextSeq, correctOptionIds: [nextSeq] });
                              }}
                              className={`px-2 py-1 font-medium ${isTrue ? 'bg-ac text-[#111410]' : 'text-muted'}`}
                            >
                              {pick(uiLang, 'Benar', 'True')}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const chars = seq.split('');
                                chars[idx] = 'F';
                                const nextSeq = chars.join('');
                                setAnswerKey({ ...answerKey, bsSequence: nextSeq, correctOptionIds: [nextSeq] });
                              }}
                              className={`border-l border-line px-2 py-1 font-medium ${!isTrue ? 'bg-wa text-[#F0EDE4]' : 'text-muted'}`}
                            >
                              {pick(uiLang, 'Salah', 'False')}
                            </button>
                          </div>
                          {kbsPayload.statements.length > MIN_BS_STATEMENTS && (
                            <button
                              type="button"
                              onClick={() => {
                                const nextRows = kbsPayload.statements.filter((_, rIdx) => rIdx !== idx);
                                const nextSeq = seq
                                  .split('')
                                  .filter((_, rIdx) => rIdx !== idx)
                                  .join('');
                                setKbsPayload({ statements: nextRows });
                                setAnswerKey({ ...answerKey, bsSequence: nextSeq, correctOptionIds: [nextSeq] });
                              }}
                              className="p-1 text-subtle hover:text-wa"
                              aria-label="Remove row"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Answer Key Editor for MCQ (standard / sebab_akibat / kompleks_1234) */}
                {answerKey.format === 'MCQ' && questionFormat !== 'kompleks_bs' && (
                  <div className="space-y-3 border-t border-line pt-4">
                    <div className="flex items-center justify-between gap-2">
                      <label className="label mb-0">
                        {pick(uiLang, 'Opsi & Kunci Jawaban', 'Answer Options & Key')}
                      </label>
                      {questionFormat === 'standard' && (
                        <button
                          type="button"
                          disabled={answerKey.options.length >= MAX_MCQ_OPTIONS}
                          onClick={() => setAnswerKey(addMcqOption(answerKey))}
                          className="btn-ghost px-2 py-1 text-[11px]"
                        >
                          <Plus className="h-3 w-3" /> {pick(uiLang, 'Tambah Opsi', 'Add Option')}
                        </button>
                      )}
                    </div>

                    <div className="space-y-2">
                      {answerKey.options.map((opt, idx) => {
                        const isCorrect = answerKey.correctOptionIds.includes(opt.id);
                        const lockedStandard = questionFormat === 'sebab_akibat' || questionFormat === 'kompleks_1234';
                        return (
                          <div
                            key={opt.id}
                            className={`flex items-center gap-2 rounded-[2px] border p-2 ${
                              isCorrect ? 'border-ac bg-ac/10' : 'border-line bg-panel/40'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setAnswerKey({
                                  ...answerKey,
                                  correctOptionIds: [opt.id],
                                })
                              }
                              title={pick(uiLang, 'Tandai sebagai kunci benar', 'Mark as correct answer')}
                              className={`mono h-6 w-6 shrink-0 rounded-[2px] border text-xs font-semibold ${
                                isCorrect
                                  ? 'border-ac bg-ac text-[#111410]'
                                  : 'border-line-strong text-muted hover:border-ac hover:text-ac'
                              }`}
                            >
                              {opt.id}
                            </button>
                            <input
                              type="text"
                              readOnly={lockedStandard}
                              value={editLang === 'id' ? opt.labelId : opt.labelEn}
                              onChange={(e) => {
                                const val = e.target.value;
                                setAnswerKey({
                                  ...answerKey,
                                  options: answerKey.options.map((o) =>
                                    o.id === opt.id
                                      ? { ...o, [editLang === 'id' ? 'labelId' : 'labelEn']: val }
                                      : o
                                  ),
                                });
                              }}
                              placeholder={pick(uiLang, `Teks opsi ${opt.id}…`, `Option ${opt.id} text…`)}
                              className={`input flex-1 text-xs ${lockedStandard ? 'opacity-80' : ''}`}
                            />
                            {!lockedStandard && (
                              <div className="flex items-center gap-0.5">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => setAnswerKey(moveMcqOption(answerKey, idx, 'up'))}
                                  className="p-1 text-subtle hover:text-fg disabled:opacity-30"
                                  aria-label="Move up"
                                >
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === answerKey.options.length - 1}
                                  onClick={() => setAnswerKey(moveMcqOption(answerKey, idx, 'down'))}
                                  className="p-1 text-subtle hover:text-fg disabled:opacity-30"
                                  aria-label="Move down"
                                >
                                  <ArrowDown className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={answerKey.options.length <= MIN_MCQ_OPTIONS}
                                  onClick={() => setAnswerKey(removeMcqOption(answerKey, idx).key)}
                                  className="p-1 text-subtle hover:text-wa disabled:opacity-30"
                                  aria-label="Remove option"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Essay Rubric Criteria */}
                {answerKey.format === 'ESSAY' && (
                  <div className="space-y-3 border-t border-line pt-4">
                    <label className="label">{pick(uiLang, 'Rubrik Penilaian Esai', 'Essay Grading Rubric')}</label>
                    <div className="space-y-2">
                      {answerKey.criteria.map((c, idx) => (
                        <div key={c.id} className="grid grid-cols-12 gap-2 rounded-[2px] border border-line bg-panel/40 p-2.5">
                          <input
                            type="text"
                            value={editLang === 'id' ? c.titleId : c.titleEn}
                            onChange={(e) => {
                              const val = e.target.value;
                              setAnswerKey({
                                ...answerKey,
                                criteria: answerKey.criteria.map((row, rIdx) =>
                                  rIdx === idx
                                    ? { ...row, [editLang === 'id' ? 'titleId' : 'titleEn']: val }
                                    : row
                                ),
                              });
                            }}
                            className="input col-span-9 text-xs"
                          />
                          <input
                            type="number"
                            min={1}
                            value={c.maxPoints}
                            onChange={(e) => {
                              const pts = Math.max(1, Number(e.target.value) || 10);
                              setAnswerKey({
                                ...answerKey,
                                criteria: answerKey.criteria.map((row, rIdx) =>
                                  rIdx === idx ? { ...row, maxPoints: pts } : row
                                ),
                              });
                            }}
                            className="input mono col-span-3 text-xs"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Editorial (Locked Post-Contest) */}
                <div className="space-y-3 border-t border-line pt-4">
                  <label className="label">
                    {pick(uiLang, `Pembahasan Resmi (${editLang.toUpperCase()})`, `Official Editorial (${editLang.toUpperCase()})`)}
                  </label>
                  <VisualAuthoringToolbar
                    value={activeEditorial}
                    onChange={(next) =>
                      editLang === 'id' ? setEditorialId(next) : setEditorialEn(next)
                    }
                    textareaRef={editorialRef}
                    uiLang={uiLang}
                    supabase={supabase}
                    userId={user?.id}
                  />
                  <textarea
                    ref={editorialRef}
                    rows={4}
                    value={activeEditorial}
                    onChange={(e) =>
                      editLang === 'id' ? setEditorialId(e.target.value) : setEditorialEn(e.target.value)
                    }
                    placeholder={pick(
                      uiLang,
                      'Penjelasan solusi (terkunci selama kontes berlangsung)…',
                      'Solution walkthrough (locked while contest is live)…'
                    )}
                    className="input text-sm"
                  />
                  <DiagramConfigEditor
                    value={editorialDiagram}
                    onChange={setEditorialDiagram}
                    editLang={editLang}
                    uiLang={uiLang}
                    toggleLabel={pick(
                      uiLang,
                      'Lampirkan diagram pada pembahasan',
                      'Attach interactive economics diagram to editorial'
                    )}
                  />
                </div>
              </div>

              {/* Right Live Preview Column */}
              {showPreview && (
                <div className="lg:col-span-5">
                  <div className="sticky top-0 space-y-4 rounded-[2px] border border-line bg-panel p-5">
                    <div className="mono flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line pb-2.5 text-[10px] uppercase tracking-[0.12em] text-subtle">
                      <span className="text-gold">{pick(uiLang, 'Pratinjau Langsung', 'Live Preview')}</span>
                      <span>·</span>
                      <span className="text-fg">{code}</span>
                      <span>·</span>
                      <span>{domainLabel(uiLang, domain)}</span>
                      <span>·</span>
                      <span className="tabular-nums">{points} pts</span>
                    </div>

                    <h3 className="font-serif text-xl font-medium text-fg">
                      {activeTitle.trim() || pick(uiLang, '(Judul soal)', '(Question title)')}
                    </h3>

                    {activeBody.trim() ? (
                      <MarkdownMath content={activeBody} />
                    ) : (
                      <p className="text-xs italic text-subtle">
                        {pick(uiLang, 'Narasi soal akan tampil di sini…', 'Question statement will preview here…')}
                      </p>
                    )}

                    {statementDiagram && <InteractiveEconDiagram config={statementDiagram} />}

                    <OsnStatementBlock
                      problemFormat={format}
                      questionFormat={questionFormat}
                      formatPayload={activeFormatPayload}
                      statementLang={editLang}
                    />

                    {answerKey.format === 'MCQ' && questionFormat !== 'kompleks_bs' && (
                      <div className="space-y-1.5 border-t border-line pt-3">
                        {answerKey.options.map((o) => {
                          const isKey = answerKey.correctOptionIds.includes(o.id);
                          const lbl = (editLang === 'id' ? o.labelId : o.labelEn) || o.labelId || o.labelEn;
                          return (
                            <div
                              key={o.id}
                              className={`flex items-start gap-2.5 rounded-[2px] border px-3 py-2 text-xs ${
                                isKey ? 'border-ac bg-ac/10 text-fg' : 'border-line text-muted'
                              }`}
                            >
                              <span className="mono font-semibold">{o.id}.</span>
                              <div className="min-w-0 flex-1">
                                <MarkdownMath content={lbl || '—'} className="text-xs [&>p]:mb-0" />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
