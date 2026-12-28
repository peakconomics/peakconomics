'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  LineChart,
  Lock,
  Plus,
  RotateCcw,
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
  t,
} from '@/lib/i18n/dictionary';
import { isMissingOrCodePlaceholder, sanitizeProblemTitlePair } from '@/lib/localize';
import { defaultAnswerKey, derivePublicSpec, validateAnswerKey, validateEssayRubric } from '@/lib/problemSpec';
import {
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
  createEssayPartId,
  normalizeEssayPartKeys,
  normalizeEssayParts,
  validateEssaySubQuestions,
  type EssaySubQuestionKey,
  type EssaySubQuestionPublic,
} from '@/lib/essay-types';
import {
  clearLocalDraft,
  EDITOR_DRAFT_DEBOUNCE_MS,
  getSetterDraftKey,
  readLocalDraft,
  writeLocalDraft,
} from '@/lib/editor-draft';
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
  isOfficialProblem,
  normalizeProblemRow,
  SAFE_PROBLEM_COLUMNS,
  SAFE_PROBLEM_COLUMNS_LEGACY,
} from '@/lib/problems-api';
import {
  normalizeDiagramConfig,
  type AnyDiagramConfig,
} from '@/lib/universal-graph';
import { cloneProblemAsDraft } from '@/lib/clone-problem-draft';
import { invalidateCachePrefix } from '@/lib/client-cache';
import {
  computeDroppedMediaPaths,
  extractProblemMediaPaths,
  requestOrphanMediaCleanup,
} from '@/lib/image-upload';
import { PROBLEM_REVIEW_COLUMNS } from '@/lib/supabase/columns';
import type {
  AnswerKey,
  DailyAuthorQuota,
  EconomicsDomain,
  Problem,
  ProblemReview,
  ProblemStatus,
  QuestionFormat,
  UiLanguage,
} from '@/lib/types';
import { Container, ErrorNote, Loading, LoginPrompt, Panel } from '@/components/ui/Primitives';
import { EditorialSelect, type EditorialSelectOption } from '@/components/ui/EditorialSelect';
import { MathWarningBanner, RichTextToolbar } from '@/components/editor/RichTextToolbar';
import { QuestionFormatSelector } from '@/components/editor/QuestionFormatSelector';
import {
  BilingualCompletenessBar,
  buildCompletenessChecks,
} from '@/components/editor/BilingualCompletenessBar';
import { EssaySubQuestionsEditor } from '@/components/editor/EssaySubQuestionsEditor';
import { PreviewScrollRail } from '@/components/editor/PreviewScrollRail';
import { ProblemLivePreview } from '@/components/editor/ProblemLivePreview';

const DiagramConfigEditor = dynamic(
  () => import('@/components/setter/DiagramConfigEditor').then((m) => m.DiagramConfigEditor),
  {
    ssr: false,
    loading: () => (
      <div className="h-32 rounded-[2px] border border-line bg-panel/40" />
    ),
  }
);

type SetterTopCategory = 'MCQ' | 'ESSAY';

interface SetterDraftSnapshot {
  problem: Partial<Problem>;
  questionFormat: QuestionFormat;
  sebabPayload: SebabAkibatPayload;
  k1234Payload: Kompleks1234Payload;
  kBsPayload: KompleksBsPayload;
  essayParts: EssaySubQuestionPublic[];
  essayPartKeys: EssaySubQuestionKey[];
  answerKey: AnswerKey;
  statementDiagram: AnyDiagramConfig | null;
  editorialDiagram: AnyDiagramConfig | null;
}

