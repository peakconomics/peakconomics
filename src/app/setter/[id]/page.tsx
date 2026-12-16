'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  Circle,
  LineChart,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { STANDARD_ACCOUNTS } from '@/lib/grading/engine';
import {
  ALL_DOMAINS,
  domainLabel,
  normalizeEditorialsMap,
  normalizeStatementsMap,
  pick,
  resolveBilingualPair,
  resolveLocalizedText,
  t,
} from '@/lib/i18n/dictionary';
import { defaultAnswerKey, derivePublicSpec, validateAnswerKey } from '@/lib/problemSpec';
import {
  addMcqOption,
  MAX_MCQ_OPTIONS,
  MIN_MCQ_OPTIONS,
  moveMcqOption,
  normalizeMcqOptions,
  removeMcqOption,
} from '@/lib/setter-options';
import { isPrefixUnit } from '@/lib/markdown-builders';
import {
  fetchProblemEditorial,
  normalizeProblemRow,
  SAFE_PROBLEM_COLUMNS,
  saveProblemEditorial,
} from '@/lib/problems-api';
import { type EconDiagramConfig, parseEconDiagramConfig } from '@/lib/econ-models';
import type {
  AnswerKey,
  EconomicsDomain,
  OsnLevel,
  Problem,
  ProblemFormat,
  ProblemReview,
  ProblemStatus,
  UiLanguage,
} from '@/lib/types';
import { Container, ErrorNote, Loading, LoginPrompt, Panel } from '@/components/ui/Primitives';
import { EditorialSelect, type EditorialSelectOption } from '@/components/ui/EditorialSelect';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { InteractiveEconDiagram } from '@/components/InteractiveEconDiagram';
import { VisualAuthoringToolbar } from '@/components/setter/VisualAuthoringToolbar';
import { DiagramConfigEditor } from '@/components/setter/DiagramConfigEditor';

const FORMAT_OPTIONS: EditorialSelectOption<ProblemFormat>[] = [
  { value: 'MCQ', label: 'MCQ', hint: 'Multiple choice (A–F)' },
  { value: 'NUMERIC', label: 'NUMERIC', hint: 'Exact value + tolerance' },
  { value: 'JOURNAL', label: 'JOURNAL', hint: 'Accounting debit/credit' },
  { value: 'ESSAY', label: 'ESSAY', hint: 'Structured rubric' },
];

const LEVEL_OPTIONS: EditorialSelectOption<OsnLevel>[] = [
  { value: 'OSN-K', label: 'OSN-K', hint: '800–1199' },
  { value: 'OSN-P', label: 'OSN-P', hint: '1200–1599' },
  { value: 'OSN-N', label: 'OSN-N', hint: '1600–1999' },
  { value: 'IEO', label: 'IEO', hint: '2000+' },
];

const TOLERANCE_MODE_OPTIONS: EditorialSelectOption<'absolute' | 'percent'>[] = [
  { value: 'absolute', label: 'Absolute (±val)' },
  { value: 'percent', label: 'Percent (±%)' },
];

const SIDE_OPTIONS: EditorialSelectOption<'D' | 'C'>[] = [
  { value: 'D', label: 'Debit (D)' },
  { value: 'C', label: 'Credit (C)' },
];

