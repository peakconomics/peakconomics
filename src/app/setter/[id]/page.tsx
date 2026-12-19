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
import { defaultAnswerKey, derivePublicSpec, validateAnswerKey, validateEssayRubric } from '@/lib/problemSpec';
import {
  archiveFormatMicroLabel,
  defaultKompleks1234Payload,
  defaultKompleksBsPayload,
  defaultSebabAkibatPayload,
  getEssayRubricTemplate,
  getKompleks1234Options,
  getSebabAkibatOptions,
  type Kompleks1234Payload,
  type KompleksBsPayload,
  MAX_BS_STATEMENTS,
  MIN_BS_STATEMENTS,
  normalizeQuestionFormat,
  parseBsSequence,
  parseKompleks1234Payload,
  parseKompleksBsPayload,
  parseSebabAkibatPayload,
  questionFormatLabel,
  resizeBsSequence,
  type SebabAkibatPayload,
  serializeBsSequence,
} from '@/lib/osn-formats';
import {
  addMcqOption,
  MAX_MCQ_OPTIONS,
  MIN_MCQ_OPTIONS,
  moveMcqOption,
  normalizeMcqOptions,
  removeMcqOption,
} from '@/lib/setter-options';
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
  Problem,
  ProblemReview,
  ProblemStatus,
  QuestionFormat,
  UiLanguage,
} from '@/lib/types';
import { Container, ErrorNote, Loading, LoginPrompt, Panel } from '@/components/ui/Primitives';
import { EditorialSelect, type EditorialSelectOption } from '@/components/ui/EditorialSelect';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { InteractiveEconDiagram } from '@/components/InteractiveEconDiagram';
import { OsnStatementBlock } from '@/components/solver/OsnStatementBlock';
import { VisualAuthoringToolbar } from '@/components/setter/VisualAuthoringToolbar';
import { DiagramConfigEditor } from '@/components/setter/DiagramConfigEditor';

type SetterTopCategory = 'MCQ' | 'ESSAY';

const CATEGORY_OPTIONS: EditorialSelectOption<SetterTopCategory>[] = [
  { value: 'MCQ', label: 'MCQ', hint: 'Auto-graded objective' },
  { value: 'ESSAY', label: 'ESSAY', hint: 'Structured rubric' },
];

const MCQ_SUBSECTIONS: { value: QuestionFormat; labelId: string; labelEn: string; hintId: string; hintEn: string }[] = [
  {
    value: 'standard',
    labelId: 'Pilihan Ganda',
    labelEn: 'Multiple Choice',
    hintId: 'Pilihan tunggal A sampai F',
    hintEn: 'Classic A to F choices',
  },
  {
    value: 'sebab_akibat',
    labelId: 'Sebab-Akibat',
    labelEn: 'Cause and Effect',
    hintId: 'Pernyataan SEBAB Alasan (A sampai E otomatis)',
    hintEn: 'Statement BECAUSE Reason (A to E auto)',
  },
  {
    value: 'kompleks_1234',
    labelId: 'Kompleks 1-2-3-4',
    labelEn: 'Multi-Statement (1-2-3-4)',
    hintId: '4 pernyataan bernomor dengan A sampai E otomatis',
    hintEn: '4 numbered statements with auto A to E',
  },
  {
    value: 'kompleks_bs',
    labelId: 'Kompleks Benar-Salah',
    labelEn: 'True / False Statements',
    hintId: '3 sampai 5 pernyataan Benar atau Salah',
    hintEn: '3 to 5 True or False statement rows',
  },
];

const ESSAY_SUBSECTIONS: { value: 'case_analysis' | 'derivation'; labelId: string; labelEn: string; hintId: string; hintEn: string }[] = [
  {
    value: 'case_analysis',
    labelId: 'Analisis Kasus',
    labelEn: 'Case Analysis',
    hintId: 'Templat rubrik analisis kasus',
    hintEn: 'Case-analysis rubric template',
  },
  {
    value: 'derivation',
    labelId: 'Kurva & Perhitungan',
    labelEn: 'Curves & Calculations',
    hintId: 'Templat rubrik kurva dan perhitungan',
    hintEn: 'Curve and math derivation rubric template',
  },
];