function createInitialEssayParts(): {
  parts: EssaySubQuestionPublic[];
  keys: EssaySubQuestionKey[];
} {
  const id = createEssayPartId();
  return {
    parts: [{ id, label: 'a', prompt_id: '', prompt_en: '', max_points: 100 }],
    keys: [{ part_id: id, label: 'a', key_points_id: '', key_points_en: '' }],
  };
}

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
  const [essayParts, setEssayParts] = useState<EssaySubQuestionPublic[]>([]);
  const [essayPartKeys, setEssayPartKeys] = useState<EssaySubQuestionKey[]>([]);
  const [hasLegacyModelAnswer, setHasLegacyModelAnswer] = useState(false);

  const [answerKey, setAnswerKey] = useState<AnswerKey>(() => defaultAnswerKey('MCQ', 'standard'));
  const [statementDiagram, setStatementDiagram] = useState<AnyDiagramConfig | null>(null);
  const [editorialDiagram, setEditorialDiagram] = useState<AnyDiagramConfig | null>(null);
  const [cloningDraft, setCloningDraft] = useState(false);
  const [stmtDiagramOpen, setStmtDiagramOpen] = useState(false);
  const [edDiagramOpen, setEdDiagramOpen] = useState(false);
  const [reviews, setReviews] = useState<ProblemReview[]>([]);
  const [editLang, setEditLang] = useState<UiLanguage>(uiLang);
  const [previewLang, setPreviewLang] = useState<UiLanguage>(uiLang);
  const [editLangOverridden, setEditLangOverridden] = useState(false);
  const [previewLangOverridden, setPreviewLangOverridden] = useState(false);
  const [showEditorialPreview, setShowEditorialPreview] = useState(false);
  const [previewPaneTab, setPreviewPaneTab] = useState<'preview' | 'editorial'>('preview');
  const [mobilePane, setMobilePane] = useState<'editor' | 'preview'>('editor');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [mcqRemovedNotice, setMcqRemovedNotice] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [adminConfirmLockedEdit, setAdminConfirmLockedEdit] = useState(false);
  const [adminAuditReason, setAdminAuditReason] = useState('');
  const [authorQuota, setAuthorQuota] = useState<DailyAuthorQuota | null>(null);

  const serverBaselineRef = useRef<SetterDraftSnapshot | null>(null);
  const hydratedRef = useRef(false);
  const trackedMediaPathsRef = useRef<Set<string>>(new Set());
  const trackUploadedMedia = useCallback((path: string) => {
    trackedMediaPathsRef.current.add(path);
  }, []);

  const draftKey = useMemo(
    () => (user?.id ? getSetterDraftKey(user.id, params.id) : ''),
    [user?.id, params.id]
  );

  // Sync content tab and preview locale to the global ID/EN switcher unless locally overridden
  useEffect(() => {
    if (!editLangOverridden) setEditLang(uiLang);
    if (!previewLangOverridden) setPreviewLang(uiLang);
  }, [uiLang, editLangOverridden, previewLangOverridden]);

  const statementTextareaRef = useRef<HTMLTextAreaElement>(null);
  const sebabStmtRef = useRef<HTMLTextAreaElement>(null);
  const sebabReasonRef = useRef<HTMLTextAreaElement>(null);
  const editorialTextareaRef = useRef<HTMLTextAreaElement>(null);
  const previewScrollRef = useRef<HTMLDivElement>(null);

  const scrollPreviewToAnchor = useCallback((anchorId: string) => {
    const container = previewScrollRef.current;
    if (!container) return;
    const target = container.querySelector<HTMLElement>(`#${anchorId}`);
    if (!target) return;
    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const nextTop = container.scrollTop + (targetRect.top - containerRect.top) - 12;
    container.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
  }, []);

  const domainOptions = useMemo<EditorialSelectOption<EconomicsDomain>[]>(
    () => ALL_DOMAINS.map((d) => ({ value: d, label: domainLabel(uiLang, d) })),
    [uiLang]
  );

  useEffect(() => {
    if (!supabase || !user) return;
    let active = true;
    hydratedRef.current = false;
    setDraftRestored(false);

    (async () => {
      setLoading(true);
      setLoadErr(null);
      let pRes = await supabase
        .from('problems_public')
        .select(SAFE_PROBLEM_COLUMNS)
        .eq('id', params.id)
        .maybeSingle();
      if (pRes.error && /problems_public|essay_parts|is_official/i.test(pRes.error.message)) {
        pRes = await supabase
          .from('problems')
          .select(SAFE_PROBLEM_COLUMNS)
          .eq('id', params.id)
          .maybeSingle();
        if (pRes.error && /essay_parts|is_official/i.test(pRes.error.message)) {
          pRes = await supabase
            .from('problems')
            .select(SAFE_PROBLEM_COLUMNS_LEGACY)
            .eq('id', params.id)
            .maybeSingle();
        }
      }
      const [kRes, rRes, edRes, lockPayload, quotaPayload] = await Promise.all([
        supabase.from('problem_keys').select('answer_key').eq('problem_id', params.id).maybeSingle(),
        supabase
          .from('problem_reviews')
          .select(PROBLEM_REVIEW_COLUMNS)
          .eq('problem_id', params.id)
          .order('created_at', { ascending: false }),
        fetchProblemEditorial(supabase, params.id),
        fetch(`/api/problems/${params.id}`, { method: 'GET' })
          .then((res) => (res.ok ? res.json() : null))
          .catch(() => null) as Promise<{ is_locked?: boolean } | null>,
        !isAdmin
          ? (fetch('/api/problems', { method: 'GET' })
              .then((res) => (res.ok ? res.json() : null))
              .catch(() => null) as Promise<{ quota?: DailyAuthorQuota } | null>)
          : Promise.resolve(null),
      ]);
      if (!active) return;
      setIsLocked(Boolean(lockPayload?.is_locked));
      setAdminConfirmLockedEdit(false);
      setAdminAuditReason('');
      setAuthorQuota(quotaPayload?.quota ?? null);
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

        const parsedSebab =
          qf === 'sebab_akibat' ? parseSebabAkibatPayload(p.format_payload) : defaultSebabAkibatPayload();
        const parsed1234 =
          qf === 'kompleks_1234' ? parseKompleks1234Payload(p.format_payload) : defaultKompleks1234Payload();
        const parsedBs =
          qf === 'kompleks_bs' ? parseKompleksBsPayload(p.format_payload) : defaultKompleksBsPayload(4);

        const loadedParts = p.format === 'ESSAY' ? normalizeEssayParts(p.essay_parts) : [];
        const loadedKeys = p.format === 'ESSAY' ? normalizeEssayPartKeys(edRes.essay_part_keys) : [];

        const rawKey = (kRes.data?.answer_key as AnswerKey | undefined) ?? defaultAnswerKey(p.format, qf);
        let normalizedKey: AnswerKey = rawKey;
        let legacyModelPresent = false;
        if (rawKey.format === 'MCQ') {
          if (qf === 'sebab_akibat') {
            normalizedKey = {
              format: 'MCQ',
              multiSelect: false,
              options: getSebabAkibatOptions(),
              correctOptionIds: rawKey.correctOptionIds.filter((id) => /^[A-E]$/.test(id)).slice(0, 1),
            };
          } else if (qf === 'kompleks_1234') {
            normalizedKey = {
              format: 'MCQ',
              multiSelect: false,
              options: getKompleks1234Options(),
              correctOptionIds: rawKey.correctOptionIds.filter((id) => /^[A-E]$/.test(id)).slice(0, 1),
            };
          } else if (qf === 'kompleks_bs') {
            const seq = resizeBsSequence(
              rawKey.bsSequence ?? rawKey.correctOptionIds[0],
              parsedBs.statements.length
            );
            normalizedKey = {
              format: 'MCQ',
              multiSelect: false,
              options: [],
              correctOptionIds: [seq],
              bsSequence: seq,
            };
          } else {
            normalizedKey = normalizeMcqOptions(rawKey);
          }
        } else if (rawKey.format === 'ESSAY') {
          const maId = edRes.model_answer_id ?? rawKey.modelAnswerId ?? '';
          const maEn = edRes.model_answer_en ?? rawKey.modelAnswerEn ?? '';
          legacyModelPresent = loadedParts.length === 0 && Boolean(maId.trim() || maEn.trim());
          normalizedKey = {
            ...rawKey,
            modelAnswerId: maId,
            modelAnswerEn: maEn,
          };
        }

        const parsedStmtDiag = normalizeDiagramConfig(p.statement_diagram_config);
        const parsedEdDiag = normalizeDiagramConfig(p.diagram_config);

        const baseline: SetterDraftSnapshot = {
          problem: p,
          questionFormat: qf,
          sebabPayload: parsedSebab,
          k1234Payload: parsed1234,
          kBsPayload: parsedBs,
          essayParts: loadedParts,
          essayPartKeys: loadedKeys,
          answerKey: normalizedKey,
          statementDiagram: parsedStmtDiag,
          editorialDiagram: parsedEdDiag,
        };
        serverBaselineRef.current = baseline;
        trackedMediaPathsRef.current = new Set(
          extractProblemMediaPaths([
            p.statements?.id?.body,
            p.statements?.en?.body,
            edRes.editorial_id,
            edRes.editorial_en,
            JSON.stringify(p.format_payload ?? ''),
            JSON.stringify(p.essay_parts ?? ''),
          ])
        );

        // Hydrate local draft safely if present
        const savedDraft = draftKey ? readLocalDraft<SetterDraftSnapshot>(draftKey) : null;
        if (savedDraft) {
          setProblem({ ...p, ...(savedDraft.problem ?? {}) });
          setQuestionFormat(savedDraft.questionFormat ?? qf);
          setSebabPayload(savedDraft.sebabPayload ?? parsedSebab);
          setK1234Payload(savedDraft.k1234Payload ?? parsed1234);
          setKBsPayload(savedDraft.kBsPayload ?? parsedBs);
          setEssayParts(
            Array.isArray(savedDraft.essayParts) ? normalizeEssayParts(savedDraft.essayParts) : loadedParts
          );
          setEssayPartKeys(
            Array.isArray(savedDraft.essayPartKeys)
              ? normalizeEssayPartKeys(savedDraft.essayPartKeys)
              : loadedKeys
          );
          setAnswerKey(savedDraft.answerKey ?? normalizedKey);
          setStatementDiagram(
            savedDraft.statementDiagram !== undefined ? savedDraft.statementDiagram : parsedStmtDiag
          );
          setEditorialDiagram(
            savedDraft.editorialDiagram !== undefined ? savedDraft.editorialDiagram : parsedEdDiag
          );
          setHasLegacyModelAnswer(legacyModelPresent);
          setDraftRestored(true);
        } else {
          setProblem(p);
          setQuestionFormat(qf);
          setSebabPayload(parsedSebab);
          setK1234Payload(parsed1234);
          setKBsPayload(parsedBs);
          setEssayParts(loadedParts);
          setEssayPartKeys(loadedKeys);
          setHasLegacyModelAnswer(legacyModelPresent);
          setAnswerKey(normalizedKey);
          setStatementDiagram(parsedStmtDiag);
          setEditorialDiagram(parsedEdDiag);
        }

        setStmtDiagramOpen(false);
        setEdDiagramOpen(false);
        setReviews((rRes.data ?? []) as ProblemReview[]);
      }
      setLoading(false);
      window.requestAnimationFrame(() => {
        hydratedRef.current = true;
      });
    })();
    return () => {
      active = false;
    };
  }, [supabase, user?.id, isAdmin, params.id, uiLang, draftKey]);

  // Debounced (800ms) localStorage autosave
  useEffect(() => {
    if (!draftKey || !hydratedRef.current || loading || !problem) return;
    const timer = window.setTimeout(() => {
      writeLocalDraft<SetterDraftSnapshot>(draftKey, {
        problem,
        questionFormat,
        sebabPayload,
        k1234Payload,
        kBsPayload,
        essayParts,
        essayPartKeys,
        answerKey,
        statementDiagram,
        editorialDiagram,
      });
    }, EDITOR_DRAFT_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [
    draftKey,
    loading,
    problem,
    questionFormat,
    sebabPayload,
    k1234Payload,
    kBsPayload,
    essayParts,
    essayPartKeys,
    answerKey,
    statementDiagram,
    editorialDiagram,
  ]);

  const handleClearDraft = useCallback(() => {
    if (draftKey) clearLocalDraft(draftKey);
    setDraftRestored(false);
    const base = serverBaselineRef.current;
    if (base && base.problem) {
      hydratedRef.current = false;
      setProblem(base.problem as Problem);
      setQuestionFormat(base.questionFormat);
      setSebabPayload(base.sebabPayload);
      setK1234Payload(base.k1234Payload);
      setKBsPayload(base.kBsPayload);
      setEssayParts(base.essayParts);
      setEssayPartKeys(base.essayPartKeys);
      setAnswerKey(base.answerKey);
      setStatementDiagram(base.statementDiagram);
      setEditorialDiagram(base.editorialDiagram);
      window.requestAnimationFrame(() => {
        hydratedRef.current = true;
      });
    }
  }, [draftKey]);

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

  const isMultiPartEssayMode = effectiveCategory === 'ESSAY' && essayParts.length > 0;
  const essayPartsValidation = isMultiPartEssayMode
    ? validateEssaySubQuestions(essayParts, editLang)
    : null;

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

  const hasRequiredStemOrSubtype = (() => {
    if (isLegacyRemovedFormat) return false;
    if (effectiveCategory === 'ESSAY' && isMultiPartEssayMode) {
      return Boolean(essayPartsValidation && essayPartsValidation.emptyPromptPartIds.length === 0);
    }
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

  const essayRubricCheck =
    effectiveCategory === 'ESSAY' && answerKey.format === 'ESSAY'
      ? validateEssayRubric(answerKey.criteria)
      : null;
  const essayRubricSumInvalid = Boolean(
    essayRubricCheck && (!essayRubricCheck.isSumExactly100 || essayRubricCheck.hasZeroOrNegativePoints)
  );
  const essayPartsInvalid = Boolean(isMultiPartEssayMode && essayPartsValidation && !essayPartsValidation.valid);

  const keyValidationErrors = isLegacyRemovedFormat
    ? [pick(uiLang, 'Ubah tipe soal ke MCQ atau ESSAY.', 'Convert problem type to MCQ or ESSAY.')]
    : validateAnswerKey(answerKey, questionFormat);
  const keyValid = keyValidationErrors.length === 0;

  // Bilingual 4-check completeness per language
  const computeLangChecks = (lang: UiLanguage) => {
    const titleOk = normalizedStatements[lang].title.trim().length > 0;
    let bodyOrPartsOk = false;
    if (effectiveCategory === 'ESSAY') {
      bodyOrPartsOk = isMultiPartEssayMode
        ? essayParts.every((p) => (lang === 'id' ? p.prompt_id : p.prompt_en).trim().length > 0)
        : normalizedStatements[lang].body.trim().length > 0;
    } else if (questionFormat === 'sebab_akibat') {
      bodyOrPartsOk =
        sebabPayload.statement[lang].trim().length > 0 &&
        sebabPayload.reason[lang].trim().length > 0;
    } else if (questionFormat === 'kompleks_1234') {
      bodyOrPartsOk = k1234Payload.statements.every((s) => s[lang].trim().length > 0);
    } else if (questionFormat === 'kompleks_bs') {
      bodyOrPartsOk = kBsPayload.statements.every((s) => s[lang].trim().length > 0);
    } else {
      bodyOrPartsOk = normalizedStatements[lang].body.trim().length > 0;
    }

    let keyOrRubricOk = false;
    if (answerKey.format === 'MCQ') {
      if (questionFormat === 'kompleks_bs') {
        keyOrRubricOk = keyValid;
      } else {
        keyOrRubricOk =
          keyValid &&
          answerKey.options.every((o) => (lang === 'id' ? o.labelId : o.labelEn).trim().length > 0);
      }
    } else if (answerKey.format === 'ESSAY') {
      keyOrRubricOk =
        Boolean(essayRubricCheck?.valid) &&
        answerKey.criteria.every((c) => (lang === 'id' ? c.titleId : c.titleEn).trim().length > 0);
    }

    const editorialOk = normalizedEditorials[lang].trim().length > 0;
    return buildCompletenessChecks({
      title: titleOk,
      statementOrParts: bodyOrPartsOk,
      keyOrRubric: keyOrRubricOk,
      editorial: editorialOk,
    });
  };

  const idChecks = computeLangChecks('id');
  const enChecks = computeLangChecks('en');

  const handleSelectFormat = (nextCat: SetterTopCategory, nextSub: QuestionFormat) => {
    const switchingCategory = nextCat !== effectiveCategory;
    setProblem({ ...problem, format: nextCat, question_format: nextSub });
    setQuestionFormat(nextSub);
    setMcqRemovedNotice(false);

    if (nextCat === 'MCQ') {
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
        const isComingFromCanonical =
          switchingCategory ||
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
      if (switchingCategory || answerKey.format !== 'ESSAY') {
        setAnswerKey(defaultAnswerKey('ESSAY', sub));
      } else {
        setAnswerKey((prev) =>
          prev.format === 'ESSAY' ? { ...prev, criteria: getEssayRubricTemplate(sub) } : defaultAnswerKey('ESSAY', sub)
        );
      }
      if (essayParts.length === 0) {
        const init = createInitialEssayParts();
        setEssayParts(init.parts);
        setEssayPartKeys(init.keys);
        setHasLegacyModelAnswer(false);
      }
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

    const cleanStatementsRaw = normalizeStatementsMap(problem.statements);
    const trimmedCodeForTitle = problem.code.trim();
    const titleCheck = sanitizeProblemTitlePair(
      cleanStatementsRaw.id.title,
      cleanStatementsRaw.en.title,
      trimmedCodeForTitle
    );
    const cleanStatements = {
      ...cleanStatementsRaw,
      id: {
        ...cleanStatementsRaw.id,
        title: isMissingOrCodePlaceholder(cleanStatementsRaw.id.title, trimmedCodeForTitle)
          ? ''
          : cleanStatementsRaw.id.title.trim(),
      },
      en: {
        ...cleanStatementsRaw.en,
        title: isMissingOrCodePlaceholder(cleanStatementsRaw.en.title, trimmedCodeForTitle)
          ? ''
          : cleanStatementsRaw.en.title.trim(),
      },
    };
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
      if (!titleCheck.valid) {
        setSaveErr(uiLang === 'id' ? titleCheck.message_id : titleCheck.message_en);
        return;
      }
      if (isMultiPartEssayMode && essayPartsValidation && !essayPartsValidation.valid) {
        setSaveErr(
          essayPartsValidation.totalPoints !== 100
            ? pick(
                uiLang,
                'Total poin sub-pertanyaan harus tepat 100.',
                'Sub-question points must total exactly 100.'
              )
            : pick(
                uiLang,
                'Setiap sub-pertanyaan esai wajib memiliki isi pertanyaan.',
                'Every essay sub-question must have a non-empty prompt.'
              )
        );
        return;
      }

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
    const effectiveIsOfficial = Boolean(isAdmin && isOfficialProblem(problem));
    const effectiveSource = effectiveIsOfficial ? 'official' : 'community';
    let normalizedCode = problem.code.trim().toUpperCase();
    if ((problem.visibility ?? 'public') !== 'contest_only') {
      if (effectiveIsOfficial) {
        if (/^PKC-/i.test(normalizedCode)) {
          normalizedCode = normalizedCode.replace(/^PKC-/i, 'PKO-');
        } else if (!/^PKO-/i.test(normalizedCode) && normalizedCode) {
          normalizedCode = `PKO-${normalizedCode}`;
        }
      } else if (/^PKO-/i.test(normalizedCode)) {
        normalizedCode = normalizedCode.replace(/^PKO-/i, 'PKC-');
      }
    }

    const essayModelId = cleanKey.format === 'ESSAY' ? cleanKey.modelAnswerId : null;
    const essayModelEn = cleanKey.format === 'ESSAY' ? cleanKey.modelAnswerEn : null;
    const essayPartsPayload = effectiveCategory === 'ESSAY' && essayParts.length > 0 ? essayParts : null;

    const fullUpdate = {
      code: normalizedCode,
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
      editorials: {},
      public_spec: derivePublicSpec(cleanKey),
      problem_source: effectiveSource,
      status: targetStatus,
      is_official: effectiveIsOfficial,
      diagram_config: null,
      statement_diagram_config: statementDiagram,
      hint_id: problem.hint_id?.trim() || null,
      hint_en: problem.hint_en?.trim() || null,
      numeric_tolerance: null,
      question_format: questionFormat,
      format_payload: activeFormatPayload,
      essay_parts: essayPartsPayload,
    };

    try {
      const res = await fetch(`/api/problems/${problem.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          problem: fullUpdate,
          answerKey: cleanKey,
          editorial: {
            editorialId: cleanEditorials.id,
            editorialEn: cleanEditorials.en,
            diagramConfig: editorialDiagram,
            hasEditorialDiagram: true,
            modelAnswerId: essayModelId,
            modelAnswerEn: essayModelEn,
            essayPartKeys: effectiveCategory === 'ESSAY' ? essayPartKeys : null,
            hasEssayPartKeys: effectiveCategory === 'ESSAY',
          },
          confirmLockedEdit: isLocked && isAdmin ? adminConfirmLockedEdit : undefined,
          auditReason: isLocked && isAdmin ? adminAuditReason.trim() : undefined,
        }),
      });

      const respBody = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        requiresAdminConfirmation?: boolean;
        message_en?: string;
        message_id?: string;
        resetsAtUtc?: string;
        limit?: number;
        used?: number;
      };

      if (!res.ok) {
        setSaving(false);
        if (respBody.error === 'DAILY_AUTHOR_LIMIT_REACHED') {
          setAuthorQuota({
            used: respBody.used ?? 3,
            limit: respBody.limit ?? 3,
            remaining: 0,
            is_exempt: false,
            resets_at_utc: respBody.resetsAtUtc ?? new Date().toISOString(),
          });
        } else if (respBody.error === 'PROBLEM_LOCKED_HAS_SUBMISSIONS') {
          setIsLocked(true);
        }
        setSaveErr(
          (uiLang === 'id' ? respBody.message_id : respBody.message_en) ||
            respBody.error ||
            'Failed to save problem.'
        );
        return;
      }
    } catch (err) {
      setSaving(false);
      setSaveErr(err instanceof Error ? err.message : 'Failed to save problem.');
      return;
    }

    setSaving(false);
    setAdminConfirmLockedEdit(false);
    setAdminAuditReason('');

    if (draftKey) clearLocalDraft(draftKey);
    setDraftRestored(false);
    setAnswerKey(cleanKey);

    const currentMediaTexts = [
      cleanStatements.id.body,
      cleanStatements.en.body,
      cleanEditorials.id,
      cleanEditorials.en,
      JSON.stringify(activeFormatPayload ?? ''),
      JSON.stringify(essayPartsPayload ?? ''),
    ];
    const droppedMedia = computeDroppedMediaPaths(trackedMediaPathsRef.current, currentMediaTexts);
    if (droppedMedia.length > 0) {
      void requestOrphanMediaCleanup(droppedMedia);
    }
    trackedMediaPathsRef.current = new Set(extractProblemMediaPaths(currentMediaTexts));
    invalidateCachePrefix('problems:');
    invalidateCachePrefix('profile:');
    setProblem((prev) =>
      prev
        ? {
            ...prev,
            code: normalizedCode,
            is_official: effectiveIsOfficial,
            problem_source: effectiveSource,
            format: effectiveCategory,
            question_format: questionFormat,
            format_payload: activeFormatPayload,
            essay_parts: essayPartsPayload,
            status: targetStatus,
          }
        : prev
    );
    if (targetStatus === 'published') {
      router.push(`/problems/${normalizedCode}`);
    } else {
      setNotice(pick(uiLang, 'Draf tersimpan.', 'Draft saved.'));
    }
  };

  const isCanonicalMcq =
    effectiveCategory === 'MCQ' &&
    (questionFormat === 'sebab_akibat' || questionFormat === 'kompleks_1234');

  const partTargetOptions: EditorialSelectOption<string>[] = [
    { value: '__overall__', label: pick(uiLang, 'Keseluruhan Esai', 'Overall Essay') },
    ...essayParts.map((p) => ({
      value: p.id,
      label: pick(uiLang, `Bagian ${p.label})`, `Part ${p.label})`),
    })),
  ];

  const isLockedForNonAdmin = isLocked && !isAdmin;
  const adminLockedSaveBlocked =
    isLocked && isAdmin && (!adminConfirmLockedEdit || adminAuditReason.trim().length < 5);
  const quotaAppliesToPublish =
    !isAdmin &&
    !isOfficialProblem(problem) &&
    (problem.visibility ?? 'public') === 'public' &&
    problem.status !== 'published';
  const quotaExhausted = Boolean(
    quotaAppliesToPublish && authorQuota && !authorQuota.is_exempt && authorQuota.remaining <= 0
  );
  const formattedQuotaReset = (() => {
    if (!authorQuota?.resets_at_utc) return '00:00 UTC';
    const dt = new Date(authorQuota.resets_at_utc);
    if (Number.isNaN(dt.getTime())) return '00:00 UTC';
    return dt.toLocaleTimeString(uiLang === 'id' ? 'id-ID' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    });
  })();

  const publishBlocked =
    essayRubricSumInvalid ||
    essayPartsInvalid ||
    isLockedForNonAdmin ||
    adminLockedSaveBlocked ||
    quotaExhausted;
  const savePublishedBlocked =
    essayRubricSumInvalid ||
    essayPartsInvalid ||
    isLockedForNonAdmin ||
    adminLockedSaveBlocked;
  const previewContentKey = `${previewPaneTab}:${previewLang}:${effectiveCategory}:${questionFormat}:${essayParts.length}:${normalizedStatements.id.body.length}:${normalizedStatements.en.body.length}:${normalizedEditorials.id.length}:${normalizedEditorials.en.length}`;

  return (
    <div className="h-auto w-full overflow-visible lg:grid lg:h-[calc(100dvh-var(--navbar-height))] lg:grid-cols-12 lg:overflow-hidden">
      {/* Mobile & Tablet (< 1024px) Sticky 2-Tab Editor | Preview Toggle */}
      <div
        className="sticky top-[var(--navbar-height)] z-20 flex border-b border-line bg-canvas lg:hidden"
        role="tablist"
        aria-label={pick(uiLang, 'Mode editor dan pratinjau', 'Editor and preview switcher')}
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'editor'}
          onClick={() => setMobilePane('editor')}
          className={`flex min-h-[44px] flex-1 items-center justify-center border-b-2 text-xs font-semibold uppercase tracking-[0.1em] transition-colors ${
            mobilePane === 'editor'
              ? 'border-gold text-gold'
              : 'border-transparent text-muted hover:text-fg'
          }`}
        >
          {pick(uiLang, 'Editor', 'Editor')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'preview'}
          onClick={() => setMobilePane('preview')}
          className={`flex min-h-[44px] flex-1 items-center justify-center border-b-2 border-l border-l-line text-xs font-semibold uppercase tracking-[0.1em] transition-colors ${
            mobilePane === 'preview'
              ? 'border-b-gold text-gold'
              : 'border-b-transparent text-muted hover:text-fg'
          }`}
        >
          {pick(uiLang, 'Pratinjau', 'Preview')}
        </button>
      </div>

      {/* LEFT COLUMN (Desktop: col-span-7 independent scroll; Mobile: full-page when Editor tab active) */}
      <div
        className={`min-h-0 flex-col lg:col-span-7 lg:flex ${
          mobilePane === 'preview' ? 'hidden' : 'flex'
        }`}
      >
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain peak-scrollbar px-4 py-5 lg:px-6">
      {/* Top Studio Header + Shared Bilingual Completeness Bar */}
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
            {essayPartsInvalid && essayPartsValidation && essayPartsValidation.totalPoints !== 100 && (
              <p role="alert" className="text-xs font-medium text-wa">
                {pick(
                  uiLang,
                  'Total poin sub-pertanyaan harus tepat 100.',
                  'Sub-question points must total exactly 100.'
                )}
              </p>
            )}
            {essayRubricSumInvalid && (
              <p role="alert" className="text-xs font-medium text-wa">
                {pick(uiLang, 'Total poin rubrik harus tepat 100.', 'Rubric points must total exactly 100.')}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {quotaAppliesToPublish && authorQuota && !authorQuota.is_exempt && (
                <span className="mono tabular-nums rounded-[2px] border border-line bg-panel px-2 py-1 text-[11px] text-muted">
                  {uiLang === 'id'
                    ? `Sisa kuota buat soal hari ini: ${authorQuota.remaining} / ${authorQuota.limit}`
                    : `Daily limit: ${authorQuota.remaining} / ${authorQuota.limit} remaining`}
                </span>
              )}
              {problem.status === 'removed' && !isAdmin ? (
                <span className="mono text-xs font-medium text-wa">
                  {pick(uiLang, 'Dihapus (Moderasi Komunitas)', 'Removed (Community Moderation)')}
                </span>
              ) : isLockedForNonAdmin ? (
                <span className="mono inline-flex items-center gap-1.5 rounded-[2px] border border-[#C95B4C]/60 bg-[#C95B4C]/10 px-2.5 py-1.5 text-xs font-medium text-[#C95B4C]">
                  <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                  <span>{pick(uiLang, 'Terkunci (Hanya Baca)', 'Locked (Read-Only)')}</span>
                </span>
              ) : problem.status === 'published' ? (
                <button
                  type="button"
                  onClick={() => void persist('published')}
                  disabled={saving || savePublishedBlocked}
                  className="btn-gold min-h-[40px]"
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
                    disabled={saving || isLockedForNonAdmin}
                    className="btn-ghost min-h-[40px]"
                  >
                    {pick(uiLang, 'Simpan Draf', 'Save Draft')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void persist('published')}
                    disabled={saving || publishBlocked}
                    className="btn-gold min-h-[40px]"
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

        {/* Local Draft Restored Banner */}
        {draftRestored && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-gold/40 bg-gold/10 px-3 py-2 text-xs text-fg">
            <span>
              {pick(
                uiLang,
                'Draf dipulihkan dari penyimpanan lokal',
                'Draft restored from local storage'
              )}
            </span>
            <button
              type="button"
              onClick={handleClearDraft}
              className="font-semibold text-gold underline hover:text-gold-hover"
            >
              {pick(uiLang, 'Hapus draf', 'Clear draft')}
            </button>
          </div>
        )}

        {/* Calm Instant-Publish & Auto-Moderation Notice for Community Problems */}
        {problem.status === 'removed' ? (
          <div className="border-l-2 border-wa bg-wa/10 px-3 py-2 text-xs text-wa">
            {pick(
              uiLang,
              'Soal komunitas ini telah dihapus otomatis karena menerima lebih dari 15 dislike.',
              'This community problem was automatically removed after receiving more than 15 dislikes.'
            )}
          </div>
        ) : !isOfficialProblem(problem) && problem.status !== 'published' ? (
          <p className="text-xs text-muted">
            {pick(
              uiLang,
              'Langsung terbit ke Soal Komunitas. Soal yang menerima lebih dari 15 dislike akan dihapus otomatis.',
              'Publishes immediately to Community Problems. Problems that receive more than 15 dislikes are automatically removed.'
            )}
          </p>
        ) : null}

        {/* Shared Bilingual Completeness Bar */}
        <BilingualCompletenessBar
          idChecks={idChecks}
          enChecks={enChecks}
          activeLang={editLang}
          onSelectLang={(lang) => {
            setEditLangOverridden(true);
            setEditLang(lang);
            if (!previewLangOverridden) setPreviewLang(lang);
          }}
          uiLang={uiLang}
        />
      </div>

      {isLockedForNonAdmin && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-[2px] border border-[#C95B4C] bg-[#C95B4C]/10 px-4 py-3 text-xs leading-relaxed text-[#C95B4C]"
        >
          <Lock className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
          <span>
            {pick(
              uiLang,
              'Soal ini terkunci karena sudah memiliki kiriman jawaban. Pengeditan dinonaktifkan untuk menjaga keadilan penilaian dan Elo.',
              'This problem is locked because submissions already exist. Editing is disabled to protect grading and Elo integrity.'
            )}
          </span>
        </div>
      )}

      {isLocked && isAdmin && (
        <div
          role="alert"
          className="space-y-3 rounded-[2px] border border-[#C95B4C] bg-[#C95B4C]/10 px-4 py-3.5 text-xs"
        >
          <div className="flex items-start gap-2 font-medium text-[#C95B4C]">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
            <span>
              {pick(
                uiLang,
                'Peringatan: Soal ini sudah memiliki kiriman jawaban. Mengubah soal atau kunci jawaban dapat memengaruhi keadilan penilaian historis.',
                'Warning: Submissions already exist for this problem. Editing the prompt or answer key may affect historical grading fairness.'
              )}
            </span>
          </div>
          <label className="flex cursor-pointer items-start gap-2 text-fg">
            <input
              type="checkbox"
              checked={adminConfirmLockedEdit}
              onChange={(e) => setAdminConfirmLockedEdit(e.target.checked)}
              className="mt-0.5 accent-[#C95B4C]"
            />
            <span>
              {pick(
                uiLang,
                'Saya memahami dampaknya terhadap kiriman yang ada dan mengonfirmasi pengeditan admin ini.',
                'I understand the impact on existing submissions and confirm this admin edit.'
              )}
            </span>
          </label>
          <div className="space-y-1">
            <label htmlFor="admin-locked-audit-reason" className="block text-[11px] font-semibold uppercase tracking-wider text-muted">
              {pick(uiLang, 'Alasan Perubahan (min. 5 karakter)', 'Reason for Edit (min. 5 characters)')}
            </label>
            <input
              id="admin-locked-audit-reason"
              type="text"
              value={adminAuditReason}
              onChange={(e) => setAdminAuditReason(e.target.value)}
              placeholder={pick(
                uiLang,
                'Contoh: Perbaikan typo angka pada tabel permintaan',
                'e.g., Fixed typo in demand schedule table'
              )}
              className="input text-xs"
            />
          </div>
        </div>
      )}

      {quotaExhausted && (
        <div
          role="status"
          className="rounded-[2px] border border-[#C95B4C]/60 bg-[#C95B4C]/10 px-4 py-3 text-xs leading-relaxed text-[#C95B4C]"
        >
          {uiLang === 'id'
            ? `Batas harian tercapai: maksimal 3 soal komunitas baru per hari. Anda tetap dapat menyimpan sebagai draf; kuota diperbarui pukul ${formattedQuotaReset} (00:00 UTC).`
            : `Daily limit reached: you can publish up to 3 new community problems per day. You can still save as a draft; your quota resets at ${formattedQuotaReset} (00:00 UTC).`}
        </div>
      )}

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
            <button
              type="button"
              onClick={() => handleSelectFormat('MCQ', 'standard')}
              className="btn-gold py-1.5 text-xs"
            >
              {pick(uiLang, 'Ubah ke MCQ', 'Convert to MCQ')}
            </button>
            <button
              type="button"
              onClick={() => handleSelectFormat('ESSAY', 'case_analysis')}
              className="btn-ghost py-1.5 text-xs"
            >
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

      <div className="space-y-6">
        {/* Structured Authoring Editor */}
        <fieldset
          disabled={isLockedForNonAdmin}
          className="min-w-0 space-y-6 border-0 p-0 disabled:opacity-80"
        >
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
                  checked={isOfficialProblem(problem)}
                  onChange={(e) => {
                    const nextOfficial = e.target.checked;
                    const nextSource = nextOfficial ? 'official' : 'community';
                    let nextCode = problem.code.trim().toUpperCase();
                    if (nextOfficial) {
                      if (/^PKC-/i.test(nextCode)) {
                        nextCode = nextCode.replace(/^PKC-/i, 'PKO-');
                      } else if (!/^PKO-/i.test(nextCode) && nextCode) {
                        nextCode = `PKO-${nextCode}`;
                      }
                    } else {
                      if (/^PKO-/i.test(nextCode)) {
                        nextCode = nextCode.replace(/^PKO-/i, 'PKC-');
                      } else if (!/^PKC-/i.test(nextCode) && nextCode) {
                        nextCode = `PKC-${nextCode}`;
                      }
                    }
                    setProblem({
                      ...problem,
                      is_official: nextOfficial,
                      problem_source: nextSource,
                      code: nextCode,
                    });
                  }}
                />
                <span className="mono">
                  {isOfficialProblem(problem) ? 'PKO · Official' : 'PKC · Community'}
                </span>
              </label>
            </div>
          )}

          {/* Unified Question Format Selector (Zero separate TYPE dropdown) */}
          <QuestionFormatSelector
            activeCategory={effectiveCategory}
            activeFormat={questionFormat}
            uiLang={uiLang}
            onSelect={handleSelectFormat}
          />

          {/* Re-Balanced Metadata Grid: CODE | RATING | DOMAIN | SOURCE */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
              <label className="label">{t(uiLang, 'col_rating')} (600-2600)</label>
              <input
                type="number"
                min={600}
                max={2600}
                step={50}
                value={problem.rating}
                onChange={(e) => setProblem({ ...problem, rating: Number(e.target.value) || 1200 })}
                className="input mono tabular-nums"
              />
            </div>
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

          {/* Bilingual Problem Content, Structured Fields & Editorial */}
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
                className="input text-base md:text-sm"
              />
            </div>

            {/* Stem / Statement OR Split Section 1: Case / Shared Context */}
            <div>
              <label className="label mb-0.5">
                {effectiveCategory === 'ESSAY'
                  ? pick(uiLang, 'Konteks Kasus / Informasi Bersama', 'Case / Shared Context')
                  : questionFormat === 'sebab_akibat'
                    ? pick(uiLang, 'Pengantar / Konteks Singkat (Opsional)', 'Lead-in Context (Optional)')
                    : questionFormat === 'kompleks_1234'
                      ? pick(uiLang, 'Kalimat Pengantar Soal (Opsional)', 'Lead-in Prompt (Optional)')
                      : questionFormat === 'kompleks_bs'
                        ? pick(uiLang, 'Skenario / Pengantar Tabel (Opsional)', 'Scenario Stem (Optional)')
                        : pick(uiLang, 'Pernyataan Soal', 'Problem Statement')}
              </label>
              {effectiveCategory === 'ESSAY' && (
                <p className="mb-1.5 text-[11px] text-subtle">
                  {pick(
                    uiLang,
                    'Skenario bersama, tabel data, rumus, dan diagram ujian opsional.',
                    'Shared scenario, data tables, formulas, and optional exam diagram.'
                  )}
                </p>
              )}
              <RichTextToolbar
                value={curStatement.body}
                onChange={(nextVal) => updateStatement({ body: nextVal })}
                textareaRef={statementTextareaRef}
                uiLang={uiLang}
                contentLang={editLang}
                supabase={supabase}
                userId={user?.id}
                problemId={problem.id}
                onMediaUploaded={trackUploadedMedia}
              />
              <textarea
                ref={statementTextareaRef}
                rows={
                  effectiveCategory === 'MCQ' &&
                  (questionFormat === 'sebab_akibat' ||
                    questionFormat === 'kompleks_1234' ||
                    questionFormat === 'kompleks_bs')
                    ? 3
                    : 6
                }
                value={curStatement.body}
                onChange={(e) => updateStatement({ body: e.target.value })}
                placeholder={
                  effectiveCategory === 'ESSAY'
                    ? pick(
                        editLang,
                        'Tulis skenario kasus, tabel data, atau persamaan yang digunakan bersama oleh semua sub-pertanyaan…',
                        'Write the shared scenario, data tables, or equations referenced across the sub-questions…'
                      )
                    : pick(
                        editLang,
                        'Tulis soal dengan teks biasa atau gunakan tombol toolbar di atas untuk rumus, tabel, matriks 2x2, atau gambar…',
                        'Write clearly in plain text or use the toolbar above for formulas, tables, 2x2 matrices, or figures…'
                      )
                }
                className="input peak-scrollbar text-base leading-relaxed md:text-sm"
              />
              <MathWarningBanner value={curStatement.body} uiLang={uiLang} />
            </div>

            {/* ESSAY Split Section 2: Structured Multi-Part Sub-Questions */}
            {effectiveCategory === 'ESSAY' && (
              <>
                {essayParts.length > 0 ? (
                  <EssaySubQuestionsEditor
                    parts={essayParts}
                    partKeys={essayPartKeys}
                    editLang={editLang}
                    uiLang={uiLang}
                    onChange={(nextParts, nextKeys) => {
                      setEssayParts(nextParts);
                      setEssayPartKeys(nextKeys);
                    }}
                    onDeletePartId={(deletedId) => {
                      if (answerKey.format === 'ESSAY') {
                        setAnswerKey({
                          ...answerKey,
                          criteria: answerKey.criteria.map((c) =>
                            (c.partId ?? c.part_id) === deletedId
                              ? { ...c, partId: null, part_id: null }
                              : c
                          ),
                        });
                      }
                    }}
                  />
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-line bg-panel/40 px-3.5 py-2.5 text-xs">
                    <span className="text-muted">
                      {pick(
                        uiLang,
                        'Soal ini masih menggunakan format esai tunggal lama. Anda dapat menambahkan sub-pertanyaan a, b, c… kapan saja.',
                        'This problem currently uses legacy single-part essay mode. You can enable structured sub-questions (a, b, c…) anytime.'
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const init = createInitialEssayParts();
                        setEssayParts(init.parts);
                        setEssayPartKeys(init.keys);
                      }}
                      className="btn-ghost py-1 text-xs"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{pick(uiLang, 'Aktifkan Sub-Pertanyaan', 'Enable Sub-Questions')}</span>
                    </button>
                  </div>
                )}
              </>
            )}

            {/* Structured Input: SEBAB-AKIBAT */}
            {effectiveCategory === 'MCQ' && questionFormat === 'sebab_akibat' && (
              <div className="space-y-3 rounded-[2px] border border-line bg-panel/30 p-4">
                <div>
                  <label className="label">
                    {pick(uiLang, `Pernyataan (${editLang.toUpperCase()})`, `Statement (${editLang.toUpperCase()})`)}
                  </label>
                  <RichTextToolbar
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
                    problemId={problem.id}
                    onMediaUploaded={trackUploadedMedia}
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
                    placeholder={pick(editLang, 'Tulis pernyataan utama di sini…', 'Write the main statement here…')}
                    className="input text-base leading-relaxed md:text-sm"
                  />
                  <MathWarningBanner value={sebabPayload.statement[editLang]} uiLang={uiLang} />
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
                  <RichTextToolbar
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
                    problemId={problem.id}
                    onMediaUploaded={trackUploadedMedia}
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
                  <MathWarningBanner value={sebabPayload.reason[editLang]} uiLang={uiLang} />
                </div>
              </div>
            )}

            {/* Structured Input: KOMPLEKS 1-2-3-4 */}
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
                      className="input text-base md:text-xs"
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Optional Hint */}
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
                className="input text-base md:text-xs"
              />
            </div>

            {/* Public Editorial & Solution */}
            <div>
              <label className="label mb-0.5">
                {effectiveCategory === 'ESSAY'
                  ? pick(uiLang, 'Pembahasan Publik (Wajib)', 'Public Editorial & Solution (Required)')
                  : pick(uiLang, 'Pembahasan / Solusi Resmi (Wajib)', 'Editorial / Solution (Required)')}
              </label>
              <p className="mb-1.5 text-[11px] text-subtle">
                {pick(
                  uiLang,
                  'Ditampilkan ke peserta setelah mengirim jawaban (atau setelah kontes selesai).',
                  'Shown to solvers after submission (or after contest unlock).'
                )}
              </p>
              <RichTextToolbar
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
                problemId={problem.id}
                onMediaUploaded={trackUploadedMedia}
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
                className="input peak-scrollbar text-base leading-relaxed md:text-sm"
              />
              <MathWarningBanner value={curEditorial} uiLang={uiLang} />
            </div>
          </div>

          {/* Format-Specific Answer Key / Rubric Builder */}
          {!isLegacyRemovedFormat && (
            <div className="space-y-3 border-t border-line pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-serif text-base font-medium text-fg">
                  {effectiveCategory === 'ESSAY'
                    ? pick(uiLang, 'Rubrik Penilaian', 'Scoring Rubric')
                    : pick(uiLang, 'Kunci Jawaban', 'Answer Key')}{' '}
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

              {/* 1. Standard Pilihan Ganda */}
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
                            className="input py-1.5 text-base md:text-xs"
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
                                  if (res.removedActiveCorrect) setMcqRemovedNotice(true);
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

              {/* 2. Canonical OSN Options (Sebab-Akibat / Kompleks 1-2-3-4) */}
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

              {/* 3. Kompleks Benar-Salah */}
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
                            className="input min-w-0 flex-1 py-1.5 text-base md:text-xs"
                          />
                          <div className="inline-flex shrink-0 items-center rounded-[2px] border border-line">
                            <button
                              type="button"
                              aria-pressed={val === 'T'}
                              onClick={() => setBsRowAnswer(idx, 'T')}
                              className={`min-h-[36px] px-2.5 py-1 text-xs font-medium transition-colors ${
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
                              className={`min-h-[36px] border-l border-line px-2.5 py-1 text-xs font-medium transition-colors ${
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
                              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-wa/60 hover:text-wa"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {kBsPayload.statements.length < MAX_BS_STATEMENTS && (
                    <button type="button" onClick={addBsRow} className="btn-ghost py-1.5 text-xs">
                      <Plus className="h-3.5 w-3.5" />
                      <span>{pick(uiLang, 'Tambah Pernyataan', 'Add Statement')}</span>
                    </button>
                  )}
                </div>
              )}

              {/* 4. Essay Structured Rubric With "Applies to" Target */}
              {answerKey.format === 'ESSAY' && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                    <span>
                      {pick(
                        uiLang,
                        'Rubrik penilaian terstruktur untuk ulasan esai otomatis dan audit mandiri.',
                        'Structured marking rubric for automated essay review and self-audit.'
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
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-gold hover:underline"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>{pick(uiLang, 'Atur Ulang Templat Rubrik', 'Reset Rubric Template')}</span>
                    </button>
                  </div>

                  {answerKey.criteria.map((c, idx) => {
                    const currentTarget = c.partId ?? c.part_id ?? '__overall__';
                    return (
                      <div key={c.id} className="space-y-2 rounded-[2px] border border-line bg-panel/30 p-3">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                          <div className="sm:col-span-5">
                            <label className="label text-[10px]">
                              {pick(uiLang, 'Judul Kriteria', 'Criterion Title')}
                            </label>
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
                              className="input text-xs"
                            />
                          </div>
                          <div className="sm:col-span-4">
                            <label className="label text-[10px]">
                              {pick(uiLang, 'Berlaku untuk', 'Applies to')}
                            </label>
                            <EditorialSelect
                              value={
                                partTargetOptions.some((o) => o.value === currentTarget)
                                  ? currentTarget
                                  : '__overall__'
                              }
                              options={partTargetOptions}
                              onChange={(val) => {
                                const nextPartId = val === '__overall__' ? null : val;
                                const next = answerKey.criteria.map((cr, i) =>
                                  i === idx ? { ...cr, partId: nextPartId, part_id: nextPartId } : cr
                                );
                                setAnswerKey({ ...answerKey, criteria: next });
                              }}
                            />
                          </div>
                          <div className="flex items-end gap-1.5 sm:col-span-3">
                            <div className="flex-1">
                              <label className="label text-[10px]">{pick(uiLang, 'Poin', 'Points')}</label>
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
                                className={`input mono tabular-nums text-right text-xs ${
                                  c.maxPoints < 1 ? 'border-wa text-wa' : ''
                                }`}
                              />
                            </div>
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
                          className="input text-xs"
                        />
                      </div>
                    );
                  })}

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
                              partId: null,
                              part_id: null,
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
                        `Total Rubrik: ${essayRubricCheck?.totalPoints ?? 0} / 100 poin`,
                        `Rubric Total: ${essayRubricCheck?.totalPoints ?? 0} / 100 pts`
                      )}
                    </span>
                  </div>

                  {essayRubricSumInvalid && (
                    <p role="alert" className="border-l-2 border-wa bg-wa/10 px-3 py-2 text-xs font-medium text-wa">
                      {pick(uiLang, 'Total poin rubrik harus tepat 100.', 'Rubric points must total exactly 100.')}
                    </p>
                  )}

                  {/* Legacy Model Answer ONLY when editing an existing legacy single-part essay with non-empty model answer */}
                  {!isMultiPartEssayMode && hasLegacyModelAnswer && (
                    <div className="space-y-1.5 border-t border-line/70 pt-3">
                      <label className="label">
                        {pick(
                          uiLang,
                          `Jawaban Model Lama (${editLang.toUpperCase()})`,
                          `Legacy Model Answer (${editLang.toUpperCase()})`
                        )}
                      </label>
                      <textarea
                        rows={4}
                        value={editLang === 'id' ? answerKey.modelAnswerId : answerKey.modelAnswerEn}
                        onChange={(e) =>
                          setAnswerKey({
                            ...answerKey,
                            [editLang === 'id' ? 'modelAnswerId' : 'modelAnswerEn']: e.target.value,
                          })
                        }
                        className="input peak-scrollbar text-base md:text-xs"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Optional Diagrams */}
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
                  <span>{pick(uiLang, 'Gambar Kurva Soal', 'Statement Exam Figure')}</span>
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
                  <span>{pick(uiLang, 'Simulator Kurva Pembahasan', 'Editorial Interactive Simulator')}</span>
                </span>
                <span className="inline-flex items-center gap-2 text-[11px] text-subtle">
                  <span>{pick(uiLang, 'Opsional', 'Optional')}</span>
                  <ChevronDown
                    className={`h-4 w-4 text-muted transition-transform ${edDiagramOpen ? 'rotate-180' : ''}`}
                  />
                </span>
              </button>
              {edDiagramOpen && (
                <div className="mt-3 space-y-2.5">
                  {statementDiagram && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-line bg-panel px-3 py-2 text-xs">
                      <span className="text-muted">
                        {pick(
                          uiLang,
                          'Gunakan diagram soal sebagai dasar untuk menambahkan pergeseran atau DWL di pembahasan.',
                          'Start from the statement figure to add curve shifts or DWL in the editorial.'
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const normalized = normalizeDiagramConfig(statementDiagram);
                          const cloned = normalized
                            ? structuredClone(normalized)
                            : structuredClone(statementDiagram);
                          setEditorialDiagram(cloned);
                        }}
                        className="btn-ghost py-1 text-xs"
                      >
                        {pick(
                          uiLang,
                          'Salin Diagram Soal ke Pembahasan',
                          'Copy Statement Diagram to Editorial'
                        )}
                      </button>
                    </div>
                  )}
                  <DiagramConfigEditor
                    value={editorialDiagram}
                    onChange={setEditorialDiagram}
                    editLang={editLang}
                    uiLang={uiLang}
                    toggleLabel={pick(
                      uiLang,
                      'Lampirkan diagram kurva pada Pembahasan Resmi',
                      'Attach an economics diagram to the Official Editorial'
                    )}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Bottom Submit Row */}
          {!(problem.status === 'removed' && !isAdmin) && (
            <div className="space-y-2 border-t border-line pt-5">
              {essayPartsInvalid && essayPartsValidation && essayPartsValidation.totalPoints !== 100 && (
                <p role="alert" className="text-xs font-medium text-wa">
                  {pick(
                    uiLang,
                    'Total poin sub-pertanyaan harus tepat 100.',
                    'Sub-question points must total exactly 100.'
                  )}
                </p>
              )}
              {essayRubricSumInvalid && (
                <p role="alert" className="text-xs font-medium text-wa">
                  {pick(uiLang, 'Total poin rubrik harus tepat 100.', 'Rubric points must total exactly 100.')}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2">
                {supabase && (problem.author_id === user?.id || isAdmin) && (
                  <button
                    type="button"
                    disabled={cloningDraft || saving}
                    onClick={async () => {
                      if (!supabase || cloningDraft) return;
                      setCloningDraft(true);
                      setSaveErr(null);
                      const res = await cloneProblemAsDraft({
                        supabase,
                        problemId: problem.id,
                        isAdmin,
                      });
                      setCloningDraft(false);
                      if (!res.ok) {
                        setSaveErr(res.error);
                        return;
                      }
                      invalidateCachePrefix('problems:');
                      router.push(`/setter/${res.id}`);
                    }}
                    className="btn-ghost text-xs"
                  >
                    {cloningDraft
                      ? pick(uiLang, 'Menduplikat...', 'Cloning...')
                      : pick(uiLang, 'Duplikat sebagai Draf', 'Clone Problem as Draft')}
                  </button>
                )}
                {quotaAppliesToPublish && authorQuota && !authorQuota.is_exempt && (
                  <span className="mono tabular-nums rounded-[2px] border border-line bg-panel px-2 py-1 text-[11px] text-muted">
                    {uiLang === 'id'
                      ? `Sisa kuota buat soal hari ini: ${authorQuota.remaining} / ${authorQuota.limit}`
                      : `Daily limit: ${authorQuota.remaining} / ${authorQuota.limit} remaining`}
                  </span>
                )}
                {isLockedForNonAdmin ? (
                  <span className="mono inline-flex items-center gap-1.5 rounded-[2px] border border-[#C95B4C]/60 bg-[#C95B4C]/10 px-2.5 py-1.5 text-xs font-medium text-[#C95B4C]">
                    <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                    <span>{pick(uiLang, 'Terkunci (Hanya Baca)', 'Locked (Read-Only)')}</span>
                  </span>
                ) : problem.status === 'published' ? (
                  <button
                    type="button"
                    onClick={() => void persist('published')}
                    disabled={saving || savePublishedBlocked}
                    className="btn-gold min-h-[40px]"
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
                      disabled={saving || isLockedForNonAdmin}
                      className="btn-ghost min-h-[40px]"
                    >
                      {pick(uiLang, 'Simpan Draf', 'Save Draft')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void persist('published')}
                      disabled={saving || publishBlocked}
                      className="btn-gold min-h-[40px]"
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
        </fieldset>
      </div>
        </div>
      </div>

      {/* RIGHT COLUMN: Independent-Scroll Live Preview + Dedicated Scroll Control Rail */}
      <aside
        className={`min-h-0 flex-col border-t border-line bg-[var(--bg-surface)] lg:col-span-5 lg:flex lg:border-l lg:border-t-0 ${
          mobilePane === 'editor' ? 'hidden' : 'flex'
        }`}
      >
        {/* Fixed Top Header */}
        <div className="shrink-0 space-y-2 border-b border-line px-4 py-3">
          {/* Row 1: PROBLEM PREVIEW | EDITORIAL tabs + ID | EN toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.1em]">
              <button
                type="button"
                onClick={() => setPreviewPaneTab('preview')}
                className={`border-b-2 pb-1 transition-colors ${
                  previewPaneTab === 'preview'
                    ? 'border-gold text-gold'
                    : 'border-transparent text-muted hover:text-fg'
                }`}
              >
                {pick(uiLang, 'Pratinjau Soal', 'Problem Preview')}
              </button>
              <button
                type="button"
                onClick={() => setPreviewPaneTab('editorial')}
                className={`border-b-2 pb-1 transition-colors ${
                  previewPaneTab === 'editorial'
                    ? 'border-gold text-gold'
                    : 'border-transparent text-muted hover:text-fg'
                }`}
              >
                {pick(uiLang, 'Pembahasan', 'Editorial')}
              </button>
            </div>

            <div className="flex items-center gap-0.5 rounded-[2px] border border-line bg-canvas p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setPreviewLangOverridden(true);
                  setPreviewLang('id');
                }}
                className={`px-2 py-0.5 font-semibold transition-colors ${
                  previewLang === 'id' ? 'bg-panel-alt text-gold' : 'text-muted hover:text-fg'
                }`}
              >
                ID
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewLangOverridden(true);
                  setPreviewLang('en');
                }}
                className={`px-2 py-0.5 font-semibold transition-colors ${
                  previewLang === 'en' ? 'bg-panel-alt text-gold' : 'text-muted hover:text-fg'
                }`}
              >
                EN
              </button>
            </div>
          </div>

          {/* Row 2: Essay Quick-Jump Bar (Context, a), b), c)..., Rubric) */}
          {effectiveCategory === 'ESSAY' && previewPaneTab === 'preview' && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => scrollPreviewToAnchor('preview-anchor-context')}
                className="mono rounded-[2px] border border-line bg-canvas px-2 py-0.5 text-[10px] font-medium text-muted transition-colors hover:border-gold hover:text-gold"
              >
                {pick(uiLang, 'Konteks', 'Context')}
              </button>
              {essayParts.map((part) => (
                <button
                  key={part.id}
                  type="button"
                  onClick={() => scrollPreviewToAnchor(`preview-anchor-part-${part.label}`)}
                  className="mono rounded-[2px] border border-line bg-canvas px-2 py-0.5 text-[10px] font-medium text-muted transition-colors hover:border-gold hover:text-gold"
                >
                  {part.label})
                </button>
              ))}
              {answerKey.format === 'ESSAY' && answerKey.criteria.length > 0 && (
                <button
                  type="button"
                  onClick={() => scrollPreviewToAnchor('preview-anchor-rubric')}
                  className="mono rounded-[2px] border border-line bg-canvas px-2 py-0.5 text-[10px] font-medium text-muted transition-colors hover:border-gold hover:text-gold"
                >
                  {pick(uiLang, 'Rubrik', 'Rubric')}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Flex Row Body: Independent Scrollable Preview + Vertical Control Rail */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div
            ref={previewScrollRef}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain peak-scrollbar px-5 py-4"
          >
            <ProblemLivePreview
              code={problem.code}
              domain={problem.domain}
              rating={problem.rating}
              problemSource={isOfficialProblem(problem) ? 'official' : 'community'}
              category={effectiveCategory}
              questionFormat={questionFormat}
              titleId={normalizedStatements.id.title}
              titleEn={normalizedStatements.en.title}
              bodyId={normalizedStatements.id.body}
              bodyEn={normalizedStatements.en.body}
              statementDiagram={statementDiagram}
              editorialDiagram={editorialDiagram}
              editorialId={normalizedEditorials.id}
              editorialEn={normalizedEditorials.en}
              hintId={problem.hint_id ?? ''}
              hintEn={problem.hint_en ?? ''}
              answerKey={answerKey}
              sebabPayload={sebabPayload}
              k1234Payload={k1234Payload}
              kbsPayload={kBsPayload}
              essayParts={essayParts}
              essayPartKeys={essayPartKeys}
              previewLang={previewLang}
              onChangePreviewLang={(lang) => {
                setPreviewLangOverridden(true);
                setPreviewLang(lang);
              }}
              showEditorial={showEditorialPreview}
              onToggleEditorial={() => setShowEditorialPreview((v) => !v)}
              hideHeader
              activePaneTab={previewPaneTab}
              uiLang={uiLang}
            />
          </div>
          <PreviewScrollRail
            containerRef={previewScrollRef}
            contentKey={previewContentKey}
            lang={uiLang}
          />
        </div>
      </aside>
    </div>
  );
}