export default function SetterEditorPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { supabase, status, user, isAdmin, uiLang } = useAuth();

  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [answerKey, setAnswerKey] = useState<AnswerKey>(defaultAnswerKey('NUMERIC'));
  const [statementDiagram, setStatementDiagram] = useState<EconDiagramConfig | null>(null);
  const [editorialDiagram, setEditorialDiagram] = useState<EconDiagramConfig | null>(null);
  const [stmtDiagramOpen, setStmtDiagramOpen] = useState(false);
  const [edDiagramOpen, setEdDiagramOpen] = useState(false);
  const [reviews, setReviews] = useState<ProblemReview[]>([]);
  const [editLang, setEditLang] = useState<UiLanguage>('id');
  const [previewLang, setPreviewLang] = useState<UiLanguage>('id');
  const [previewTab, setPreviewTab] = useState<'problem' | 'editorial'>('problem');
  const [previewSelectedOpt, setPreviewSelectedOpt] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [mcqRemovedNotice, setMcqRemovedNotice] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);

  const statementTextareaRef = useRef<HTMLTextAreaElement>(null);
  const editorialTextareaRef = useRef<HTMLTextAreaElement>(null);

  const domainOptions = useMemo<EditorialSelectOption<EconomicsDomain>[]>(
    () => ALL_DOMAINS.map((d) => ({ value: d, label: domainLabel(uiLang, d) })),
    [uiLang]
  );

  const accountOptions = useMemo<EditorialSelectOption<string>[]>(
    () =>
      STANDARD_ACCOUNTS.map((a) => ({
        value: a.code,
        label: `${a.code} · ${uiLang === 'id' ? a.nameId : a.nameEn}`,
      })),
    [uiLang]
  );

  useEffect(() => {
    if (!supabase || !user) return;
    let active = true;
    (async () => {
      setLoading(true);
      setLoadErr(null);
      let pRes = await supabase.from('problems_public').select('*').eq('id', params.id).maybeSingle();
      if (pRes.error && /problems_public/i.test(pRes.error.message)) {
        pRes = await supabase
          .from('problems')
          .select(SAFE_PROBLEM_COLUMNS)
          .eq('id', params.id)
          .maybeSingle();
      }
      const [kRes, rRes, edRes] = await Promise.all([
        supabase.from('problem_keys').select('answer_key').eq('problem_id', params.id).maybeSingle(),
        supabase
          .from('problem_reviews')
          .select('*')
          .eq('problem_id', params.id)
          .order('created_at', { ascending: false }),
        fetchProblemEditorial(supabase, params.id),
      ]);
      if (!active) return;
      if (pRes.error || !pRes.data) {
        setLoadErr(pRes.error?.message || 'Problem not found.');
      } else {
        const rawAuthorId = (pRes.data as { author_id?: string }).author_id;
        if (rawAuthorId && rawAuthorId !== user.id && !isAdmin) {
          setLoadErr(
            pick(
              uiLang,
              'Akses ditolak: hanya penulis soal atau admin yang dapat menyunting soal ini.',
              'Forbidden: only the problem author or an admin can edit this problem.'
            )
          );
          setLoading(false);
          return;
        }
        const p: Problem = normalizeProblemRow({
          ...(pRes.data as Record<string, unknown>),
          editorials: edRes.unlocked ? (edRes.editorials ?? {}) : {},
          diagram_config: edRes.unlocked ? edRes.diagram_config : null,
        });
        setProblem(p);

        const rawKey = (kRes.data?.answer_key as AnswerKey | undefined) ?? defaultAnswerKey(p.format);
        setAnswerKey(rawKey.format === 'MCQ' ? normalizeMcqOptions(rawKey) : rawKey);

        const parsedStmtDiag = parseEconDiagramConfig(p.statement_diagram_config);
        setStatementDiagram(parsedStmtDiag);
        setStmtDiagramOpen(Boolean(parsedStmtDiag));

        const parsedEdDiag = parseEconDiagramConfig(p.diagram_config);
        setEditorialDiagram(parsedEdDiag);
        setEdDiagramOpen(Boolean(parsedEdDiag));

        setReviews((rRes.data ?? []) as ProblemReview[]);
      }
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [supabase, user?.id, isAdmin, params.id, uiLang]);

  if (status !== 'authed') {
    return (
      <Container>
        <Panel>
          <LoginPrompt />
        </Panel>
      </Container>
    );
  }
  if (loading) return <Container><Loading /></Container>;
  if (loadErr || !problem) return <Container><ErrorNote message={loadErr || 'Not found'} /></Container>;

  const normalizedStatements = normalizeStatementsMap(problem.statements);
  const normalizedEditorials = normalizeEditorialsMap(problem.editorials);
  const curStatement = normalizedStatements[editLang];
  const curEditorial = normalizedEditorials[editLang];
  const curHint = editLang === 'id' ? (problem.hint_id ?? '') : (problem.hint_en ?? '');

  // Draft completeness checklist
  const hasAnyTitle = Boolean(normalizedStatements.id.title.trim() || normalizedStatements.en.title.trim());
  const hasAnyStmt = Boolean(normalizedStatements.id.body.trim() || normalizedStatements.en.body.trim());
  const hasAnyEditorial = Boolean(normalizedEditorials.id.trim() || normalizedEditorials.en.trim());
  const keyValidationErrors = validateAnswerKey(answerKey);
  const keyValid = keyValidationErrors.length === 0;
  const hasBothLangs = Boolean(
    normalizedStatements.id.title.trim() &&
      normalizedStatements.id.body.trim() &&
      normalizedStatements.en.title.trim() &&
      normalizedStatements.en.body.trim()
  );

  const updateStatement = (patch: Partial<{ title: string; body: string }>) => {
    setProblem((prev) => {
      if (!prev) return prev;
      const stmts = normalizeStatementsMap(prev.statements);
      return {
        ...prev,
        statements: {
          ...stmts,
          [editLang]: { ...stmts[editLang], ...patch },
        },
      };
    });
  };

  const persist = async (targetStatus: ProblemStatus) => {
    if (!supabase || !problem) return;
    setSaveErr(null);
    setNotice(null);

    if (problem.rating < 400 || problem.rating > 3500) {
      setSaveErr(
        pick(uiLang, 'Rating soal harus berada di antara 400 dan 3500.', 'Problem rating must be between 400 and 3500.')
      );
      return;
    }
    if (problem.points < 1) {
      setSaveErr(pick(uiLang, 'Poin soal minimal 1.', 'Problem points must be at least 1.'));
      return;
    }

    const cleanStatements = normalizeStatementsMap(problem.statements);
    const cleanEditorials = normalizeEditorialsMap(problem.editorials);
    const cleanKey = answerKey.format === 'MCQ' ? normalizeMcqOptions(answerKey) : answerKey;

    if (targetStatus === 'published') {
      const hasStmt = Boolean(cleanStatements.id.body.trim() || cleanStatements.en.body.trim());
      const hasEd = Boolean(cleanEditorials.id.trim() || cleanEditorials.en.trim());
      const keyErrs = validateAnswerKey(cleanKey);
      if (!hasStmt) {
        setSaveErr(pick(uiLang, 'Pernyataan soal (ID atau EN) wajib diisi.', 'Statement (ID or EN) is required.'));
        return;
      }
      if (!hasEd) {
        setSaveErr(
          pick(
            uiLang,
            'Pembahasan resmi wajib diisi sebelum menerbitkan soal.',
            'An official editorial is required before publishing.'
          )
        );
        return;
      }
      if (keyErrs.length > 0) {
        setSaveErr(keyErrs.join(' '));
        return;
      }
    }

    setSaving(true);
    const effectiveSource = isAdmin ? (problem.problem_source ?? 'community') : 'community';
    const numericTol = cleanKey.format === 'NUMERIC' ? cleanKey.tolerance : null;

    // Persist secret answer key BEFORE flipping status to 'published' so pre-008 & 008 RLS always pass cleanly
    const { error: kErr } = await supabase
      .from('problem_keys')
      .upsert({ problem_id: problem.id, answer_key: cleanKey }, { onConflict: 'problem_id' });

    if (kErr) {
      setSaveErr(kErr.message);
      setSaving(false);
      return;
    }

    const essayModelId = cleanKey.format === 'ESSAY' ? cleanKey.modelAnswerId : null;
    const essayModelEn = cleanKey.format === 'ESSAY' ? cleanKey.modelAnswerEn : null;

    // 1. Save editorials + editorial diagram + essay model answers strictly into `problem_secrets`
    const edSaveRes = await saveProblemEditorial(supabase, {
      problemId: problem.id,
      editorialId: cleanEditorials.id,
      editorialEn: cleanEditorials.en,
      diagramConfig: editorialDiagram,
      modelAnswerId: essayModelId,
      modelAnswerEn: essayModelEn,
    });

    if (!edSaveRes.ok && !edSaveRes.missingRpc) {
      setSaveErr(edSaveRes.error);
      setSaving(false);
      return;
    }

    const baseUpdate = {
      code: problem.code.trim().toUpperCase(),
      domain: problem.domain,
      tags: Array.isArray(problem.tags) ? problem.tags : [],
      format: problem.format,
      osn_level: problem.osn_level,
      rating: problem.rating,
      points: problem.points,
      suggested_minutes: problem.suggested_minutes,
      source: problem.source?.trim() || null,
      statements: cleanStatements,
      // Keep `problems.editorials` scrubbed when Migration 010 RPC succeeded
      editorials: edSaveRes.ok ? {} : cleanEditorials,
      public_spec: derivePublicSpec(cleanKey),
      problem_source: effectiveSource,
      status: targetStatus,
    };

    const fullUpdate = {
      ...baseUpdate,
      diagram_config: edSaveRes.ok ? null : editorialDiagram,
      statement_diagram_config: statementDiagram,
      hint_id: problem.hint_id?.trim() || null,
      hint_en: problem.hint_en?.trim() || null,
      numeric_tolerance: numericTol,
    };

    let { error: pErr } = await supabase.from('problems').update(fullUpdate).eq('id', problem.id);

    // Graceful fallback if migration 007 columns haven't been applied yet
    if (
      pErr &&
      /(statement_diagram_config|hint_id|hint_en|numeric_tolerance)/i.test(pErr.message)
    ) {
      const retry003 = await supabase
        .from('problems')
        .update({ ...baseUpdate, diagram_config: edSaveRes.ok ? null : editorialDiagram })
        .eq('id', problem.id);
      pErr = retry003.error;
    }

    if (pErr && /diagram_config/i.test(pErr.message)) {
      const retryBase = await supabase.from('problems').update(baseUpdate).eq('id', problem.id);
      pErr = retryBase.error;
    }

    setSaving(false);
    if (pErr) {
      setSaveErr(pErr.message);
      return;
    }

    setAnswerKey(cleanKey);
    setProblem((prev) => (prev ? { ...prev, status: targetStatus } : prev));
    if (targetStatus === 'published') {
      router.push(`/problems/${problem.code.trim().toUpperCase()}`);
    } else {
      setNotice(pick(uiLang, 'Draf tersimpan.', 'Draft saved.'));
    }
  };

  // Preview payload in selected previewLang
  const previewStatement = normalizedStatements[previewLang];
  const previewFallbackLang: UiLanguage = previewLang === 'id' ? 'en' : 'id';
  const previewTitle =
    previewStatement.title.trim() ||
    normalizedStatements[previewFallbackLang].title.trim() ||
    pick(uiLang, '(Tanpa judul)', '(Untitled)');
  const previewBody =
    previewStatement.body.trim() || normalizedStatements[previewFallbackLang].body.trim();
  const previewEditorial = resolveLocalizedText(normalizedEditorials, previewLang, '');
  const previewHint = resolveLocalizedText(
    { id: problem.hint_id, en: problem.hint_en },
    previewLang,
    ''
  );

  return (
    <Container className="space-y-5">
      {/* Top Studio Header + Inline Draft Completeness Checklist */}
      <div className="space-y-3 border-b border-line pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/setter"
              className="inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-gold"
            >
              <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>{t(uiLang, 'setter_studio')}</span>
            </Link>
            <span className="text-subtle">·</span>
            <span className="mono text-sm font-semibold text-gold">{problem.code}</span>
            <span className="mono text-[11px] uppercase tracking-wider text-subtle">
              {problem.status}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {problem.status === 'removed' && !isAdmin ? (
              <span className="mono text-xs font-medium text-wa">
                {pick(uiLang, 'Dihapus (Moderasi Komunitas)', 'Removed (Community Moderation)')}
              </span>
            ) : problem.status === 'published' ? (
              <button
                type="button"
                onClick={() => void persist('published')}
                disabled={saving}
                className="btn-gold"
              >
                {saving
                  ? pick(uiLang, 'Menyimpan…', 'Saving…')
                  : pick(uiLang, 'Simpan Perubahan', 'Save Changes')}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void persist('draft')}
                  disabled={saving}
                  className="btn-ghost"
                >
                  {pick(uiLang, 'Simpan Draf', 'Save Draft')}
                </button>
                <button
                  type="button"
                  onClick={() => void persist('published')}
                  disabled={saving}
                  className="btn-gold"
                >
                  {saving
                    ? pick(uiLang, 'Menerbitkan…', 'Publishing…')
                    : pick(uiLang, 'Terbitkan Soal', 'Publish Problem')}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Calm Instant-Publish & Auto-Moderation Notice for Community Problems */}
        {problem.status === 'removed' ? (
          <div className="border-l-2 border-wa bg-wa/10 px-3 py-2 text-xs text-wa">
            {pick(
              uiLang,
              'Soal komunitas ini telah dihapus otomatis karena menerima lebih dari 15 dislike.',
              'This community problem was automatically removed after receiving more than 15 dislikes.'
            )}
          </div>
        ) : (problem.problem_source ?? 'community') !== 'official' && problem.status !== 'published' ? (
          <p className="text-xs text-muted">
            {pick(
              uiLang,
              'Langsung terbit ke Soal Komunitas. Soal yang menerima lebih dari 15 dislike akan dihapus otomatis.',
              'Publishes immediately to Community Problems. Problems that receive more than 15 dislikes are automatically removed.'
            )}
          </p>
        ) : null}

        {/* Crisp Inline Draft Completeness Checklist */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11px] font-medium uppercase tracking-[0.1em]">
          {[
            { ok: hasAnyTitle, label: pick(uiLang, 'Judul', 'Title') },
            { ok: hasAnyStmt, label: pick(uiLang, 'Pernyataan', 'Statement') },
            { ok: keyValid, label: pick(uiLang, 'Kunci Jawaban', 'Answer Key') },
            { ok: hasAnyEditorial, label: pick(uiLang, 'Pembahasan', 'Editorial') },
            { ok: hasBothLangs, label: pick(uiLang, 'Dwibahasa ID/EN', 'Bilingual ID/EN'), optional: true },
          ].map((item) => (
            <span
              key={item.label}
              className={`inline-flex items-center gap-1.5 ${
                item.ok ? 'text-ac' : item.optional ? 'text-subtle' : 'text-muted'
              }`}
            >
              {item.ok ? (
                <Check className="h-3 w-3 text-ac" strokeWidth={2} />
              ) : (
                <Circle className="h-2.5 w-2.5 text-subtle" strokeWidth={1.75} />
              )}
              <span>{item.label}</span>
            </span>
          ))}
        </div>
      </div>

      {saveErr && <ErrorNote message={saveErr} />}
      {notice && (
        <div className="rounded-[2px] border border-ac/40 bg-ac/10 px-3.5 py-2 text-xs text-ac">
          {notice}
        </div>
      )}

      {reviews.length > 0 && (
        <Panel title={pick(uiLang, 'Catatan Reviewer', 'Reviewer Feedback')}>
          <div className="divide-y divide-line/60 text-xs">
            {reviews.map((r) => (
              <div key={r.id} className="py-2.5">
                <span className="mono font-semibold text-gold">{r.decision}</span>: {r.note}
              </div>
            ))}
          </div>
        </Panel>
      )}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* LEFT COLUMN: Structured Authoring Editor */}
        <section className="space-y-6 lg:col-span-7">
          {isAdmin && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-gold/35 bg-gold/5 px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-gold" strokeWidth={1.5} />
                <div>
                  <div className="text-xs font-semibold text-fg">
                    {pick(uiLang, 'Soal Resmi Peakconomics (Admin)', 'Official Problem (Admin Only)')}
                  </div>
                  <div className="text-[11px] text-muted">
                    {pick(
                      uiLang,
                      'Aktifkan untuk Soal Resmi (prefix PKO-). Nonaktif = Soal Komunitas (PKC-).',
                      'Enable for Official Problems (PKO- prefix). Disabled = Community Problem (PKC-).'
                    )}
                  </div>
                </div>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-fg">
                <input
                  type="checkbox"
                  checked={(problem.problem_source ?? 'community') === 'official'}
                  onChange={(e) => {
                    const nextSource = e.target.checked ? 'official' : 'community';
                    let nextCode = problem.code;
                    if (nextSource === 'official' && /^PKC-/i.test(nextCode)) {
                      nextCode = nextCode.replace(/^PKC-/i, 'PKO-');
                    } else if (nextSource === 'community' && /^PKO-/i.test(nextCode)) {
                      nextCode = nextCode.replace(/^PKO-/i, 'PKC-');
                    }
                    setProblem({ ...problem, problem_source: nextSource, code: nextCode });
                  }}
                />
                <span className="mono">
                  {(problem.problem_source ?? 'community') === 'official'
                    ? 'PKO · Official'
                    : 'PKC · Community'}
                </span>
              </label>
            </div>
          )}

          {/* Core Metadata Grid (Zero Native <select>) */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="label">{t(uiLang, 'col_code')}</label>
              <input
                type="text"
                value={problem.code}
                onChange={(e) => setProblem({ ...problem, code: e.target.value.toUpperCase() })}
                className="input mono"
              />
            </div>
            <div>
              <label className="label">{t(uiLang, 'col_type')}</label>
              <EditorialSelect
                mono
                value={problem.format}
                options={FORMAT_OPTIONS}
                onChange={(fmt) => {
                  setProblem({ ...problem, format: fmt });
                  setAnswerKey(defaultAnswerKey(fmt));
                  setMcqRemovedNotice(false);
                }}
              />
            </div>
            <div>
              <label className="label">{t(uiLang, 'col_level')}</label>
              <EditorialSelect
                mono
                value={problem.osn_level}
                options={LEVEL_OPTIONS}
                onChange={(lvl) => setProblem({ ...problem, osn_level: lvl })}
              />
            </div>
            <div>
              <label className="label">{t(uiLang, 'col_rating')} (600–2600)</label>
              <input
                type="number"
                min={600}
                max={2600}
                step={50}
                value={problem.rating}
                onChange={(e) => setProblem({ ...problem, rating: Number(e.target.value) || 1200 })}
                className="input mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="label">{t(uiLang, 'col_domain')}</label>
              <EditorialSelect
                value={problem.domain}
                options={domainOptions}
                onChange={(dom) => setProblem({ ...problem, domain: dom })}
              />
            </div>
            <div>
              <label className="label">{pick(uiLang, 'Poin / Menit', 'Points / Min')}</label>
              <div className="flex gap-2">
                <input
                  type="number"
                  min={1}
                  value={problem.points}
                  onChange={(e) =>
                    setProblem({ ...problem, points: Math.max(1, Number(e.target.value) || 100) })
                  }
                  className="input mono"
                />
                <input
                  type="number"
                  min={1}
                  value={problem.suggested_minutes}
                  onChange={(e) =>
                    setProblem({
                      ...problem,
                      suggested_minutes: Math.max(1, Number(e.target.value) || 5),
                    })
                  }
                  className="input mono"
                />
              </div>
            </div>
            <div>
              <label className="label">{pick(uiLang, 'Sumber / Atribusi', 'Source / Attribution')}</label>
              <input
                type="text"
                value={problem.source ?? ''}
                onChange={(e) => setProblem({ ...problem, source: e.target.value })}
                placeholder={pick(uiLang, 'Orisinal / Adaptasi OSN-K 2025', 'Original / Adapted from OSN-K 2025')}
                className="input text-xs"
              />
            </div>
          </div>

          <div>
            <label className="label">{pick(uiLang, 'Tag Topik (pisahkan koma)', 'Topic Tags (comma-separated)')}</label>
            <input
              type="text"
              value={(problem.tags ?? []).join(', ')}
              onChange={(e) =>
                setProblem({
                  ...problem,
                  tags: e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
              placeholder="elasticity, excise-tax, deadweight-loss"
              className="input mono text-xs"
            />
          </div>

          {/* Bilingual Problem Statement, Hint & Editorial with Visual Authoring Toolbar */}
          <div className="space-y-4 border-t border-line pt-5">
            <div className="flex items-center justify-between border-b border-line">
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setEditLang('id');
                    setPreviewLang('id');
                  }}
                  className={`tab ${editLang === 'id' ? 'tab-active' : ''}`}
                >
                  Bahasa Indonesia
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditLang('en');
                    setPreviewLang('en');
                  }}
                  className={`tab ${editLang === 'en' ? 'tab-active' : ''}`}
                >
                  English
                </button>
              </div>
              <span className="eyebrow">
                {editLang === 'id' ? 'Versi ID' : 'EN Version'}
              </span>
            </div>

            <div>
              <label className="label">{t(uiLang, 'col_title')}</label>
              <input
                type="text"
                value={curStatement.title}
                onChange={(e) => updateStatement({ title: e.target.value })}
                placeholder={pick(
                  uiLang,
                  'Contoh: Dampak Pajak Spesifik terhadap Kesejahteraan Pasar',
                  'e.g., Welfare Impact of a Per-Unit Excise Tax'
                )}
                className="input"
              />
            </div>

            <div>
              <label className="label">
                {pick(uiLang, 'Pernyataan Soal', 'Problem Statement')}
              </label>
              <VisualAuthoringToolbar
                value={curStatement.body}
                onChange={(nextVal) => updateStatement({ body: nextVal })}
                textareaRef={statementTextareaRef}
                uiLang={uiLang}
                supabase={supabase}
                userId={user?.id}
              />
              <textarea
                ref={statementTextareaRef}
                rows={7}
                value={curStatement.body}
                onChange={(e) => updateStatement({ body: e.target.value })}
                placeholder={pick(
                  uiLang,
                  'Tulis soal dengan teks biasa atau gunakan tombol toolbar di atas untuk rumus, tabel, matriks 2×2, atau gambar…',
                  'Write clearly in plain text or use the toolbar above for formulas, tables, 2×2 matrices, or figures…'
                )}
                className="input text-sm leading-relaxed"
              />
            </div>

            {/* Optional Hint for Unrated Practice */}
            <div>
              <label className="label">
                {pick(
                  uiLang,
                  `Petunjuk Opsional — Latihan (${editLang.toUpperCase()})`,
                  `Optional Hint — Practice (${editLang.toUpperCase()})`
                )}
              </label>
              <input
                type="text"
                value={curHint}
                onChange={(e) =>
                  setProblem({
                    ...problem,
                    [editLang === 'id' ? 'hint_id' : 'hint_en']: e.target.value,
                  })
                }
                placeholder={pick(
                  uiLang,
                  'Petunjuk singkat tanpa membocorkan jawaban akhir…',
                  'Short nudge without giving away the final answer…'
                )}
                className="input text-xs"
              />
            </div>

            {/* Editorial / Solution */}
            <div>
              <label className="label">
                {pick(uiLang, 'Pembahasan / Solusi Resmi (Wajib)', 'Editorial / Solution (Required)')}
              </label>
              <VisualAuthoringToolbar
                value={curEditorial}
                onChange={(nextVal) =>
                  setProblem({
                    ...problem,
                    editorials: { ...normalizedEditorials, [editLang]: nextVal },
                  })
                }
                textareaRef={editorialTextareaRef}
                uiLang={uiLang}
                supabase={supabase}
                userId={user?.id}
              />
              <textarea
                ref={editorialTextareaRef}
                rows={5}
                value={curEditorial}
                onChange={(e) =>
                  setProblem({
                    ...problem,
                    editorials: { ...normalizedEditorials, [editLang]: e.target.value },
                  })
                }
                placeholder={pick(
                  uiLang,
                  'Jelaskan langkah analitis dan intuisi ekonomi di balik jawaban yang benar…',
                  'Explain the analytical derivation and economic intuition behind the official answer…'
                )}
                className="input text-sm leading-relaxed"
              />
            </div>
          </div>

          {/* Format-Specific Answer Key Builder */}
          <div className="space-y-3 border-t border-line pt-5">
            <div className="flex items-center justify-between">
              <h2 className="font-serif text-base font-medium text-fg">
                {pick(uiLang, 'Kunci Jawaban', 'Answer Key')}{' '}
                <span className="mono text-xs text-gold">({answerKey.format})</span>
              </h2>
              {!keyValid && (
                <span className="text-[11px] font-medium text-wa">
                  {keyValidationErrors[0]}
                </span>
              )}
            </div>

            {answerKey.format === 'NUMERIC' && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="label">{pick(uiLang, 'Nilai Benar', 'Expected')}</label>
                  <input
                    type="number"
                    step="any"
                    value={answerKey.expected}
                    onChange={(e) =>
                      setAnswerKey({ ...answerKey, expected: Number(e.target.value) || 0 })
                    }
                    className="input mono"
                  />
                </div>
                <div>
                  <label className="label">{pick(uiLang, 'Satuan (Rp, %, units)', 'Unit (Rp, %, units)')}</label>
                  <input
                    type="text"
                    value={answerKey.unit}
                    onChange={(e) => setAnswerKey({ ...answerKey, unit: e.target.value })}
                    placeholder="Rp / % / units"
                    className="input mono"
                  />
                </div>
                <div>
                  <label className="label">{pick(uiLang, 'Toleransi', 'Tolerance')}</label>
                  <input
                    type="number"
                    step="any"
                    min={0}
                    value={answerKey.tolerance}
                    onChange={(e) =>
                      setAnswerKey({
                        ...answerKey,
                        tolerance: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="input mono"
                  />
                </div>
                <div>
                  <label className="label">{pick(uiLang, 'Mode', 'Mode')}</label>
                  <EditorialSelect
                    value={answerKey.toleranceMode}
                    options={TOLERANCE_MODE_OPTIONS}
                    onChange={(mode) => setAnswerKey({ ...answerKey, toleranceMode: mode })}
                  />
                </div>
              </div>
            )}

            {answerKey.format === 'MCQ' && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={answerKey.multiSelect}
                      onChange={(e) => {
                        const multi = e.target.checked;
                        setAnswerKey({
                          ...answerKey,
                          multiSelect: multi,
                          correctOptionIds: multi
                            ? answerKey.correctOptionIds
                            : answerKey.correctOptionIds.slice(0, 1),
                        });
                      }}
                    />
                    <span>{pick(uiLang, 'Multi-jawaban (boleh >1 benar)', 'Multi-select (>1 correct)')}</span>
                  </label>
                  <span className="mono text-[11px] text-subtle">
                    {answerKey.options.length} / {MAX_MCQ_OPTIONS}{' '}
                    {pick(uiLang, 'opsi (min 2)', 'options (min 2)')}
                  </span>
                </div>

                {mcqRemovedNotice && answerKey.correctOptionIds.length === 0 && (
                  <div className="border-l-2 border-gold bg-gold/10 px-3 py-2 text-xs text-gold">
                    {pick(
                      uiLang,
                      'Opsi kunci jawaban sebelumnya telah dihapus. Pilih ulang opsi yang benar sebelum menerbitkan.',
                      'The previously marked correct option was removed. Select a new correct option before publishing.'
                    )}
                  </div>
                )}

                <div className="space-y-2">
                  {answerKey.options.map((opt, idx) => {
                    const correct = answerKey.correctOptionIds.includes(opt.id);
                    const canRemove = answerKey.options.length > MIN_MCQ_OPTIONS;
                    return (
                      <div
                        key={`${opt.id}-${idx}`}
                        className={`flex items-center gap-2 rounded-[2px] border p-2 transition-colors ${
                          correct ? 'border-gold/70 bg-gold/5' : 'border-line bg-panel/40'
                        }`}
                      >
                        <input
                          type={answerKey.multiSelect ? 'checkbox' : 'radio'}
                          name="mcq-correct-option"
                          checked={correct}
                          onChange={() => {
                            setMcqRemovedNotice(false);
                            const nextIds = answerKey.multiSelect
                              ? correct
                                ? answerKey.correctOptionIds.filter((x) => x !== opt.id)
                                : [...answerKey.correctOptionIds, opt.id]
                              : [opt.id];
                            setAnswerKey({ ...answerKey, correctOptionIds: nextIds });
                          }}
                          aria-label={`Mark option ${opt.id} as correct`}
                        />
                        <span
                          className={`mono inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border text-xs font-semibold ${
                            correct
                              ? 'border-gold bg-gold text-[#141A10]'
                              : 'border-line-strong text-muted'
                          }`}
                        >
                          {opt.id}
                        </span>
                        <input
                          type="text"
                          value={editLang === 'id' ? opt.labelId : opt.labelEn}
                          onChange={(e) => {
                            const next = answerKey.options.map((o, i) =>
                              i === idx
                                ? { ...o, [editLang === 'id' ? 'labelId' : 'labelEn']: e.target.value }
                                : o
                            );
                            setAnswerKey({ ...answerKey, options: next });
                          }}
                          placeholder={`Option ${opt.id} (${editLang.toUpperCase()})`}
                          className="input py-1.5 text-xs"
                        />

                        {/* Up / Down Reorder Controls */}
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => setAnswerKey(moveMcqOption(answerKey, idx, 'up'))}
                            title={pick(uiLang, 'Naikkan opsi', 'Move up')}
                            aria-label={`Move option ${opt.id} up`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-line-strong hover:text-fg disabled:opacity-30"
                          >
                            <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.5} />
                          </button>
                          <button
                            type="button"
                            disabled={idx === answerKey.options.length - 1}
                            onClick={() => setAnswerKey(moveMcqOption(answerKey, idx, 'down'))}
                            title={pick(uiLang, 'Turunkan opsi', 'Move down')}
                            aria-label={`Move option ${opt.id} down`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-line-strong hover:text-fg disabled:opacity-30"
                          >
                            <ArrowDown className="h-3.5 w-3.5" strokeWidth={1.5} />
                          </button>
                          {canRemove && (
                            <button
                              type="button"
                              onClick={() => {
                                const res = removeMcqOption(answerKey, idx);
                                setAnswerKey(res.key);
                                if (res.removedActiveCorrect) {
                                  setMcqRemovedNotice(true);
                                }
                              }}
                              title={pick(uiLang, `Hapus opsi ${opt.id}`, `Remove option ${opt.id}`)}
                              aria-label={`Remove option ${opt.id}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-wa/60 hover:text-wa"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {answerKey.options.length < MAX_MCQ_OPTIONS && (
                  <button
                    type="button"
                    onClick={() => setAnswerKey(addMcqOption(answerKey))}
                    className="btn-ghost py-1.5 text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{pick(uiLang, 'Tambah Opsi', 'Add Option')}</span>
                  </button>
                )}
              </div>
            )}

            {answerKey.format === 'JOURNAL' && (
              <div className="space-y-2">
                {answerKey.expectedLines.map((line, idx) => (
                  <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                    <div className="sm:col-span-6">
                      <EditorialSelect
                        mono
                        value={line.accountCode}
                        options={accountOptions}
                        onChange={(accCode) => {
                          const next = answerKey.expectedLines.map((l, i) =>
                            i === idx ? { ...l, accountCode: accCode } : l
                          );
                          setAnswerKey({ ...answerKey, expectedLines: next });
                        }}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <EditorialSelect
                        mono
                        value={line.side}
                        options={SIDE_OPTIONS}
                        onChange={(side) => {
                          const next = answerKey.expectedLines.map((l, i) =>
                            i === idx ? { ...l, side } : l
                          );
                          setAnswerKey({ ...answerKey, expectedLines: next });
                        }}
                      />
                    </div>
                    <div className="flex items-center gap-2 sm:col-span-4">
                      <input
                        type="number"
                        value={line.amount}
                        onChange={(e) => {
                          const next = answerKey.expectedLines.map((l, i) =>
                            i === idx ? { ...l, amount: Number(e.target.value) || 0 } : l
                          );
                          setAnswerKey({ ...answerKey, expectedLines: next });
                        }}
                        className="input mono text-right text-xs"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setAnswerKey({
                            ...answerKey,
                            expectedLines: answerKey.expectedLines.filter((_, i) => i !== idx),
                          })
                        }
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] border border-line text-muted hover:border-wa/60 hover:text-wa"
                        aria-label="Remove journal line"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setAnswerKey({
                      ...answerKey,
                      expectedLines: [
                        ...answerKey.expectedLines,
                        { accountCode: '1101', side: 'D', amount: 0 },
                      ],
                    })
                  }
                  className="btn-ghost py-1.5 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" /> {pick(uiLang, 'Tambah Baris', 'Add Line')}
                </button>
              </div>
            )}

            {answerKey.format === 'ESSAY' && (
              <div className="space-y-2.5">
                {answerKey.criteria.map((c, idx) => (
                  <div key={c.id} className="grid grid-cols-1 gap-2 rounded-[2px] border border-line p-2.5 sm:grid-cols-4">
                    <input
                      type="text"
                      value={editLang === 'id' ? c.titleId : c.titleEn}
                      onChange={(e) => {
                        const next = answerKey.criteria.map((cr, i) =>
                          i === idx
                            ? { ...cr, [editLang === 'id' ? 'titleId' : 'titleEn']: e.target.value }
                            : cr
                        );
                        setAnswerKey({ ...answerKey, criteria: next });
                      }}
                      placeholder="Criterion title"
                      className="input text-xs sm:col-span-3"
                    />
                    <input
                      type="number"
                      value={c.maxPoints}
                      onChange={(e) => {
                        const next = answerKey.criteria.map((cr, i) =>
                          i === idx ? { ...cr, maxPoints: Number(e.target.value) || 0 } : cr
                        );
                        setAnswerKey({ ...answerKey, criteria: next });
                      }}
                      className="input mono text-right text-xs"
                    />
                    <input
                      type="text"
                      value={editLang === 'id' ? c.guidanceId : c.guidanceEn}
                      onChange={(e) => {
                        const next = answerKey.criteria.map((cr, i) =>
                          i === idx
                            ? { ...cr, [editLang === 'id' ? 'guidanceId' : 'guidanceEn']: e.target.value }
                            : cr
                        );
                        setAnswerKey({ ...answerKey, criteria: next });
                      }}
                      placeholder="Scoring guidance"
                      className="input text-xs sm:col-span-4"
                    />
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setAnswerKey({
                      ...answerKey,
                      criteria: [
                        ...answerKey.criteria,
                        {
                          id: `c${answerKey.criteria.length + 1}`,
                          titleId: '',
                          titleEn: '',
                          maxPoints: 10,
                          guidanceId: '',
                          guidanceEn: '',
                        },
                      ],
                    })
                  }
                  className="btn-ghost py-1.5 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" /> {pick(uiLang, 'Tambah Kriteria', 'Add Criterion')}
                </button>
                <div>
                  <label className="label">{pick(uiLang, 'Contoh Jawaban Model', 'Model Answer')}</label>
                  <textarea
                    rows={3}
                    value={editLang === 'id' ? answerKey.modelAnswerId : answerKey.modelAnswerEn}
                    onChange={(e) =>
                      setAnswerKey({
                        ...answerKey,
                        [editLang === 'id' ? 'modelAnswerId' : 'modelAnswerEn']: e.target.value,
                      })
                    }
                    className="input text-xs"
                  />
                </div>
              </div>
            )}
          </div>

          {/* 8 OSN Diagrams — Attachable to Statement (Exam Figure) AND/OR Editorial (Interactive) */}
          <div className="space-y-4 border-t border-line pt-5">
            <div>
              <button
                type="button"
                onClick={() => setStmtDiagramOpen((v) => !v)}
                className="flex w-full items-center justify-between text-left"
              >
                <span className="inline-flex items-center gap-2 font-serif text-sm font-medium text-fg">
                  <LineChart className="h-4 w-4 text-gold" strokeWidth={1.5} />
                  <span>
                    {pick(
                      uiLang,
                      'Diagram Gambar Soal — Read-Only (Opsional)',
                      'Statement Exam Figure — Read-Only (Optional)'
                    )}
                  </span>
                </span>
                <ChevronDown
                  className={`h-4 w-4 text-muted transition-transform ${stmtDiagramOpen ? 'rotate-180' : ''}`}
                />
              </button>
              {stmtDiagramOpen && (
                <div className="mt-3">
                  <DiagramConfigEditor
                    value={statementDiagram}
                    onChange={setStatementDiagram}
                    editLang={editLang}
                    uiLang={uiLang}
                    toggleLabel={pick(
                      uiLang,
                      'Tampilkan diagram kurva statis di dalam Pernyataan Soal',
                      'Attach a read-only economics diagram to the Problem Statement'
                    )}
                  />
                </div>
              )}
            </div>

            <div className="border-t border-line/70 pt-4">
              <button
                type="button"
                onClick={() => setEdDiagramOpen((v) => !v)}
                className="flex w-full items-center justify-between text-left"
              >
                <span className="inline-flex items-center gap-2 font-serif text-sm font-medium text-fg">
                  <LineChart className="h-4 w-4 text-ac" strokeWidth={1.5} />
                  <span>
                    {pick(
                      uiLang,
                      'Diagram Interaktif Pembahasan — Curve Shifter (Opsional)',
                      'Editorial Interactive Simulator — Curve Shifter (Optional)'
                    )}
                  </span>
                </span>
                <ChevronDown
                  className={`h-4 w-4 text-muted transition-transform ${edDiagramOpen ? 'rotate-180' : ''}`}
                />
              </button>
              {edDiagramOpen && (
                <div className="mt-3">
                  <DiagramConfigEditor
                    value={editorialDiagram}
                    onChange={setEditorialDiagram}
                    editLang={editLang}
                    uiLang={uiLang}
                    toggleLabel={pick(
                      uiLang,
                      'Lampirkan simulator kurva interaktif pada Pembahasan Resmi',
                      'Attach an interactive curve-shifter simulator to the Official Editorial'
                    )}
                  />
                </div>
              )}
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: Sticky Student-View Live Preview */}
        <aside className="lg:col-span-5">
          <div className="space-y-4 border-t border-line pt-5 lg:sticky lg:top-20 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => setPreviewTab('problem')}
                  className={`text-xs font-semibold uppercase tracking-[0.1em] transition-colors ${
                    previewTab === 'problem' ? 'text-gold' : 'text-muted hover:text-fg'
                  }`}
                >
                  {pick(uiLang, 'Pratinjau Soal', 'Problem Preview')}
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTab('editorial')}
                  className={`text-xs font-semibold uppercase tracking-[0.1em] transition-colors ${
                    previewTab === 'editorial' ? 'text-gold' : 'text-muted hover:text-fg'
                  }`}
                >
                  {pick(uiLang, 'Pembahasan', 'Editorial')}
                </button>
              </div>
              <div className="mono flex items-center gap-1.5 text-[11px] text-muted">
                <button
                  type="button"
                  onClick={() => setPreviewLang('id')}
                  className={previewLang === 'id' ? 'font-semibold text-gold underline' : 'hover:text-fg'}
                >
                  ID
                </button>
                <span>|</span>
                <button
                  type="button"
                  onClick={() => setPreviewLang('en')}
                  className={previewLang === 'en' ? 'font-semibold text-gold underline' : 'hover:text-fg'}
                >
                  EN
                </button>
              </div>
            </div>

            {previewTab === 'problem' ? (
              <div className="space-y-4">
                {/* Student-Accurate Editorial Header */}
                <div className="border-b border-line pb-3">
                  <div className="mono flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] uppercase tracking-[0.1em] text-subtle">
                    <span className={(problem.problem_source ?? 'community') === 'official' ? 'text-gold' : 'text-muted'}>
                      {(problem.problem_source ?? 'community') === 'official' ? 'Official' : 'Community'}
                    </span>
                    <span>·</span>
                    <span className="text-fg">{problem.code}</span>
                    <span>·</span>
                    <span>{problem.osn_level}</span>
                    <span>·</span>
                    <span>{domainLabel(previewLang, problem.domain)}</span>
                    <span>·</span>
                    <span className="tabular-nums">R {problem.rating}</span>
                  </div>
                  <h2 className="mt-1.5 font-serif text-xl font-medium tracking-tight text-fg">
                    {previewTitle}
                  </h2>
                  {problem.source?.trim() && (
                    <p className="mt-1 text-[11px] italic text-subtle">
                      {pick(previewLang, 'Sumber:', 'Source:')} {problem.source.trim()}
                    </p>
                  )}
                </div>

                {/* Statement Body */}
                <MarkdownMath
                  content={
                    previewBody ||
                    pick(
                      previewLang,
                      '*Pernyataan soal akan tampil di sini secara langsung…*',
                      '*Your problem statement will render live here…*'
                    )
                  }
                />

                {/* Statement Read-Only Exam Diagram */}
                {statementDiagram && (
                  <InteractiveEconDiagram
                    key={`stmt-${statementDiagram.model}-${JSON.stringify(statementDiagram)}`}
                    config={statementDiagram}
                    readOnly
                  />
                )}

                {previewHint && (
                  <div className="border-l-2 border-gold/60 bg-gold/5 px-3 py-2 text-xs text-muted">
                    <span className="font-semibold text-gold">
                      {pick(previewLang, 'Petunjuk:', 'Hint:')}{' '}
                    </span>
                    {previewHint}
                  </div>
                )}

                {/* Student-Accurate Interactive Answer Preview */}
                {answerKey.format === 'MCQ' && (
                  <div className="space-y-2 border-t border-line pt-3">
                    {answerKey.options.map((opt) => {
                      const label = resolveBilingualPair(opt.labelId, opt.labelEn, previewLang, '…');
                      const selected = previewSelectedOpt === opt.id;
                      const isKey = answerKey.correctOptionIds.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPreviewSelectedOpt(opt.id)}
                          className={`flex w-full items-start gap-2.5 rounded-[2px] border p-3 text-left text-xs transition-colors ${
                            selected
                              ? 'border-gold border-l-2 bg-gold/10'
                              : 'border-line hover:border-line-strong hover:bg-panel'
                          }`}
                        >
                          <span
                            className={`mono mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] border text-[11px] font-medium ${
                              selected
                                ? 'border-gold bg-gold text-[#141A10]'
                                : 'border-line-strong text-muted'
                            }`}
                          >
                            {opt.id}
                          </span>
                          <div className="min-w-0 flex-1">
                            <MarkdownMath content={label} className="[&>p]:mb-0 text-xs" />
                          </div>
                          {isKey && (
                            <span className="mono shrink-0 text-[10px] font-semibold uppercase tracking-wider text-ac">
                              Key
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {answerKey.format === 'NUMERIC' && (
                  <div className="space-y-2 border-t border-line pt-3">
                    <div className="text-[11px] text-muted">
                      {pick(previewLang, 'Toleransi diterima:', 'Accepted tolerance:')}{' '}
                      <span className="mono font-semibold text-fg">
                        ±{answerKey.tolerance}
                        {answerKey.toleranceMode === 'percent' ? '%' : answerKey.unit ? ` ${answerKey.unit}` : ''}
                      </span>
                    </div>
                    <div className="flex items-stretch">
                      {answerKey.unit && isPrefixUnit(answerKey.unit) && (
                        <span className="mono inline-flex items-center rounded-l-[2px] border border-r-0 border-line bg-panel-alt px-3 text-xs font-semibold text-gold">
                          {answerKey.unit}
                        </span>
                      )}
                      <input
                        type="text"
                        readOnly
                        value=""
                        placeholder={pick(previewLang, 'Input angka siswa…', 'Student numeric answer…')}
                        className={`input mono text-xs ${
                          answerKey.unit && isPrefixUnit(answerKey.unit)
                            ? 'rounded-l-none'
                            : answerKey.unit
                              ? 'rounded-r-none'
                              : ''
                        }`}
                      />
                      {answerKey.unit && !isPrefixUnit(answerKey.unit) && (
                        <span className="mono inline-flex items-center rounded-r-[2px] border border-l-0 border-line bg-panel-alt px-3 text-xs font-semibold text-gold">
                          {answerKey.unit}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="eyebrow">
                  {pick(previewLang, 'Pembahasan Resmi (Terbuka Setelah Submit)', 'Official Editorial (Unlocks After Submit)')}
                </div>
                <MarkdownMath
                  content={
                    previewEditorial ||
                    pick(previewLang, '*Pembahasan belum diisi.*', '*No editorial written yet.*')
                  }
                  enableGlossary
                />
                {editorialDiagram && (
                  <InteractiveEconDiagram
                    key={`ed-${editorialDiagram.model}-${JSON.stringify(editorialDiagram)}`}
                    config={editorialDiagram}
                  />
                )}
              </div>
            )}
          </div>
        </aside>
      </div>
    </Container>
  );
}