export default function SetterEditorPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { supabase, status, user, isAdmin, uiLang } = useAuth();

  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [questionFormat, setQuestionFormat] = useState<QuestionFormat>('standard');
  const [sebabPayload, setSebabPayload] = useState<SebabAkibatPayload>(() => defaultSebabAkibatPayload());
  const [k1234Payload, setK1234Payload] = useState<Kompleks1234Payload>(() => defaultKompleks1234Payload());
  const [kBsPayload, setKBsPayload] = useState<KompleksBsPayload>(() => defaultKompleksBsPayload(4));

  const [answerKey, setAnswerKey] = useState<AnswerKey>(() => defaultAnswerKey('MCQ', 'standard'));
  const [statementDiagram, setStatementDiagram] = useState<EconDiagramConfig | null>(null);
  const [editorialDiagram, setEditorialDiagram] = useState<EconDiagramConfig | null>(null);
  const [stmtDiagramOpen, setStmtDiagramOpen] = useState(false);
  const [edDiagramOpen, setEdDiagramOpen] = useState(false);
  const [modelAnswerOpen, setModelAnswerOpen] = useState(false);
  const [reviews, setReviews] = useState<ProblemReview[]>([]);
  const [editLang, setEditLang] = useState<UiLanguage>(uiLang);
  const [previewLang, setPreviewLang] = useState<UiLanguage>(uiLang);
  const [editLangOverridden, setEditLangOverridden] = useState(false);
  const [previewLangOverridden, setPreviewLangOverridden] = useState(false);
  const [previewTab, setPreviewTab] = useState<'problem' | 'editorial'>('problem');
  const [previewSelectedOpt, setPreviewSelectedOpt] = useState<string | null>(null);
  const [previewBsChoices, setPreviewBsChoices] = useState<Record<number, 'T' | 'F'>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [mcqRemovedNotice, setMcqRemovedNotice] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);

  // Sync content tab and preview locale to the global ID/EN switcher unless locally overridden
  useEffect(() => {
    if (!editLangOverridden) setEditLang(uiLang);
    if (!previewLangOverridden) setPreviewLang(uiLang);
  }, [uiLang, editLangOverridden, previewLangOverridden]);

  const statementTextareaRef = useRef<HTMLTextAreaElement>(null);
  const sebabStmtRef = useRef<HTMLTextAreaElement>(null);
  const sebabReasonRef = useRef<HTMLTextAreaElement>(null);
  const editorialTextareaRef = useRef<HTMLTextAreaElement>(null);

  const domainOptions = useMemo<EditorialSelectOption<EconomicsDomain>[]>(
    () => ALL_DOMAINS.map((d) => ({ value: d, label: domainLabel(uiLang, d) })),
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
        const qf = normalizeQuestionFormat(p.question_format, p.format);
        setProblem(p);
        setQuestionFormat(qf);

        if (qf === 'sebab_akibat') {
          setSebabPayload(parseSebabAkibatPayload(p.format_payload));
        } else if (qf === 'kompleks_1234') {
          setK1234Payload(parseKompleks1234Payload(p.format_payload));
        } else if (qf === 'kompleks_bs') {
          setKBsPayload(parseKompleksBsPayload(p.format_payload));
        }

        const rawKey = (kRes.data?.answer_key as AnswerKey | undefined) ?? defaultAnswerKey(p.format, qf);
        if (rawKey.format === 'MCQ') {
          if (qf === 'sebab_akibat') {
            setAnswerKey({
              format: 'MCQ',
              multiSelect: false,
              options: getSebabAkibatOptions(),
              correctOptionIds: rawKey.correctOptionIds.filter((id) => /^[A-E]$/.test(id)).slice(0, 1),
            });
          } else if (qf === 'kompleks_1234') {
            setAnswerKey({
              format: 'MCQ',
              multiSelect: false,
              options: getKompleks1234Options(),
              correctOptionIds: rawKey.correctOptionIds.filter((id) => /^[A-E]$/.test(id)).slice(0, 1),
            });
          } else if (qf === 'kompleks_bs') {
            const bsParsed = parseKompleksBsPayload(p.format_payload);
            const seq = resizeBsSequence(
              rawKey.bsSequence ?? rawKey.correctOptionIds[0],
              bsParsed.statements.length
            );
            setAnswerKey({
              format: 'MCQ',
              multiSelect: false,
              options: [],
              correctOptionIds: [seq],
              bsSequence: seq,
            });
          } else {
            setAnswerKey(normalizeMcqOptions(rawKey));
          }
        } else {
          setAnswerKey(rawKey);
        }

        const parsedStmtDiag = parseEconDiagramConfig(p.statement_diagram_config);
        setStatementDiagram(parsedStmtDiag);
        setStmtDiagramOpen(false);

        const parsedEdDiag = parseEconDiagramConfig(p.diagram_config);
        setEditorialDiagram(parsedEdDiag);
        setEdDiagramOpen(false);
        setModelAnswerOpen(false);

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

  const isLegacyRemovedFormat = problem.format === 'NUMERIC' || problem.format === 'JOURNAL';
  const effectiveCategory: SetterTopCategory = problem.format === 'ESSAY' ? 'ESSAY' : 'MCQ';

  const normalizedStatements = normalizeStatementsMap(problem.statements);
  const normalizedEditorials = normalizeEditorialsMap(problem.editorials);
  const curStatement = normalizedStatements[editLang];
  const curEditorial = normalizedEditorials[editLang];
  const curHint = editLang === 'id' ? (problem.hint_id ?? '') : (problem.hint_en ?? '');

  // Active format_payload derived from current subsection state
  const activeFormatPayload: unknown =
    effectiveCategory === 'MCQ'
      ? questionFormat === 'sebab_akibat'
        ? sebabPayload
        : questionFormat === 'kompleks_1234'
          ? k1234Payload
          : questionFormat === 'kompleks_bs'
            ? kBsPayload
            : null
      : null;

  // Completeness checks tailored to each OSN subsection
  const hasAnyTitle = Boolean(normalizedStatements.id.title.trim() || normalizedStatements.en.title.trim());
  const hasRequiredStemOrSubtype = (() => {
    if (isLegacyRemovedFormat) return false;
    if (effectiveCategory === 'MCQ' && questionFormat === 'sebab_akibat') {
      const hasS = Boolean(sebabPayload.statement.id.trim() || sebabPayload.statement.en.trim());
      const hasR = Boolean(sebabPayload.reason.id.trim() || sebabPayload.reason.en.trim());
      return hasS && hasR;
    }
    if (effectiveCategory === 'MCQ' && questionFormat === 'kompleks_1234') {
      return k1234Payload.statements.every((s) => Boolean(s.id.trim() || s.en.trim()));
    }
    if (effectiveCategory === 'MCQ' && questionFormat === 'kompleks_bs') {
      return (
        kBsPayload.statements.length >= MIN_BS_STATEMENTS &&
        kBsPayload.statements.length <= MAX_BS_STATEMENTS &&
        kBsPayload.statements.every((s) => Boolean(s.id.trim() || s.en.trim()))
      );
    }
    return Boolean(normalizedStatements.id.body.trim() || normalizedStatements.en.body.trim());
  })();
  const hasAnyEditorial = Boolean(normalizedEditorials.id.trim() || normalizedEditorials.en.trim());
  const essayRubricCheck =
    effectiveCategory === 'ESSAY' && answerKey.format === 'ESSAY'
      ? validateEssayRubric(answerKey.criteria)
      : null;
  const essayRubricSumInvalid = Boolean(
    essayRubricCheck && (!essayRubricCheck.isSumExactly100 || essayRubricCheck.hasZeroOrNegativePoints)
  );
  const keyValidationErrors = isLegacyRemovedFormat
    ? [pick(uiLang, 'Ubah tipe soal ke MCQ atau ESSAY.', 'Convert problem type to MCQ or ESSAY.')]
    : validateAnswerKey(answerKey, questionFormat);
  const keyValid = keyValidationErrors.length === 0;
  const hasBothLangs = Boolean(
    normalizedStatements.id.title.trim() && normalizedStatements.en.title.trim()
  );

  const switchCategory = (nextCat: SetterTopCategory) => {
    const nextSub: QuestionFormat = nextCat === 'ESSAY' ? 'case_analysis' : 'standard';
    setProblem({ ...problem, format: nextCat, question_format: nextSub });
    setQuestionFormat(nextSub);
    setAnswerKey(defaultAnswerKey(nextCat, nextSub));
    setMcqRemovedNotice(false);
    setPreviewSelectedOpt(null);
    setPreviewBsChoices({});
  };

  const switchSubsection = (nextSub: QuestionFormat) => {
    setQuestionFormat(nextSub);
    setMcqRemovedNotice(false);
    setPreviewSelectedOpt(null);
    setPreviewBsChoices({});

    if (effectiveCategory === 'MCQ') {
      setProblem({ ...problem, format: 'MCQ', question_format: nextSub });
      if (nextSub === 'sebab_akibat') {
        const keepLetter =
          answerKey.format === 'MCQ'
            ? answerKey.correctOptionIds.filter((id) => /^[A-E]$/.test(id)).slice(0, 1)
            : [];
        setAnswerKey({
          format: 'MCQ',
          multiSelect: false,
          options: getSebabAkibatOptions(),
          correctOptionIds: keepLetter,
        });
      } else if (nextSub === 'kompleks_1234') {
        const keepLetter =
          answerKey.format === 'MCQ'
            ? answerKey.correctOptionIds.filter((id) => /^[A-E]$/.test(id)).slice(0, 1)
            : [];
        setAnswerKey({
          format: 'MCQ',
          multiSelect: false,
          options: getKompleks1234Options(),
          correctOptionIds: keepLetter,
        });
      } else if (nextSub === 'kompleks_bs') {
        const seq = resizeBsSequence(
          answerKey.format === 'MCQ' ? answerKey.bsSequence : undefined,
          kBsPayload.statements.length
        );
        setAnswerKey({
          format: 'MCQ',
          multiSelect: false,
          options: [],
          correctOptionIds: [seq],
          bsSequence: seq,
        });
      } else {
        // Switching to standard Pilihan Ganda
        const isComingFromCanonical =
          questionFormat === 'sebab_akibat' ||
          questionFormat === 'kompleks_1234' ||
          questionFormat === 'kompleks_bs';
        if (answerKey.format === 'MCQ' && !isComingFromCanonical && answerKey.options.length >= 2) {
          setAnswerKey(normalizeMcqOptions({ ...answerKey, bsSequence: undefined }));
        } else {
          setAnswerKey(defaultAnswerKey('MCQ', 'standard'));
        }
      }
    } else {
      const sub: 'case_analysis' | 'derivation' =
        nextSub === 'derivation' ? 'derivation' : 'case_analysis';
      setProblem({ ...problem, format: 'ESSAY', question_format: sub });
      setAnswerKey((prev) => {
        if (prev.format !== 'ESSAY') return defaultAnswerKey('ESSAY', sub);
        return {
          ...prev,
          criteria: getEssayRubricTemplate(sub),
        };
      });
    }
  };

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

  const currentBsChars =
    answerKey.format === 'MCQ'
      ? parseBsSequence(answerKey.bsSequence ?? answerKey.correctOptionIds[0], kBsPayload.statements.length) ??
        kBsPayload.statements.map(() => 'T' as const)
      : kBsPayload.statements.map(() => 'T' as const);

  const setBsRowAnswer = (rowIdx: number, val: 'T' | 'F') => {
    const nextChars = [...currentBsChars];
    nextChars[rowIdx] = val;
    const seq = serializeBsSequence(nextChars);
    setAnswerKey({
      format: 'MCQ',
      multiSelect: false,
      options: [],
      correctOptionIds: [seq],
      bsSequence: seq,
    });
  };

  const addBsRow = () => {
    if (kBsPayload.statements.length >= MAX_BS_STATEMENTS) return;
    const nextRows = [...kBsPayload.statements, { id: '', en: '' }];
    setKBsPayload({ statements: nextRows });
    const nextSeq = serializeBsSequence([...currentBsChars, 'T']);
    setAnswerKey({
      format: 'MCQ',
      multiSelect: false,
      options: [],
      correctOptionIds: [nextSeq],
      bsSequence: nextSeq,
    });
  };

  const removeBsRow = (idx: number) => {
    if (kBsPayload.statements.length <= MIN_BS_STATEMENTS) return;
    const nextRows = kBsPayload.statements.filter((_, i) => i !== idx);
    const nextChars = currentBsChars.filter((_, i) => i !== idx);
    const nextSeq = serializeBsSequence(nextChars);
    setKBsPayload({ statements: nextRows });
    setAnswerKey({
      format: 'MCQ',
      multiSelect: false,
      options: [],
      correctOptionIds: [nextSeq],
      bsSequence: nextSeq,
    });
  };

  const persist = async (targetStatus: ProblemStatus) => {
    if (!supabase || !problem) return;
    setSaveErr(null);
    setNotice(null);

    if (isLegacyRemovedFormat) {
      setSaveErr(
        pick(
          uiLang,
          'Format lama (Numeric / Journal) tidak lagi didukung di Setter Studio. Ubah tipe soal ke MCQ atau ESSAY terlebih dahulu.',
          'Legacy Numeric / Journal formats are retired in Setter Studio. Convert this problem to MCQ or ESSAY first.'
        )
      );
      return;
    }

    if (problem.rating < 400 || problem.rating > 3500) {
      setSaveErr(
        pick(uiLang, 'Rating soal harus berada di antara 400 dan 3500.', 'Problem rating must be between 400 and 3500.')
      );
      return;
    }

    const cleanStatements = normalizeStatementsMap(problem.statements);
    const cleanEditorials = normalizeEditorialsMap(problem.editorials);
    const cleanKey: AnswerKey = (() => {
      if (answerKey.format === 'MCQ') {
        if (questionFormat === 'sebab_akibat') {
          return {
            format: 'MCQ',
            multiSelect: false,
            options: getSebabAkibatOptions(),
            correctOptionIds: answerKey.correctOptionIds.slice(0, 1),
          };
        }
        if (questionFormat === 'kompleks_1234') {
          return {
            format: 'MCQ',
            multiSelect: false,
            options: getKompleks1234Options(),
            correctOptionIds: answerKey.correctOptionIds.slice(0, 1),
          };
        }
        if (questionFormat === 'kompleks_bs') {
          const seq = serializeBsSequence(currentBsChars);
          return {
            format: 'MCQ',
            multiSelect: false,
            options: [],
            correctOptionIds: [seq],
            bsSequence: seq,
          };
        }
        return normalizeMcqOptions({ ...answerKey, bsSequence: undefined });
      }
      return answerKey;
    })();

    if (targetStatus === 'published') {
      if (!hasRequiredStemOrSubtype) {
        if (questionFormat === 'sebab_akibat') {
          setSaveErr(
            pick(
              uiLang,
              'Isi Pernyataan dan Alasan (ID atau EN) sebelum menerbitkan soal Sebab-Akibat.',
              'Fill in both Statement and Reason (ID or EN) before publishing a Sebab-Akibat problem.'
            )
          );
        } else if (questionFormat === 'kompleks_1234') {
          setSaveErr(
            pick(
              uiLang,
              'Semua 4 pernyataan (1) sampai (4) wajib diisi sebelum menerbitkan soal Kompleks 1-2-3-4.',
              'All 4 numbered statements (1) through (4) are required before publishing.'
            )
          );
        } else if (questionFormat === 'kompleks_bs') {
          setSaveErr(
            pick(
              uiLang,
              'Semua baris pernyataan Benar-Salah (3 sampai 5 baris) wajib diisi sebelum menerbitkan.',
              'All True/False statement rows (3 to 5 rows) must have text before publishing.'
            )
          );
        } else {
          setSaveErr(pick(uiLang, 'Pernyataan soal (ID atau EN) wajib diisi.', 'Statement (ID or EN) is required.'));
        }
        return;
      }

      const hasEd = Boolean(cleanEditorials.id.trim() || cleanEditorials.en.trim());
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

      const keyErrs = validateAnswerKey(cleanKey, questionFormat);
      if (keyErrs.length > 0) {
        setSaveErr(keyErrs.join(' '));
        return;
      }
    }

    setSaving(true);
    const effectiveSource = isAdmin ? (problem.problem_source ?? 'community') : 'community';

    // 1. Persist secret answer key FIRST (syncs `problem_secrets.correct_option` via trigger)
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

    // 2. Save editorials + editorial diagram + essay model answers strictly into `problem_secrets`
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
      tags: [],
      format: effectiveCategory,
      osn_level: problem.osn_level || 'OSN-P',
      rating: problem.rating,
      points: problem.points && problem.points > 0 ? problem.points : 100,
      suggested_minutes:
        problem.suggested_minutes && problem.suggested_minutes > 0 ? problem.suggested_minutes : 5,
      source: problem.source?.trim() || null,
      statements: cleanStatements,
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
      numeric_tolerance: null,
      question_format: questionFormat,
      format_payload: activeFormatPayload,
    };

    let { error: pErr } = await supabase.from('problems').update(fullUpdate).eq('id', problem.id);

    // Graceful fallback if migration 011 columns haven't been applied yet
    if (pErr && /(question_format|format_payload)/i.test(pErr.message)) {
      const retryPre011 = await supabase
        .from('problems')
        .update({
          ...baseUpdate,
          diagram_config: edSaveRes.ok ? null : editorialDiagram,
          statement_diagram_config: statementDiagram,
          hint_id: problem.hint_id?.trim() || null,
          hint_en: problem.hint_en?.trim() || null,
        })
        .eq('id', problem.id);
      pErr = retryPre011.error;
    }

    setSaving(false);
    if (pErr) {
      setSaveErr(pErr.message);
      return;
    }

    setAnswerKey(cleanKey);
    setProblem((prev) =>
      prev
        ? {
            ...prev,
            format: effectiveCategory,
            question_format: questionFormat,
            format_payload: activeFormatPayload,
            status: targetStatus,
          }
        : prev
    );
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
  const isCanonicalMcq =
    effectiveCategory === 'MCQ' &&
    (questionFormat === 'sebab_akibat' || questionFormat === 'kompleks_1234');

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

          <div className="flex flex-col items-end gap-1.5">
            {essayRubricSumInvalid && (
              <p role="alert" className="text-xs font-medium text-wa">
                {pick(uiLang, 'Total poin rubrik harus tepat 100.', 'Rubric points must total exactly 100.')}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {problem.status === 'removed' && !isAdmin ? (
                <span className="mono text-xs font-medium text-wa">
                  {pick(uiLang, 'Dihapus (Moderasi Komunitas)', 'Removed (Community Moderation)')}
                </span>
              ) : problem.status === 'published' ? (
                <button
                  type="button"
                  onClick={() => void persist('published')}
                  disabled={saving || essayRubricSumInvalid}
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
                    disabled={saving || essayRubricSumInvalid}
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
            { ok: hasRequiredStemOrSubtype, label: pick(uiLang, 'Isi Soal', 'Question Body') },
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

      {isLegacyRemovedFormat && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-gold bg-gold/10 px-4 py-3 text-xs text-fg">
          <div>
            {pick(
              uiLang,
              `Soal ini menggunakan format lama (${problem.format}). Setter Studio sekarang menggunakan format standar (MCQ atau ESSAY).`,
              `This problem uses a retired format (${problem.format}). Setter Studio now uses standard categories (MCQ or ESSAY).`
            )}
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => switchCategory('MCQ')} className="btn-gold py-1.5 text-xs">
              {pick(uiLang, 'Ubah ke MCQ', 'Convert to MCQ')}
            </button>
            <button type="button" onClick={() => switchCategory('ESSAY')} className="btn-ghost py-1.5 text-xs">
              {pick(uiLang, 'Ubah ke ESSAY', 'Convert to ESSAY')}
            </button>
          </div>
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

          {/* Row 1 (3 equal columns): CODE | TYPE | RATING (600–2600) */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
                value={effectiveCategory}
                options={CATEGORY_OPTIONS}
                onChange={switchCategory}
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

          {/* Row 2: QUESTION FORMAT cards */}
          <div className="space-y-2">
            <label className="label">
              {pick(uiLang, 'Format Soal', 'Question Format')}
            </label>
            {effectiveCategory === 'MCQ' ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {MCQ_SUBSECTIONS.map((sub) => {
                  const active = questionFormat === sub.value;
                  return (
                    <button
                      key={sub.value}
                      type="button"
                      onClick={() => switchSubsection(sub.value)}
                      className={`rounded-[2px] border px-3 py-2.5 text-left transition-colors ${
                        active
                          ? 'border-gold bg-gold/10 text-fg'
                          : 'border-line bg-panel/40 text-muted hover:border-line-strong hover:text-fg'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold">
                          {uiLang === 'id' ? sub.labelId : sub.labelEn}
                        </span>
                        {active && (
                          <span className="mono text-[10px] uppercase tracking-wider text-gold">
                            {pick(uiLang, 'Aktif', 'Active')}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-subtle">
                        {uiLang === 'id' ? sub.hintId : sub.hintEn}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {ESSAY_SUBSECTIONS.map((sub) => {
                  const active = questionFormat === sub.value;
                  return (
                    <button
                      key={sub.value}
                      type="button"
                      onClick={() => switchSubsection(sub.value)}
                      className={`rounded-[2px] border px-3 py-2.5 text-left transition-colors ${
                        active
                          ? 'border-gold bg-gold/10 text-fg'
                          : 'border-line bg-panel/40 text-muted hover:border-line-strong hover:text-fg'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold">
                          {uiLang === 'id' ? sub.labelId : sub.labelEn}
                        </span>
                        {active && (
                          <span className="mono text-[10px] uppercase tracking-wider text-gold">
                            {pick(uiLang, 'Aktif', 'Active')}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-subtle">
                        {uiLang === 'id' ? sub.hintId : sub.hintEn}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Row 3 (2 equal columns): DOMAIN | SOURCE / ATTRIBUTION */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label">{t(uiLang, 'col_domain')}</label>
              <EditorialSelect
                value={problem.domain}
                options={domainOptions}
                onChange={(dom) => setProblem({ ...problem, domain: dom })}
              />
            </div>
            <div>
              <label className="label">{pick(uiLang, 'Sumber / Atribusi', 'Source / Attribution')}</label>
              <input
                type="text"
                value={problem.source ?? ''}
                onChange={(e) => setProblem({ ...problem, source: e.target.value })}
                placeholder={pick(uiLang, 'Orisinal / Buku Teks / Kompetisi', 'Original / Textbook / Competition')}
                className="input text-xs"
              />
            </div>
          </div>

          {/* Bilingual Problem Content, Structured OSN Fields & Editorial */}
          <div className="space-y-4 border-t border-line pt-5">
            <div className="flex items-center justify-between border-b border-line">
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setEditLangOverridden(true);
                    setEditLang('id');
                    if (!previewLangOverridden) setPreviewLang('id');
                  }}
                  className={`tab ${editLang === 'id' ? 'tab-active' : ''}`}
                >
                  Bahasa Indonesia
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditLangOverridden(true);
                    setEditLang('en');
                    if (!previewLangOverridden) setPreviewLang('en');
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
                  editLang,
                  'Contoh: Dampak Pajak Spesifik terhadap Kesejahteraan Pasar',
                  'e.g., Welfare Impact of a Per-Unit Excise Tax'
                )}
                className="input"
              />
            </div>

            {/* Stem / Statement Editor */}
            <div>
              <label className="label">
                {effectiveCategory === 'MCQ' && questionFormat === 'sebab_akibat'
                  ? pick(uiLang, 'Pengantar / Konteks Singkat (Opsional)', 'Lead-in Context (Optional)')
                  : effectiveCategory === 'MCQ' && questionFormat === 'kompleks_1234'
                    ? pick(uiLang, 'Kalimat Pengantar Soal (Opsional)', 'Lead-in Prompt (Optional)')
                    : effectiveCategory === 'MCQ' && questionFormat === 'kompleks_bs'
                      ? pick(uiLang, 'Skenario / Pengantar Tabel (Opsional)', 'Scenario Stem (Optional)')
                      : pick(uiLang, 'Pernyataan Soal', 'Problem Statement')}
              </label>
              <VisualAuthoringToolbar
                value={curStatement.body}
                onChange={(nextVal) => updateStatement({ body: nextVal })}
                textareaRef={statementTextareaRef}
                uiLang={uiLang}
                contentLang={editLang}
                supabase={supabase}
                userId={user?.id}
              />
              <textarea
                ref={statementTextareaRef}
                rows={
                  effectiveCategory === 'MCQ' &&
                  (questionFormat === 'sebab_akibat' ||
                    questionFormat === 'kompleks_1234' ||
                    questionFormat === 'kompleks_bs')
                    ? 3
                    : 7
                }
                value={curStatement.body}
                onChange={(e) => updateStatement({ body: e.target.value })}
                placeholder={
                  effectiveCategory === 'MCQ' && questionFormat === 'kompleks_1234'
                    ? pick(
                        editLang,
                        'Contoh: Manakah di antara pernyataan berikut yang benar mengenai pasar monopoli?',
                        'e.g., Which of the following statements about a monopoly market are correct?'
                      )
                    : effectiveCategory === 'MCQ' && questionFormat === 'kompleks_bs'
                      ? pick(
                          editLang,
                          'Contoh: Bank sentral menaikkan suku bunga acuan sebesar 50 bps. Tentukan Benar atau Salah untuk setiap pernyataan berikut.',
                          'e.g., The central bank raises its policy rate by 50 bps. Determine whether each statement below is True or False.'
                        )
                      : pick(
                          editLang,
                          'Tulis soal dengan teks biasa atau gunakan tombol toolbar di atas untuk rumus, tabel, matriks 2x2, atau gambar…',
                          'Write clearly in plain text or use the toolbar above for formulas, tables, 2x2 matrices, or figures…'
                        )
                }
                className="input text-base leading-relaxed md:text-sm"
              />
            </div>

            {/* Structured Input: SEBAB-AKIBAT (Pernyataan + SEBAB + Alasan) */}
            {effectiveCategory === 'MCQ' && questionFormat === 'sebab_akibat' && (
              <div className="space-y-3 rounded-[2px] border border-line bg-panel/30 p-4">
                <div>
                  <label className="label">
                    {pick(uiLang, `Pernyataan (${editLang.toUpperCase()})`, `Statement (${editLang.toUpperCase()})`)}
                  </label>
                  <VisualAuthoringToolbar
                    value={sebabPayload.statement[editLang]}
                    onChange={(nextVal) =>
                      setSebabPayload((prev) => ({
                        ...prev,
                        statement: { ...prev.statement, [editLang]: nextVal },
                      }))
                    }
                    textareaRef={sebabStmtRef}
                    uiLang={uiLang}
                    contentLang={editLang}
                    supabase={supabase}
                    userId={user?.id}
                  />
                  <textarea
                    ref={sebabStmtRef}
                    rows={3}
                    value={sebabPayload.statement[editLang]}
                    onChange={(e) =>
                      setSebabPayload((prev) => ({
                        ...prev,
                        statement: { ...prev.statement, [editLang]: e.target.value },
                      }))
                    }
                    placeholder={pick(
                      editLang,
                      'Tulis pernyataan utama di sini…',
                      'Write the main statement here…'
                    )}
                    className="input text-base leading-relaxed md:text-sm"
                  />
                </div>

                <div className="flex items-center gap-3 py-1" role="separator">
                  <div className="h-[1px] flex-1 bg-line-strong" />
                  <span className="mono text-[11px] font-semibold uppercase tracking-[0.22em] text-gold">
                    {editLang === 'id' ? 'SEBAB' : 'BECAUSE'}
                  </span>
                  <div className="h-[1px] flex-1 bg-line-strong" />
                </div>

                <div>
                  <label className="label">
                    {pick(uiLang, `Alasan (${editLang.toUpperCase()})`, `Reason (${editLang.toUpperCase()})`)}
                  </label>
                  <VisualAuthoringToolbar
                    value={sebabPayload.reason[editLang]}
                    onChange={(nextVal) =>
                      setSebabPayload((prev) => ({
                        ...prev,
                        reason: { ...prev.reason, [editLang]: nextVal },
                      }))
                    }
                    textareaRef={sebabReasonRef}
                    uiLang={uiLang}
                    contentLang={editLang}
                    supabase={supabase}
                    userId={user?.id}
                  />
                  <textarea
                    ref={sebabReasonRef}
                    rows={3}
                    value={sebabPayload.reason[editLang]}
                    onChange={(e) =>
                      setSebabPayload((prev) => ({
                        ...prev,
                        reason: { ...prev.reason, [editLang]: e.target.value },
                      }))
                    }
                    placeholder={pick(
                      editLang,
                      'Tulis alasan yang mendukung atau tidak mendukung pernyataan di atas…',
                      'Write the proposed reason here…'
                    )}
                    className="input text-base leading-relaxed md:text-sm"
                  />
                </div>
              </div>
            )}

            {/* Structured Input: KOMPLEKS 1-2-3-4 (Four Numbered Statements) */}
            {effectiveCategory === 'MCQ' && questionFormat === 'kompleks_1234' && (
              <div className="space-y-2.5 rounded-[2px] border border-line bg-panel/30 p-4">
                <div className="eyebrow text-fg">
                  {pick(
                    uiLang,
                    `Pernyataan (1) sampai (4) · ${editLang.toUpperCase()}`,
                    `Statements (1) through (4) · ${editLang.toUpperCase()}`
                  )}
                </div>
                {k1234Payload.statements.map((st, idx) => (
                  <div key={idx} className="flex items-start gap-2.5">
                    <span className="mono mt-2 inline-flex h-6 w-8 shrink-0 items-center justify-center rounded-[2px] border border-line bg-panel text-xs font-semibold text-gold">
                      ({idx + 1})
                    </span>
                    <input
                      type="text"
                      value={st[editLang]}
                      onChange={(e) => {
                        const val = e.target.value;
                        setK1234Payload((prev) => {
                          const next = [...prev.statements] as Kompleks1234Payload['statements'];
                          next[idx] = { ...next[idx], [editLang]: val };
                          return { statements: next };
                        });
                      }}
                      placeholder={pick(
                        editLang,
                        `Tulis pernyataan (${idx + 1})…`,
                        `Enter statement (${idx + 1})…`
                      )}
                      className="input text-xs"
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Optional Hint for Unrated Practice */}
            <div>
              <label className="label">
                {pick(
                  uiLang,
                  `Petunjuk Opsional (${editLang.toUpperCase()})`,
                  `Optional Practice Hint (${editLang.toUpperCase()})`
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
                  editLang,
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
                contentLang={editLang}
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
                  editLang,
                  'Jelaskan langkah analitis dan intuisi ekonomi di balik jawaban yang benar…',
                  'Explain the analytical derivation and economic intuition behind the official answer…'
                )}
                className="input text-base leading-relaxed md:text-sm"
              />
            </div>
          </div>

          {/* Format-Specific Answer Key Builder */}
          {!isLegacyRemovedFormat && (
            <div className="space-y-3 border-t border-line pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-serif text-base font-medium text-fg">
                  {pick(uiLang, 'Kunci Jawaban', 'Answer Key')}{' '}
                  <span className="mono text-xs text-gold">
                    ({questionFormatLabel(questionFormat, effectiveCategory, uiLang)})
                  </span>
                </h2>
                {!keyValid && (
                  <span className="text-[11px] font-medium text-wa">
                    {keyValidationErrors[0]}
                  </span>
                )}
              </div>

              {/* 1. Standard Pilihan Ganda (A-F editable) */}
              {answerKey.format === 'MCQ' && questionFormat === 'standard' && (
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

              {/* 2. Canonical OSN Auto-Filled Options (Sebab-Akibat & Kompleks 1-2-3-4) */}
              {answerKey.format === 'MCQ' && isCanonicalMcq && (
                <div className="space-y-2">
                  <p className="text-xs text-muted">
                    {pick(
                      uiLang,
                      'Opsi A sampai E terisi otomatis dalam Bahasa Indonesia dan English. Pilih huruf kunci jawaban yang benar.',
                      'Standard options A through E are auto-filled in both Indonesian and English. Select the single correct letter below.'
                    )}
                  </p>
                  {answerKey.options.map((opt) => {
                    const correct = answerKey.correctOptionIds.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setAnswerKey({ ...answerKey, correctOptionIds: [opt.id] })}
                        className={`flex w-full items-start gap-3 rounded-[2px] border p-3 text-left transition-colors ${
                          correct
                            ? 'border-gold border-l-2 bg-gold/10 text-fg'
                            : 'border-line bg-panel/40 text-muted hover:border-line-strong hover:text-fg'
                        }`}
                      >
                        <span
                          className={`mono mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border text-xs font-semibold ${
                            correct
                              ? 'border-gold bg-gold text-[#141A10]'
                              : 'border-line-strong text-muted'
                          }`}
                        >
                          {opt.id}
                        </span>
                        <span className="text-xs leading-relaxed">
                          {editLang === 'id' ? opt.labelId : opt.labelEn}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* 3. Kompleks Benar-Salah (3 to 5 Statement Rows + True/False Toggles) */}
              {answerKey.format === 'MCQ' && questionFormat === 'kompleks_bs' && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                    <span>
                      {pick(
                        uiLang,
                        'Tambahkan 3 sampai 5 pernyataan lalu tetapkan kunci Benar atau Salah di kanan.',
                        'Enter 3 to 5 statements and toggle True or False on the right to set the answer key.'
                      )}
                    </span>
                    <span className="mono text-[11px] font-semibold text-gold">
                      {pick(uiLang, 'Urutan Kunci:', 'Key Sequence:')} {serializeBsSequence(currentBsChars)}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {kBsPayload.statements.map((row, idx) => {
                      const val = currentBsChars[idx] ?? 'T';
                      const canRemove = kBsPayload.statements.length > MIN_BS_STATEMENTS;
                      return (
                        <div
                          key={idx}
                          className="flex flex-wrap items-center gap-2 rounded-[2px] border border-line bg-panel/40 p-2.5 sm:flex-nowrap"
                        >
                          <span className="mono inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border border-line bg-canvas text-xs font-semibold text-gold">
                            {idx + 1}
                          </span>
                          <input
                            type="text"
                            value={row[editLang]}
                            onChange={(e) => {
                              const text = e.target.value;
                              setKBsPayload((prev) => ({
                                statements: prev.statements.map((s, i) =>
                                  i === idx ? { ...s, [editLang]: text } : s
                                ),
                              }));
                            }}
                            placeholder={pick(
                              uiLang,
                              `Pernyataan ${idx + 1} (${editLang.toUpperCase()})…`,
                              `Statement ${idx + 1} (${editLang.toUpperCase()})…`
                            )}
                            className="input min-w-0 flex-1 py-1.5 text-xs"
                          />

                          <div className="inline-flex shrink-0 items-center rounded-[2px] border border-line">
                            <button
                              type="button"
                              aria-pressed={val === 'T'}
                              onClick={() => setBsRowAnswer(idx, 'T')}
                              className={`px-2.5 py-1 text-xs font-medium transition-colors ${
                                val === 'T'
                                  ? 'bg-gold font-semibold text-[#141A10]'
                                  : 'text-muted hover:text-fg'
                              }`}
                            >
                              {pick(uiLang, 'Benar', 'True')}
                            </button>
                            <button
                              type="button"
                              aria-pressed={val === 'F'}
                              onClick={() => setBsRowAnswer(idx, 'F')}
                              className={`border-l border-line px-2.5 py-1 text-xs font-medium transition-colors ${
                                val === 'F'
                                  ? 'bg-gold font-semibold text-[#141A10]'
                                  : 'text-muted hover:text-fg'
                              }`}
                            >
                              {pick(uiLang, 'Salah', 'False')}
                            </button>
                          </div>

                          {canRemove && (
                            <button
                              type="button"
                              onClick={() => removeBsRow(idx)}
                              title={pick(uiLang, 'Hapus pernyataan', 'Remove statement')}
                              aria-label={`Remove statement ${idx + 1}`}
                              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-wa/60 hover:text-wa"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {kBsPayload.statements.length < MAX_BS_STATEMENTS && (
                    <button
                      type="button"
                      onClick={addBsRow}
                      className="btn-ghost py-1.5 text-xs"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{pick(uiLang, 'Tambah Pernyataan', 'Add Statement')}</span>
                    </button>
                  )}
                </div>
              )}

              {/* 4. Essay Structured Rubric */}
              {answerKey.format === 'ESSAY' && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                    <span>
                      {pick(
                        uiLang,
                        'Rubrik penilaian terstruktur untuk audit mandiri dan ulasan sejawat.',
                        'Structured marking rubric for self-audit and peer review.'
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAnswerKey({
                          ...answerKey,
                          criteria: getEssayRubricTemplate(
                            questionFormat === 'derivation' ? 'derivation' : 'case_analysis'
                          ),
                        })
                      }
                      className="text-[11px] font-medium text-gold hover:underline"
                    >
                      {pick(uiLang, 'Muat Ulang Template Rubrik', 'Reset Rubric Template')}
                    </button>
                  </div>

                  {answerKey.criteria.map((c, idx) => (
                    <div key={c.id} className="grid grid-cols-1 gap-2 rounded-[2px] border border-line p-2.5 sm:grid-cols-12">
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
                        placeholder={pick(editLang, 'Judul kriteria', 'Criterion title')}
                        className="input text-xs sm:col-span-8"
                      />
                      <div className="flex items-center gap-1.5 sm:col-span-4">
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={c.maxPoints}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            const next = answerKey.criteria.map((cr, i) =>
                              i === idx ? { ...cr, maxPoints: val } : cr
                            );
                            setAnswerKey({ ...answerKey, criteria: next });
                          }}
                          aria-label={pick(uiLang, `Poin kriteria ${idx + 1}`, `Criterion ${idx + 1} points`)}
                          className={`input mono flex-1 text-right text-xs ${
                            c.maxPoints < 1 ? 'border-wa text-wa' : ''
                          }`}
                        />
                        {answerKey.criteria.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setAnswerKey({
                                ...answerKey,
                                criteria: answerKey.criteria.filter((_, i) => i !== idx),
                              })
                            }
                            aria-label={pick(uiLang, 'Hapus kriteria', 'Remove criterion')}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-wa/60 hover:text-wa"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                          </button>
                        )}
                      </div>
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
                        placeholder={pick(editLang, 'Panduan penilaian', 'Scoring guidance')}
                        className="input text-xs sm:col-span-12"
                      />
                    </div>
                  ))}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setAnswerKey({
                          ...answerKey,
                          criteria: [
                            ...answerKey.criteria,
                            {
                              id: `c${Date.now().toString(36)}`,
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

                    <span
                      className={`mono tabular-nums text-xs font-semibold ${
                        essayRubricCheck?.isSumExactly100 && !essayRubricCheck.hasZeroOrNegativePoints
                          ? 'text-ac'
                          : 'text-wa'
                      }`}
                    >
                      {pick(
                        uiLang,
                        `Total: ${essayRubricCheck?.totalPoints ?? 0} / 100 poin`,
                        `Total: ${essayRubricCheck?.totalPoints ?? 0} / 100 pts`
                      )}
                    </span>
                  </div>

                  {essayRubricSumInvalid && (
                    <p role="alert" className="border-l-2 border-wa bg-wa/10 px-3 py-2 text-xs font-medium text-wa">
                      {pick(uiLang, 'Total poin rubrik harus tepat 100.', 'Rubric points must total exactly 100.')}
                    </p>
                  )}

                  {/* Collapsible Model Answer (Collapsed by Default to Keep Initial Height Compact) */}
                  <div className="border-t border-line/70 pt-3">
                    <button
                      type="button"
                      aria-expanded={modelAnswerOpen}
                      onClick={() => setModelAnswerOpen((v) => !v)}
                      className="flex w-full items-center justify-between gap-3 text-left"
                    >
                      <span className="font-serif text-sm font-medium text-fg">
                        {pick(uiLang, 'Jawaban Model', 'Model Answer')}
                      </span>
                      <span className="inline-flex items-center gap-2 text-[11px] text-subtle">
                        <span>{pick(uiLang, 'Opsional', 'Optional')}</span>
                        <ChevronDown
                          className={`h-4 w-4 text-muted transition-transform ${modelAnswerOpen ? 'rotate-180' : ''}`}
                        />
                      </span>
                    </button>
                    {modelAnswerOpen && (
                      <div className="mt-2.5">
                        <textarea
                          rows={4}
                          value={editLang === 'id' ? answerKey.modelAnswerId : answerKey.modelAnswerEn}
                          onChange={(e) =>
                            setAnswerKey({
                              ...answerKey,
                              [editLang === 'id' ? 'modelAnswerId' : 'modelAnswerEn']: e.target.value,
                            })
                          }
                          placeholder={pick(
                            editLang,
                            'Tulis contoh jawaban ideal untuk pembanding saat audit mandiri…',
                            'Write a model response for self-audit comparison…'
                          )}
                          className="input text-base md:text-xs"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 8 OSN Diagrams — Collapsed by Default With Right-Aligned Optional Labels */}
          <div className="space-y-4 border-t border-line pt-5">
            <div>
              <button
                type="button"
                aria-expanded={stmtDiagramOpen}
                onClick={() => setStmtDiagramOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-3 text-left"
              >
                <span className="inline-flex items-center gap-2 font-serif text-sm font-medium text-fg">
                  <LineChart className="h-4 w-4 text-gold" strokeWidth={1.5} />
                  <span>
                    {pick(
                      uiLang,
                      'Gambar Kurva Soal',
                      'Statement Exam Figure'
                    )}
                  </span>
                </span>
                <span className="inline-flex items-center gap-2 text-[11px] text-subtle">
                  <span>{pick(uiLang, 'Opsional', 'Optional')}</span>
                  <ChevronDown
                    className={`h-4 w-4 text-muted transition-transform ${stmtDiagramOpen ? 'rotate-180' : ''}`}
                  />
                </span>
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
                aria-expanded={edDiagramOpen}
                onClick={() => setEdDiagramOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-3 text-left"
              >
                <span className="inline-flex items-center gap-2 font-serif text-sm font-medium text-fg">
                  <LineChart className="h-4 w-4 text-ac" strokeWidth={1.5} />
                  <span>
                    {pick(
                      uiLang,
                      'Simulator Kurva Pembahasan',
                      'Editorial Interactive Simulator'
                    )}
                  </span>
                </span>
                <span className="inline-flex items-center gap-2 text-[11px] text-subtle">
                  <span>{pick(uiLang, 'Opsional', 'Optional')}</span>
                  <ChevronDown
                    className={`h-4 w-4 text-muted transition-transform ${edDiagramOpen ? 'rotate-180' : ''}`}
                  />
                </span>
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

          {/* Bottom Submit Row With Inline Essay Rubric Validation Above */}
          {!(problem.status === 'removed' && !isAdmin) && (
            <div className="space-y-2 border-t border-line pt-5">
              {essayRubricSumInvalid && (
                <p role="alert" className="text-xs font-medium text-wa">
                  {pick(uiLang, 'Total poin rubrik harus tepat 100.', 'Rubric points must total exactly 100.')}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2">
                {problem.status === 'published' ? (
                  <button
                    type="button"
                    onClick={() => void persist('published')}
                    disabled={saving || essayRubricSumInvalid}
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
                      disabled={saving || essayRubricSumInvalid}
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
          )}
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
                  onClick={() => {
                    setPreviewLangOverridden(true);
                    setPreviewLang('id');
                  }}
                  className={previewLang === 'id' ? 'font-semibold text-gold underline' : 'hover:text-fg'}
                >
                  ID
                </button>
                <span className="text-subtle">|</span>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewLangOverridden(true);
                    setPreviewLang('en');
                  }}
                  className={previewLang === 'en' ? 'font-semibold text-gold underline' : 'hover:text-fg'}
                >
                  EN
                </button>
              </div>
            </div>

            {previewTab === 'problem' ? (
              <div className="space-y-4">
                <div className="border-b border-line pb-3">
                  <div className="mono flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] uppercase tracking-[0.1em] text-subtle">
                    <span className={(problem.problem_source ?? 'community') === 'official' ? 'text-gold' : 'text-muted'}>
                      {(problem.problem_source ?? 'community') === 'official' ? 'Official' : 'Community'}
                    </span>
                    <span>·</span>
                    <span className="text-fg">{problem.code}</span>
                    <span>·</span>
                    <span>{domainLabel(previewLang, problem.domain)}</span>
                    {archiveFormatMicroLabel(effectiveCategory, questionFormat) && (
                      <>
                        <span>·</span>
                        <span className="text-gold">
                          {archiveFormatMicroLabel(effectiveCategory, questionFormat)}
                        </span>
                      </>
                    )}
                    <span>·</span>
                    <span className="tabular-nums">Rating {problem.rating}</span>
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

                {/* Statement Body (lead-in stem for structured OSN formats, or full statement) */}
                {(previewBody ||
                  (questionFormat !== 'sebab_akibat' &&
                    questionFormat !== 'kompleks_1234' &&
                    questionFormat !== 'kompleks_bs')) && (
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
                )}

                {/* Authentic OSN Statement Block (Sebab-Akibat / Kompleks 1-2-3-4) */}
                <OsnStatementBlock
                  problemFormat={effectiveCategory}
                  questionFormat={questionFormat}
                  formatPayload={activeFormatPayload}
                  statementLang={previewLang}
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

                {/* Interactive Preview: Standard / Sebab-Akibat / Kompleks 1-2-3-4 */}
                {answerKey.format === 'MCQ' && questionFormat !== 'kompleks_bs' && (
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
                            <MarkdownMath content={label} className="text-xs [&>p]:mb-0" />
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

                {/* Interactive Preview: Kompleks Benar-Salah Table */}
                {answerKey.format === 'MCQ' && questionFormat === 'kompleks_bs' && (
                  <div className="overflow-x-auto rounded-[2px] border border-line">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-line bg-panel/60 text-left">
                          <th className="mono w-8 px-2.5 py-2 text-[10px] text-subtle">#</th>
                          <th className="px-2.5 py-2 text-[10px] uppercase tracking-wider text-subtle">
                            {pick(previewLang, 'Pernyataan', 'Statement')}
                          </th>
                          <th className="px-2.5 py-2 text-right text-[10px] uppercase tracking-wider text-subtle">
                            {pick(previewLang, 'Benar / Salah', 'True / False')}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line/70">
                        {kBsPayload.statements.map((row, idx) => {
                          const text = resolveBilingualPair(row.id, row.en, previewLang, '…');
                          const picked = previewBsChoices[idx];
                          const keyVal = currentBsChars[idx] ?? 'T';
                          return (
                            <tr key={idx}>
                              <td className="mono px-2.5 py-2.5 align-top text-subtle">{idx + 1}</td>
                              <td className="px-2.5 py-2.5 align-top">
                                <MarkdownMath content={text} className="text-xs [&>p]:mb-0" />
                                <div className="mono mt-1 text-[10px] text-ac">
                                  Key: {keyVal === 'T' ? pick(previewLang, 'Benar', 'True') : pick(previewLang, 'Salah', 'False')}
                                </div>
                              </td>
                              <td className="px-2.5 py-2.5 align-top text-right">
                                <div className="inline-flex rounded-[2px] border border-line">
                                  <button
                                    type="button"
                                    onClick={() => setPreviewBsChoices((p) => ({ ...p, [idx]: 'T' }))}
                                    className={`px-2 py-1 text-[11px] ${
                                      picked === 'T'
                                        ? 'bg-gold font-semibold text-[#141A10]'
                                        : 'text-muted hover:text-fg'
                                    }`}
                                  >
                                    {pick(previewLang, 'Benar', 'True')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPreviewBsChoices((p) => ({ ...p, [idx]: 'F' }))}
                                    className={`border-l border-line px-2 py-1 text-[11px] ${
                                      picked === 'F'
                                        ? 'bg-gold font-semibold text-[#141A10]'
                                        : 'text-muted hover:text-fg'
                                    }`}
                                  >
                                    {pick(previewLang, 'Salah', 'False')}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Preview: Essay Rubric Summary */}
                {answerKey.format === 'ESSAY' && (
                  <div className="space-y-2 border-t border-line pt-3">
                    <div className="eyebrow">
                      {pick(previewLang, 'RUBRIK PENILAIAN', 'SCORING RUBRIC')}
                    </div>
                    <div className="divide-y divide-line/60 border-y border-line text-xs">
                      {answerKey.criteria.map((c) => (
                        <div key={c.id} className="flex items-baseline justify-between gap-3 py-2">
                          <div>
                            <div className="font-medium text-fg">
                              {resolveBilingualPair(c.titleId, c.titleEn, previewLang, c.id)}
                            </div>
                            <div className="text-[11px] text-muted">
                              {resolveBilingualPair(c.guidanceId, c.guidanceEn, previewLang, '')}
                            </div>
                          </div>
                          <span className="mono shrink-0 text-[11px] font-semibold text-gold">
                            {c.maxPoints} pts
                          </span>
                        </div>
                      ))}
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
