'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  defaultKompleks1234Payload,
  defaultKompleksBsPayload,
  defaultSebabAkibatPayload,
  getEssayRubricTemplate,
  MAX_BS_STATEMENTS,
  MIN_BS_STATEMENTS,
  normalizeQuestionFormat,
  parseKompleks1234Payload,
  parseKompleksBsPayload,
  parseSebabAkibatPayload,
  resizeBsSequence,
  type Kompleks1234Payload,
  type KompleksBsPayload,
  type SebabAkibatPayload,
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
  getContestQuestionDraftKey,
  readLocalDraft,
  writeLocalDraft,
} from '@/lib/editor-draft';
import {
  defaultAnswerKey,
  derivePublicSpec,
  validateAnswerKey,
  validateEssayRubric,
} from '@/lib/problemSpec';
import { normalizeDiagramConfig, type AnyDiagramConfig } from '@/lib/universal-graph';
import { ALL_DOMAINS, domainLabel, pick } from '@/lib/i18n/dictionary';
import { sanitizeProblemTitlePair } from '@/lib/localize';
import {
  fetchProblemEditorial,
  normalizeProblemRow,
  SAFE_PROBLEM_COLUMNS,
  SAFE_PROBLEM_COLUMNS_LEGACY,
} from '@/lib/problems-api';
import { invalidateCachePrefix } from '@/lib/client-cache';
import {
  computeDroppedMediaPaths,
  extractProblemMediaPaths,
  requestOrphanMediaCleanup,
} from '@/lib/image-upload';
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
  contestId?: string | null;
  editProblemId?: string | null;
  defaultPoints?: number;
  onSaved: (summary: SavedContestQuestionSummary) => void;
}

interface ContestQuestionDraftSnapshot {
  code: string;
  domain: EconomicsDomain;
  format: 'MCQ' | 'ESSAY';
  questionFormat: QuestionFormat;
  rating: number;
  points: number;
  source: string;
  titleId: string;
  titleEn: string;
  bodyId: string;
  bodyEn: string;
  editorialId: string;
  editorialEn: string;
  sebabPayload: SebabAkibatPayload;
  k1234Payload: Kompleks1234Payload;
  kbsPayload: KompleksBsPayload;
  essayParts: EssaySubQuestionPublic[];
  essayPartKeys: EssaySubQuestionKey[];
  answerKey: AnswerKey;
  statementDiagram: AnyDiagramConfig | null;
  editorialDiagram: AnyDiagramConfig | null;
}

const DOMAINS: EconomicsDomain[] = ALL_DOMAINS;

function generateContestQuestionCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `CNT-${num}`;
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

export function EmbeddedQuestionDrawer({
  open,
  onClose,
  contestId = null,
  editProblemId = null,
  defaultPoints = 100,
  onSaved,
}: EmbeddedQuestionDrawerProps) {
  const { supabase, user, isAdmin, uiLang } = useAuth();

  const [mounted, setMounted] = useState(false);
  const [loadingExisting, setLoadingExisting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const [adminConfirmLockedEdit, setAdminConfirmLockedEdit] = useState(false);
  const [adminAuditReason, setAdminAuditReason] = useState('');
  const [editLang, setEditLang] = useState<UiLanguage>(uiLang);
  const [previewLang, setPreviewLang] = useState<UiLanguage>(uiLang);
  const [showPreview, setShowPreview] = useState(true);
  const [showEditorialPreview, setShowEditorialPreview] = useState(false);
  const [previewPaneTab, setPreviewPaneTab] = useState<'preview' | 'editorial'>('preview');
  const [mobilePane, setMobilePane] = useState<'editor' | 'preview'>('editor');
  const [draftRestored, setDraftRestored] = useState(false);
  const [isDirty, setIsDirty] = useState(false);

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

  const [essayParts, setEssayParts] = useState<EssaySubQuestionPublic[]>([]);
  const [essayPartKeys, setEssayPartKeys] = useState<EssaySubQuestionKey[]>([]);
  const [hasLegacyModelAnswer, setHasLegacyModelAnswer] = useState(false);

  const [answerKey, setAnswerKey] = useState<AnswerKey>(() => defaultAnswerKey('MCQ', 'standard'));
  const [statementDiagram, setStatementDiagram] = useState<AnyDiagramConfig | null>(null);
  const [editorialDiagram, setEditorialDiagram] = useState<AnyDiagramConfig | null>(null);

  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const editorialRef = useRef<HTMLTextAreaElement>(null);
  const previewScrollRef = useRef<HTMLDivElement>(null);
  const hydratedRef = useRef(false);
  const trackedMediaPathsRef = useRef<Set<string>>(new Set());
  const trackUploadedMedia = useCallback((path: string) => {
    trackedMediaPathsRef.current.add(path);
  }, []);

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

  const draftKey = useMemo(
    () => (user?.id ? getContestQuestionDraftKey(user.id, contestId, editProblemId) : ''),
    [user?.id, contestId, editProblemId]
  );

  useEffect(() => {
    setMounted(true);
  }, []);

  const resetToFreshDefaults = useCallback(() => {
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
    setEssayParts([]);
    setEssayPartKeys([]);
    setHasLegacyModelAnswer(false);
    setAnswerKey(defaultAnswerKey('MCQ', 'standard'));
    setStatementDiagram(null);
    setEditorialDiagram(null);
    setDraftRestored(false);
    setIsDirty(false);
  }, [defaultPoints]);

  const applyDraftSnapshot = useCallback((snap: Partial<ContestQuestionDraftSnapshot>) => {
    if (typeof snap.code === 'string' && snap.code.trim()) setCode(snap.code);
    if (snap.domain) setDomain(snap.domain);
    if (snap.format === 'MCQ' || snap.format === 'ESSAY') setFormat(snap.format);
    if (snap.questionFormat) setQuestionFormat(snap.questionFormat);
    if (typeof snap.rating === 'number') setRating(snap.rating);
    if (typeof snap.points === 'number') setPoints(snap.points);
    if (typeof snap.source === 'string') setSource(snap.source);
    if (typeof snap.titleId === 'string') setTitleId(snap.titleId);
    if (typeof snap.titleEn === 'string') setTitleEn(snap.titleEn);
    if (typeof snap.bodyId === 'string') setBodyId(snap.bodyId);
    if (typeof snap.bodyEn === 'string') setBodyEn(snap.bodyEn);
    if (typeof snap.editorialId === 'string') setEditorialId(snap.editorialId);
    if (typeof snap.editorialEn === 'string') setEditorialEn(snap.editorialEn);
    if (snap.sebabPayload) setSebabPayload(snap.sebabPayload);
    if (snap.k1234Payload) setK1234Payload(snap.k1234Payload);
    if (snap.kbsPayload) setKbsPayload(snap.kbsPayload);
    if (Array.isArray(snap.essayParts)) setEssayParts(normalizeEssayParts(snap.essayParts));
    if (Array.isArray(snap.essayPartKeys)) setEssayPartKeys(normalizeEssayPartKeys(snap.essayPartKeys));
    if (snap.answerKey) setAnswerKey(snap.answerKey);
    if (snap.statementDiagram !== undefined) setStatementDiagram(snap.statementDiagram);
    if (snap.editorialDiagram !== undefined) setEditorialDiagram(snap.editorialDiagram);
  }, []);

  // Load existing problem or hydrate local draft when modal opens
  useEffect(() => {
    if (!open) {
      hydratedRef.current = false;
      return;
    }
    setError(null);
    setEditLang(uiLang);
    setPreviewLang(uiLang);
    setDraftRestored(false);
    setIsDirty(false);
    setIsLocked(false);
    setAdminConfirmLockedEdit(false);
    setAdminAuditReason('');
    hydratedRef.current = false;

    if (!editProblemId || !supabase) {
      trackedMediaPathsRef.current = new Set();
      resetToFreshDefaults();
      const savedDraft = draftKey ? readLocalDraft<ContestQuestionDraftSnapshot>(draftKey) : null;
      if (savedDraft) {
        applyDraftSnapshot(savedDraft);
        setDraftRestored(true);
        setIsDirty(true);
      }
      setLoadingExisting(false);
      window.requestAnimationFrame(() => {
        hydratedRef.current = true;
      });
      return;
    }

    let cancelled = false;
    setLoadingExisting(true);
    const loadProblemRow = async () => {
      let res = await supabase
        .from('problems_public')
        .select(SAFE_PROBLEM_COLUMNS)
        .eq('id', editProblemId)
        .maybeSingle();
      if (res.error && /problems_public|essay_parts|is_official/i.test(res.error.message)) {
        res = await supabase
          .from('problems')
          .select(SAFE_PROBLEM_COLUMNS)
          .eq('id', editProblemId)
          .maybeSingle();
        if (res.error && /essay_parts|is_official/i.test(res.error.message)) {
          res = await supabase
            .from('problems')
            .select(SAFE_PROBLEM_COLUMNS_LEGACY)
            .eq('id', editProblemId)
            .maybeSingle();
        }
      }
      return res;
    };
    Promise.all([
      loadProblemRow(),
      supabase.from('problem_keys').select('answer_key').eq('problem_id', editProblemId).maybeSingle(),
      fetchProblemEditorial(supabase, editProblemId),
      fetch(`/api/problems/${editProblemId}`, { method: 'GET' })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null) as Promise<{ is_locked?: boolean } | null>,
    ])
      .then(([pRes, kRes, edRes, lockInfo]) => {
        if (cancelled) return;
        setIsLocked(Boolean(lockInfo?.is_locked));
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
        trackedMediaPathsRef.current = new Set(
          extractProblemMediaPaths([
            p.statements.id?.body,
            p.statements.en?.body,
            edRes.editorial_id,
            edRes.editorial_en,
            JSON.stringify(p.format_payload ?? ''),
            JSON.stringify(p.essay_parts ?? ''),
          ])
        );
        setStatementDiagram(normalizeDiagramConfig(p.statement_diagram_config));
        setEditorialDiagram(normalizeDiagramConfig(edRes.diagram_config));

        if (qf === 'sebab_akibat') setSebabPayload(parseSebabAkibatPayload(p.format_payload));
        if (qf === 'kompleks_1234') setK1234Payload(parseKompleks1234Payload(p.format_payload));
        if (qf === 'kompleks_bs') setKbsPayload(parseKompleksBsPayload(p.format_payload));

        const parts = effFormat === 'ESSAY' ? normalizeEssayParts(p.essay_parts) : [];
        const keys = effFormat === 'ESSAY' ? normalizeEssayPartKeys(edRes.essay_part_keys) : [];
        setEssayParts(parts);
        setEssayPartKeys(keys);

        const keyData = (kRes.data?.answer_key as AnswerKey | undefined) ?? defaultAnswerKey(effFormat, qf);
        if (keyData.format === 'ESSAY') {
          const maId = edRes.model_answer_id ?? keyData.modelAnswerId ?? '';
          const maEn = edRes.model_answer_en ?? keyData.modelAnswerEn ?? '';
          setHasLegacyModelAnswer(parts.length === 0 && Boolean(maId.trim() || maEn.trim()));
          setAnswerKey({ ...keyData, modelAnswerId: maId, modelAnswerEn: maEn });
        } else {
          setHasLegacyModelAnswer(false);
          setAnswerKey(keyData);
        }

        // Hydrate any unsaved local draft over server state
        const savedDraft = draftKey ? readLocalDraft<ContestQuestionDraftSnapshot>(draftKey) : null;
        if (savedDraft) {
          applyDraftSnapshot(savedDraft);
          setDraftRestored(true);
          setIsDirty(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingExisting(false);
          window.requestAnimationFrame(() => {
            hydratedRef.current = true;
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, editProblemId, supabase, defaultPoints, uiLang, draftKey, resetToFreshDefaults, applyDraftSnapshot]);

  // Debounced (800ms) localStorage autosave
  useEffect(() => {
    if (!open || !draftKey || !hydratedRef.current || loadingExisting) return;
    setIsDirty(true);
    const timer = window.setTimeout(() => {
      writeLocalDraft<ContestQuestionDraftSnapshot>(draftKey, {
        code,
        domain,
        format,
        questionFormat,
        rating,
        points,
        source,
        titleId,
        titleEn,
        bodyId,
        bodyEn,
        editorialId,
        editorialEn,
        sebabPayload,
        k1234Payload,
        kbsPayload,
        essayParts,
        essayPartKeys,
        answerKey,
        statementDiagram,
        editorialDiagram,
      });
    }, EDITOR_DRAFT_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [
    open,
    draftKey,
    loadingExisting,
    code,
    domain,
    format,
    questionFormat,
    rating,
    points,
    source,
    titleId,
    titleEn,
    bodyId,
    bodyEn,
    editorialId,
    editorialEn,
    sebabPayload,
    k1234Payload,
    kbsPayload,
    essayParts,
    essayPartKeys,
    answerKey,
    statementDiagram,
    editorialDiagram,
  ]);

  const requestClose = useCallback(() => {
    if (saving) return;
    if (isDirty) {
      const ok = window.confirm(
        pick(
          uiLang,
          'Anda memiliki perubahan yang belum disimpan. Tutup jendela ini? (Draf lokal tetap tersimpan.)',
          'You have unsaved changes. Close this modal? (Your local draft will remain saved.)'
        )
      );
      if (!ok) return;
    }
    onClose();
  }, [saving, isDirty, uiLang, onClose]);

  // Lock body scroll & bind Escape key cleanly while mounted
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        requestClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, requestClose]);

  const handleClearDraft = () => {
    if (draftKey) clearLocalDraft(draftKey);
    resetToFreshDefaults();
  };

  const handleSelectFormat = (nextCat: 'MCQ' | 'ESSAY', nextQf: QuestionFormat) => {
    const switchingCategory = nextCat !== format;
    setFormat(nextCat);
    setQuestionFormat(nextQf);

    if (nextCat === 'MCQ') {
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
      if (switchingCategory || answerKey.format !== 'ESSAY') {
        setAnswerKey(defaultAnswerKey('ESSAY', nextQf));
      }
      if (essayParts.length === 0) {
        const init = createInitialEssayParts();
        setEssayParts(init.parts);
        setEssayPartKeys(init.keys);
        setHasLegacyModelAnswer(false);
      }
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

  const isMultiPartMode = format === 'ESSAY' && essayParts.length > 0;
  const essayPartsValidation = useMemo(
    () => (isMultiPartMode ? validateEssaySubQuestions(essayParts, editLang) : null),
    [isMultiPartMode, essayParts, editLang]
  );
  const rubricValidation = useMemo(
    () => (answerKey.format === 'ESSAY' ? validateEssayRubric(answerKey.criteria) : null),
    [answerKey]
  );

  // Bilingual 4-point completeness checks (ID & EN)
  const computeLangChecks = (lang: UiLanguage) => {
    const hasTitle = (lang === 'id' ? titleId : titleEn).trim().length > 0;
    const bodyText = (lang === 'id' ? bodyId : bodyEn).trim();
    let hasStatementOrParts = false;
    if (format === 'ESSAY') {
      hasStatementOrParts = isMultiPartMode
        ? essayParts.every((p) => (lang === 'id' ? p.prompt_id : p.prompt_en).trim().length > 0)
        : bodyText.length > 0;
    } else if (questionFormat === 'sebab_akibat') {
      hasStatementOrParts =
        sebabPayload.statement[lang].trim().length > 0 &&
        sebabPayload.reason[lang].trim().length > 0;
    } else if (questionFormat === 'kompleks_1234') {
      hasStatementOrParts = k1234Payload.statements.every((s) => s[lang].trim().length > 0);
    } else if (questionFormat === 'kompleks_bs') {
      hasStatementOrParts = kbsPayload.statements.every((s) => s[lang].trim().length > 0);
    } else {
      hasStatementOrParts = bodyText.length > 0;
    }

    let hasKeyOrRubric = false;
    if (answerKey.format === 'MCQ') {
      if (questionFormat === 'kompleks_bs') {
        hasKeyOrRubric = Boolean(answerKey.bsSequence && answerKey.bsSequence.length === kbsPayload.statements.length);
      } else {
        const optsOk = answerKey.options.every((o) => (lang === 'id' ? o.labelId : o.labelEn).trim().length > 0);
        hasKeyOrRubric = answerKey.correctOptionIds.length > 0 && optsOk;
      }
    } else if (answerKey.format === 'ESSAY') {
      const titlesOk = answerKey.criteria.every((c) => (lang === 'id' ? c.titleId : c.titleEn).trim().length > 0);
      hasKeyOrRubric = Boolean(rubricValidation?.valid) && titlesOk;
    }

    const hasEditorial = (lang === 'id' ? editorialId : editorialEn).trim().length > 0;

    return buildCompletenessChecks({
      title: hasTitle,
      statementOrParts: hasStatementOrParts,
      keyOrRubric: hasKeyOrRubric,
      editorial: hasEditorial,
    });
  };

  const idChecks = computeLangChecks('id');
  const enChecks = computeLangChecks('en');

  const essayBlocksSave =
    format === 'ESSAY' &&
    ((isMultiPartMode && !essayPartsValidation?.valid) || Boolean(rubricValidation && !rubricValidation.valid));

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

    if (isMultiPartMode && essayPartsValidation && !essayPartsValidation.valid) {
      if (essayPartsValidation.totalPoints !== 100) {
        setError(
          pick(
            uiLang,
            'Total poin sub-pertanyaan harus tepat 100.',
            'Sub-question points must total exactly 100.'
          )
        );
      } else {
        setError(
          pick(
            uiLang,
            'Setiap sub-pertanyaan esai harus memiliki isi pertanyaan.',
            'Every essay sub-question must have a non-empty prompt.'
          )
        );
      }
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

    const titleCheck = sanitizeProblemTitlePair(titleId, titleEn, trimmedCode);
    if (!titleCheck.valid) {
      setError(uiLang === 'id' ? titleCheck.message_id : titleCheck.message_en);
      return;
    }

    setSaving(true);
    try {
      const publicSpec = derivePublicSpec(answerKey);
      const statementsPayload = {
        id: { title: titleCheck.title_id ?? '', body: bodyId.trim() },
        en: { title: titleCheck.title_en ?? '', body: bodyEn.trim() },
      };

      const essayPartsPayload = format === 'ESSAY' && essayParts.length > 0 ? essayParts : null;

      const problemRow = {
        code: trimmedCode,
        author_id: user.id,
        domain,
        tags: [] as string[],
        format,
        question_format: questionFormat,
        format_payload: activeFormatPayload,
        essay_parts: essayPartsPayload,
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
        const res = await fetch(`/api/problems/${editProblemId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            problem: {
              ...problemRow,
              editorials: {},
              diagram_config: null,
            },
            answerKey,
            editorial: {
              editorialId: editorialId.trim(),
              editorialEn: editorialEn.trim(),
              diagramConfig: editorialDiagram,
              hasEditorialDiagram: true,
              modelAnswerId: answerKey.format === 'ESSAY' ? answerKey.modelAnswerId : null,
              modelAnswerEn: answerKey.format === 'ESSAY' ? answerKey.modelAnswerEn : null,
              essayPartKeys: format === 'ESSAY' ? essayPartKeys : null,
              hasEssayPartKeys: format === 'ESSAY',
            },
            confirmLockedEdit: isLocked && isAdmin ? adminConfirmLockedEdit : undefined,
            auditReason: isLocked && isAdmin ? adminAuditReason.trim() : undefined,
          }),
        });
        const resp = (await res.json().catch(() => ({}))) as {
          error?: string;
          message_en?: string;
          message_id?: string;
        };
        if (!res.ok) {
          if (resp.error === 'PROBLEM_LOCKED_HAS_SUBMISSIONS') {
            setIsLocked(true);
          }
          throw new Error(
            (uiLang === 'id' ? resp.message_id : resp.message_en) ||
              resp.error ||
              'Failed to update contest question.'
          );
        }
      } else {
        const res = await fetch('/api/problems', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            problem: {
              ...problemRow,
              editorials: {},
              diagram_config: null,
            },
            answerKey,
            editorial: {
              editorialId: editorialId.trim(),
              editorialEn: editorialEn.trim(),
              diagramConfig: editorialDiagram,
              modelAnswerId: answerKey.format === 'ESSAY' ? answerKey.modelAnswerId : null,
              modelAnswerEn: answerKey.format === 'ESSAY' ? answerKey.modelAnswerEn : null,
              essayPartKeys: format === 'ESSAY' ? essayPartKeys : null,
            },
          }),
        });
        const resp = (await res.json().catch(() => ({}))) as {
          id?: string;
          error?: string;
          message_en?: string;
          message_id?: string;
        };
        if (!res.ok || !resp.id) {
          throw new Error(
            (uiLang === 'id' ? resp.message_id : resp.message_en) ||
              resp.error ||
              'Failed to save contest question.'
          );
        }
        savedId = resp.id;
      }

      if (draftKey) clearLocalDraft(draftKey);
      setIsDirty(false);

      const currentMediaTexts = [
        statementsPayload.id.body,
        statementsPayload.en.body,
        editorialId.trim(),
        editorialEn.trim(),
        JSON.stringify(activeFormatPayload ?? ''),
        JSON.stringify(essayPartsPayload ?? ''),
      ];
      const droppedMedia = computeDroppedMediaPaths(trackedMediaPathsRef.current, currentMediaTexts);
      if (droppedMedia.length > 0) {
        void requestOrphanMediaCleanup(droppedMedia);
      }
      trackedMediaPathsRef.current = new Set(extractProblemMediaPaths(currentMediaTexts));
      invalidateCachePrefix('problems:');
      invalidateCachePrefix('contests:');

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

  if (!open || !mounted) return null;

  const domainOptions: EditorialSelectOption<EconomicsDomain>[] = DOMAINS.map((d) => ({
    value: d,
    label: domainLabel(uiLang, d),
  }));

  const partTargetOptions: EditorialSelectOption<string>[] = [
    { value: '__overall__', label: pick(uiLang, 'Keseluruhan Esai', 'Overall Essay') },
    ...essayParts.map((p) => ({
      value: p.id,
      label: pick(uiLang, `Bagian ${p.label})`, `Part ${p.label})`),
    })),
  ];

  const activeTitle = editLang === 'id' ? titleId : titleEn;
  const activeBody = editLang === 'id' ? bodyId : bodyEn;
  const activeEditorial = editLang === 'id' ? editorialId : editorialEn;
  const previewContentKey = `${previewPaneTab}:${previewLang}:${format}:${questionFormat}:${essayParts.length}:${bodyId.length}:${bodyEn.length}:${editorialId.length}:${editorialEn.length}`;

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={
          editProblemId
            ? pick(uiLang, 'Edit Soal Kontes', 'Edit Contest Question')
            : pick(uiLang, 'Buat Soal Kontes Baru', 'Create New Contest Question')
        }
        className="relative flex max-h-[calc(100dvh-1.5rem)] w-full max-w-6xl flex-col overflow-hidden rounded-[2px] border border-line-strong bg-canvas sm:max-h-[calc(100dvh-3rem)]"
      >
        {/* Child 1: Fixed Modal Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-[var(--bg-surface)] px-4 py-3 sm:px-6 sm:py-4">
          <div className="min-w-0">
            <div className="mono flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-gold">
              <Lock className="h-3 w-3 shrink-0" strokeWidth={1.75} />
              <span className="truncate">
                {pick(uiLang, 'SOAL KHUSUS KONTES', 'CONTEST-ONLY QUESTION')}
              </span>
              <span className="rounded-[2px] border border-gold/40 bg-gold/10 px-1.5 py-0.5 text-gold">
                {code || 'CNT-0000'}
              </span>
            </div>
            <h2 className="mt-0.5 font-serif text-lg font-medium text-fg">
              {editProblemId
                ? pick(uiLang, 'Edit Soal Kontes', 'Edit Contest Question')
                : pick(uiLang, 'Buat Soal Kontes Baru', 'Create New Contest Question')}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-[2px] border border-line bg-canvas text-xs">
              <button
                type="button"
                onClick={() => {
                  setEditLang('id');
                  setPreviewLang('id');
                }}
                className={`min-h-[36px] px-2.5 py-1 font-semibold transition-colors ${
                  editLang === 'id' ? 'bg-panel-alt text-gold' : 'text-muted hover:text-fg'
                }`}
              >
                ID
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditLang('en');
                  setPreviewLang('en');
                }}
                className={`min-h-[36px] border-l border-line px-2.5 py-1 font-semibold transition-colors ${
                  editLang === 'en' ? 'bg-panel-alt text-gold' : 'text-muted hover:text-fg'
                }`}
              >
                EN
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowPreview((v) => !v)}
              className={`btn-ghost min-h-[40px] px-2.5 py-1.5 text-xs ${
                showPreview ? 'border-gold text-gold' : ''
              }`}
            >
              <Eye className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span className="hidden sm:inline">{pick(uiLang, 'Pratinjau', 'Preview')}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={
                saving ||
                loadingExisting ||
                essayBlocksSave ||
                (isLocked && !isAdmin) ||
                (isLocked && isAdmin && (!adminConfirmLockedEdit || adminAuditReason.trim().length < 5))
              }
              className="btn-gold min-h-[40px] px-3.5 py-1.5 text-xs"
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
              onClick={requestClose}
              disabled={saving}
              aria-label="Close"
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-line-strong hover:text-fg"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {/* Child 2: Independent Two-Column Split Modal Body (Desktop >= 1024px) & 2-Tab Mobile */}
        <div
          className={`min-h-0 flex-1 overflow-y-auto peak-scrollbar lg:overflow-hidden ${
            showPreview ? 'lg:grid lg:grid-cols-12' : 'flex flex-col'
          }`}
        >
          {/* Mobile & Tablet (< 1024px) Sticky 2-Tab Editor | Preview Toggle */}
          {showPreview && (
            <div
              className="sticky top-0 z-20 flex border-b border-line bg-canvas lg:hidden"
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
          )}

          {/* Left Editor Column (independently scrollable on desktop) */}
          <div
            className={`min-h-0 flex-col ${
              showPreview ? 'lg:col-span-7 lg:flex' : 'flex flex-1'
            } ${showPreview && mobilePane === 'preview' ? 'hidden' : 'flex'}`}
          >
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain peak-scrollbar px-4 py-4 sm:px-6 sm:py-5">
            {/* Post-Submission Edit Lock Banner */}
            {isLocked && !isAdmin && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-[2px] border border-[#C95B4C] bg-[#C95B4C]/10 px-3.5 py-2.5 text-xs text-[#C95B4C]"
              >
                <Lock className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
                <span>
                  {pick(
                    uiLang,
                    'Soal ini terkunci karena sudah memiliki kiriman jawaban. Pengeditan dinonaktifkan untuk menjaga keadilan penilaian.',
                    'This problem is locked because submissions already exist. Editing is disabled to protect grading integrity.'
                  )}
                </span>
              </div>
            )}
            {isLocked && isAdmin && (
              <div
                role="alert"
                className="space-y-2.5 rounded-[2px] border border-[#C95B4C] bg-[#C95B4C]/10 px-3.5 py-3 text-xs"
              >
                <div className="flex items-start gap-2 font-medium text-[#C95B4C]">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
                  <span>
                    {pick(
                      uiLang,
                      'Peringatan: Soal ini sudah memiliki kiriman jawaban. Mengubah soal atau kunci jawaban dapat memengaruhi penilaian historis.',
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
                <input
                  type="text"
                  value={adminAuditReason}
                  onChange={(e) => setAdminAuditReason(e.target.value)}
                  placeholder={pick(
                    uiLang,
                    'Alasan perubahan (min. 5 karakter)',
                    'Reason for edit (min. 5 characters)'
                  )}
                  className="input text-xs"
                />
              </div>
            )}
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

            {/* Shared Bilingual Completeness Bar */}
            <BilingualCompletenessBar
              idChecks={idChecks}
              enChecks={enChecks}
              activeLang={editLang}
              onSelectLang={(lang) => {
                setEditLang(lang);
                setPreviewLang(lang);
              }}
              uiLang={uiLang}
              compact
            />

            {error && (
              <div className="border-l-2 border-wa bg-wa/10 px-3.5 py-2.5 text-xs text-wa">
                {error}
              </div>
            )}

            {loadingExisting ? (
              <div className="flex min-h-[260px] items-center justify-center text-xs text-muted">
                {pick(uiLang, 'Memuat data soal…', 'Loading question data…')}
              </div>
            ) : (
              <div>
                <div className="min-w-0 space-y-5">
                  {/* Unified Question Format Selector (Zero separate TYPE dropdown) */}
                  <div className="mt-0">
                    <QuestionFormatSelector
                      activeCategory={format}
                      activeFormat={questionFormat}
                      uiLang={uiLang}
                      onSelect={handleSelectFormat}
                    />
                  </div>

                  {/* Metadata Grid: CODE | CONTEST PTS | RATING | DOMAIN | SOURCE */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
                      <label className="label">{pick(uiLang, 'Poin Kontes', 'Contest Pts')}</label>
                      <input
                        type="number"
                        min={1}
                        max={1000}
                        value={points}
                        onChange={(e) => setPoints(Number(e.target.value) || 100)}
                        className="input mono tabular-nums text-xs"
                      />
                    </div>
                    <div>
                      <label className="label">{pick(uiLang, 'Rating (600-2600)', 'Rating (600-2600)')}</label>
                      <input
                        type="number"
                        min={600}
                        max={2600}
                        step={50}
                        value={rating}
                        onChange={(e) => setRating(Number(e.target.value) || 1300)}
                        className="input mono tabular-nums text-xs"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="label">{pick(uiLang, 'Domain', 'Domain')}</label>
                      <EditorialSelect
                        value={domain}
                        options={domainOptions}
                        onChange={setDomain}
                      />
                    </div>
                    <div>
                      <label className="label">
                        {pick(uiLang, 'Sumber / Atribusi', 'Source / Attribution')}
                      </label>
                      <input
                        type="text"
                        value={source}
                        onChange={(e) => setSource(e.target.value)}
                        placeholder={pick(uiLang, 'Orisinal / Tim Kontes', 'Original / Contest Team')}
                        className="input text-xs"
                      />
                    </div>
                  </div>

                  {/* Title & Statement / Case Shared Context */}
                  <div className="space-y-4 border-t border-line pt-4">
                    <div>
                      <label className="label">
                        {pick(
                          uiLang,
                          `Judul Soal (${editLang.toUpperCase()})`,
                          `Question Title (${editLang.toUpperCase()})`
                        )}
                      </label>
                      <input
                        type="text"
                        value={activeTitle}
                        onChange={(e) =>
                          editLang === 'id'
                            ? setTitleId(e.target.value)
                            : setTitleEn(e.target.value)
                        }
                        placeholder={pick(
                          editLang,
                          'Contoh: Keseimbangan Monopoli & Pajak Spesifik',
                          'e.g., Monopoly Equilibrium & Per-Unit Tax'
                        )}
                        className="input text-base md:text-sm"
                      />
                    </div>

                    <div>
                      <label className="label mb-0.5">
                        {format === 'ESSAY'
                          ? pick(
                              uiLang,
                              `Konteks Kasus / Informasi Bersama (${editLang.toUpperCase()})`,
                              `Case / Shared Context (${editLang.toUpperCase()})`
                            )
                          : pick(
                              uiLang,
                              `Narasi Soal (${editLang.toUpperCase()})`,
                              `Problem Statement (${editLang.toUpperCase()})`
                            )}
                      </label>
                      {format === 'ESSAY' && (
                        <p className="mb-1.5 text-[11px] text-subtle">
                          {pick(
                            uiLang,
                            'Skenario bersama, tabel data, rumus, dan diagram ujian opsional.',
                            'Shared scenario, data tables, formulas, and optional exam diagram.'
                          )}
                        </p>
                      )}
                      <RichTextToolbar
                        value={activeBody}
                        onChange={(next) =>
                          editLang === 'id' ? setBodyId(next) : setBodyEn(next)
                        }
                        textareaRef={bodyRef}
                        uiLang={uiLang}
                        contentLang={editLang}
                        supabase={supabase}
                        userId={user?.id}
                        problemId={editProblemId ?? contestId ?? 'contest'}
                        onMediaUploaded={trackUploadedMedia}
                      />
                      <textarea
                        ref={bodyRef}
                        rows={5}
                        value={activeBody}
                        onChange={(e) =>
                          editLang === 'id'
                            ? setBodyId(e.target.value)
                            : setBodyEn(e.target.value)
                        }
                        placeholder={pick(
                          editLang,
                          'Tulis narasi soal, data, atau rumus di sini…',
                          'Write the question context, data, or formulas here…'
                        )}
                        className="input peak-scrollbar text-base leading-relaxed md:text-sm"
                      />
                      <MathWarningBanner value={activeBody} uiLang={uiLang} />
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

                  {/* MCQ Subsection Builders */}
                  {format === 'MCQ' && questionFormat === 'sebab_akibat' && (
                    <div className="space-y-3 rounded-[2px] border border-line bg-panel/40 p-4">
                      <div>
                        <label className="label">
                          {pick(
                            uiLang,
                            `Pernyataan (${editLang.toUpperCase()})`,
                            `Statement (${editLang.toUpperCase()})`
                          )}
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
                          className="input text-base md:text-sm"
                        />
                        <MathWarningBanner value={sebabPayload.statement[editLang]} uiLang={uiLang} />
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
                          {pick(
                            uiLang,
                            `Alasan (${editLang.toUpperCase()})`,
                            `Reason (${editLang.toUpperCase()})`
                          )}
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
                          className="input text-base md:text-sm"
                        />
                        <MathWarningBanner value={sebabPayload.reason[editLang]} uiLang={uiLang} />
                      </div>
                    </div>
                  )}

                  {format === 'MCQ' && questionFormat === 'kompleks_1234' && (
                    <div className="space-y-2.5 rounded-[2px] border border-line bg-panel/40 p-4">
                      <label className="label">
                        {pick(
                          uiLang,
                          `Pernyataan (1)–(4) (${editLang.toUpperCase()})`,
                          `Statements (1)–(4) (${editLang.toUpperCase()})`
                        )}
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
                            className="input text-base md:text-sm"
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  {format === 'MCQ' && questionFormat === 'kompleks_bs' && answerKey.format === 'MCQ' && (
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
                              className="input flex-1 text-base md:text-xs"
                            />
                            <div className="inline-flex rounded-[2px] border border-line text-[11px]">
                              <button
                                type="button"
                                onClick={() => {
                                  const chars = seq.split('');
                                  chars[idx] = 'T';
                                  const nextSeq = chars.join('');
                                  setAnswerKey({
                                    ...answerKey,
                                    bsSequence: nextSeq,
                                    correctOptionIds: [nextSeq],
                                  });
                                }}
                                className={`min-h-[36px] px-2.5 py-1 font-medium ${
                                  isTrue ? 'bg-ac text-[#111410]' : 'text-muted'
                                }`}
                              >
                                {pick(uiLang, 'Benar', 'True')}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const chars = seq.split('');
                                  chars[idx] = 'F';
                                  const nextSeq = chars.join('');
                                  setAnswerKey({
                                    ...answerKey,
                                    bsSequence: nextSeq,
                                    correctOptionIds: [nextSeq],
                                  });
                                }}
                                className={`min-h-[36px] border-l border-line px-2.5 py-1 font-medium ${
                                  !isTrue ? 'bg-wa text-[#F0EDE4]' : 'text-muted'
                                }`}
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
                                  setAnswerKey({
                                    ...answerKey,
                                    bsSequence: nextSeq,
                                    correctOptionIds: [nextSeq],
                                  });
                                }}
                                className="p-1.5 text-subtle hover:text-wa"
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

                  {/* MCQ Options & Answer Key */}
                  {format === 'MCQ' && answerKey.format === 'MCQ' && questionFormat !== 'kompleks_bs' && (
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
                          const lockedStandard =
                            questionFormat === 'sebab_akibat' || questionFormat === 'kompleks_1234';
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
                                  setAnswerKey({ ...answerKey, correctOptionIds: [opt.id] })
                                }
                                title={pick(uiLang, 'Tandai sebagai kunci benar', 'Mark as correct answer')}
                                className={`mono h-7 w-7 shrink-0 rounded-[2px] border text-xs font-semibold ${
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
                                className={`input flex-1 text-base md:text-xs ${
                                  lockedStandard ? 'opacity-80' : ''
                                }`}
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

                  {/* ESSAY Split Section 2: Multi-Part Sub-Questions Editor */}
                  {format === 'ESSAY' && (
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
                              'Esai tunggal lama aktif. Anda dapat mengubahnya menjadi esai multi-bagian (a, b, c…).',
                              'Legacy single-part essay mode active. You can convert it to structured multi-part sub-questions (a, b, c…).'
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

                      {/* Essay Rubric Criteria with "Applies to" Target */}
                      {answerKey.format === 'ESSAY' && (
                        <div className="space-y-3 border-t border-line pt-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="label mb-0">
                              {pick(uiLang, 'Rubrik Penilaian Esai', 'Essay Grading Rubric')}
                            </label>
                            <div className="flex items-center gap-2">
                              <span
                                className={`mono tabular-nums text-xs font-semibold ${
                                  rubricValidation?.isSumExactly100 ? 'text-ac' : 'text-wa'
                                }`}
                              >
                                {pick(
                                  uiLang,
                                  `Total Rubrik: ${rubricValidation?.totalPoints ?? 0} / 100 poin`,
                                  `Rubric Total: ${rubricValidation?.totalPoints ?? 0} / 100 pts`
                                )}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const sub =
                                    questionFormat === 'derivation' ? 'derivation' : 'case_analysis';
                                  setAnswerKey({
                                    ...answerKey,
                                    criteria: getEssayRubricTemplate(sub),
                                  });
                                }}
                                className="btn-ghost px-2 py-1 text-[11px]"
                              >
                                <RotateCcw className="h-3 w-3" />
                                <span>{pick(uiLang, 'Atur Ulang Templat Rubrik', 'Reset Rubric Template')}</span>
                              </button>
                            </div>
                          </div>

                          <div className="space-y-2.5">
                            {answerKey.criteria.map((c, idx) => {
                              const currentTarget = c.partId ?? c.part_id ?? '__overall__';
                              return (
                                <div
                                  key={c.id}
                                  className="space-y-2 rounded-[2px] border border-line bg-panel/40 p-3"
                                >
                                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                                    <div className="sm:col-span-6">
                                      <label className="label text-[10px]">
                                        {pick(uiLang, 'Kriteria', 'Criterion')}
                                      </label>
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
                                          setAnswerKey({
                                            ...answerKey,
                                            criteria: answerKey.criteria.map((row, rIdx) =>
                                              rIdx === idx
                                                ? { ...row, partId: nextPartId, part_id: nextPartId }
                                                : row
                                            ),
                                          });
                                        }}
                                      />
                                    </div>
                                    <div className="flex items-end gap-1.5 sm:col-span-2">
                                      <div className="flex-1">
                                        <label className="label text-[10px]">
                                          {pick(uiLang, 'Poin', 'Pts')}
                                        </label>
                                        <input
                                          type="number"
                                          min={1}
                                          max={100}
                                          value={c.maxPoints}
                                          onChange={(e) => {
                                            const pts = Math.max(1, Number(e.target.value) || 1);
                                            setAnswerKey({
                                              ...answerKey,
                                              criteria: answerKey.criteria.map((row, rIdx) =>
                                                rIdx === idx ? { ...row, maxPoints: pts } : row
                                              ),
                                            });
                                          }}
                                          className="input mono tabular-nums text-xs"
                                        />
                                      </div>
                                      {answerKey.criteria.length > 1 && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setAnswerKey({
                                              ...answerKey,
                                              criteria: answerKey.criteria.filter((_, rIdx) => rIdx !== idx),
                                            })
                                          }
                                          aria-label="Remove criterion"
                                          className="mb-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] border border-line text-subtle hover:border-wa/60 hover:text-wa"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  <input
                                    type="text"
                                    value={editLang === 'id' ? c.guidanceId : c.guidanceEn}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setAnswerKey({
                                        ...answerKey,
                                        criteria: answerKey.criteria.map((row, rIdx) =>
                                          rIdx === idx
                                            ? { ...row, [editLang === 'id' ? 'guidanceId' : 'guidanceEn']: val }
                                            : row
                                        ),
                                      });
                                    }}
                                    placeholder={pick(
                                      editLang,
                                      'Deskripsi / indikator penilaian kriteria (opsional)…',
                                      'Grading guidance / indicator for this criterion (optional)…'
                                    )}
                                    className="input text-xs"
                                  />
                                </div>
                              );
                            })}
                          </div>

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
                              className="btn-ghost py-1 text-xs"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span>{pick(uiLang, 'Tambah Kriteria', 'Add Criterion')}</span>
                            </button>

                            {rubricValidation && !rubricValidation.isSumExactly100 && (
                              <span className="text-xs font-medium text-wa">
                                {pick(
                                  uiLang,
                                  'Total poin rubrik harus tepat 100.',
                                  'Rubric points must total exactly 100.'
                                )}
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Legacy Model Answer ONLY when editing an existing legacy single-part essay with non-empty model answer */}
                      {!isMultiPartMode && hasLegacyModelAnswer && answerKey.format === 'ESSAY' && (
                        <div className="space-y-1.5 border-t border-line pt-4">
                          <label className="label">
                            {pick(
                              uiLang,
                              `Jawaban Model Lama (${editLang.toUpperCase()})`,
                              `Legacy Model Answer (${editLang.toUpperCase()})`
                            )}
                          </label>
                          <textarea
                            rows={3}
                            value={editLang === 'id' ? answerKey.modelAnswerId : answerKey.modelAnswerEn}
                            onChange={(e) =>
                              setAnswerKey({
                                ...answerKey,
                                [editLang === 'id' ? 'modelAnswerId' : 'modelAnswerEn']: e.target.value,
                              })
                            }
                            className="input text-base md:text-xs"
                          />
                        </div>
                      )}
                    </>
                  )}

                  {/* Public Editorial & Solution */}
                  <div className="space-y-2 border-t border-line pt-4">
                    <label className="label mb-0">
                      {format === 'ESSAY'
                        ? pick(
                            uiLang,
                            `Pembahasan Publik (Wajib) (${editLang.toUpperCase()})`,
                            `Public Editorial & Solution (Required) (${editLang.toUpperCase()})`
                          )
                        : pick(
                            uiLang,
                            `Pembahasan Resmi (${editLang.toUpperCase()})`,
                            `Official Editorial (${editLang.toUpperCase()})`
                          )}
                    </label>
                    <p className="text-[11px] text-subtle">
                      {pick(
                        uiLang,
                        'Ditampilkan ke peserta setelah mengirim jawaban (atau setelah kontes selesai).',
                        'Shown to solvers after submission (or after contest unlock).'
                      )}
                    </p>
                    <RichTextToolbar
                      value={activeEditorial}
                      onChange={(next) =>
                        editLang === 'id' ? setEditorialId(next) : setEditorialEn(next)
                      }
                      textareaRef={editorialRef}
                      uiLang={uiLang}
                      contentLang={editLang}
                      supabase={supabase}
                      userId={user?.id}
                      problemId={editProblemId ?? contestId ?? 'contest'}
                      onMediaUploaded={trackUploadedMedia}
                    />
                    <textarea
                      ref={editorialRef}
                      rows={4}
                      value={activeEditorial}
                      onChange={(e) =>
                        editLang === 'id'
                          ? setEditorialId(e.target.value)
                          : setEditorialEn(e.target.value)
                      }
                      placeholder={pick(
                        editLang,
                        'Penjelasan solusi lengkap (terkunci selama kontes berlangsung)…',
                        'Full solution walkthrough (locked while contest is live)…'
                      )}
                      className="input peak-scrollbar text-base leading-relaxed md:text-sm"
                    />
                    <MathWarningBanner value={activeEditorial} uiLang={uiLang} />
                    {statementDiagram && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-line bg-panel px-3 py-2 text-xs">
                        <span className="text-muted">
                          {pick(
                            uiLang,
                            'Salin diagram soal ke pembahasan sebagai salinan independen.',
                            'Clone the statement diagram into the editorial independently.'
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const normalized = normalizeDiagramConfig(statementDiagram);
                            setEditorialDiagram(
                              normalized ? structuredClone(normalized) : structuredClone(statementDiagram)
                            );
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
                        'Lampirkan diagram pada pembahasan',
                        'Attach economics diagram to editorial'
                      )}
                    />
                  </div>
                </div>
              </div>
            )}
            </div>
          </div>

          {/* Right Live Preview Column (Independent Scroll + Fixed Header + Vertical Control Rail) */}
          {showPreview && (
            <aside
              className={`min-h-0 flex-col border-t border-line bg-[var(--bg-surface)] lg:col-span-5 lg:flex lg:border-l lg:border-t-0 ${
                mobilePane === 'editor' ? 'hidden' : 'flex'
              }`}
            >
              {/* Fixed Top Header */}
              <div className="shrink-0 space-y-2 border-b border-line px-4 py-3">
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
                      onClick={() => setPreviewLang('id')}
                      className={`px-2 py-0.5 font-semibold transition-colors ${
                        previewLang === 'id' ? 'bg-panel-alt text-gold' : 'text-muted hover:text-fg'
                      }`}
                    >
                      ID
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewLang('en')}
                      className={`px-2 py-0.5 font-semibold transition-colors ${
                        previewLang === 'en' ? 'bg-panel-alt text-gold' : 'text-muted hover:text-fg'
                      }`}
                    >
                      EN
                    </button>
                  </div>
                </div>

                {format === 'ESSAY' && previewPaneTab === 'preview' && (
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

              {/* Flex Row Body: Independent Preview + Dedicated Vertical Rail */}
              <div className="flex min-h-0 flex-1 overflow-hidden">
                <div
                  ref={previewScrollRef}
                  className="min-h-0 flex-1 overflow-y-auto overscroll-contain peak-scrollbar px-5 py-4"
                >
                  <ProblemLivePreview
                    code={code}
                    domain={domain}
                    rating={rating}
                    sourceBadgeLabel={pick(uiLang, `KONTES · ${points} POIN`, `CONTEST · ${points} PTS`)}
                    category={format}
                    questionFormat={questionFormat}
                    titleId={titleId}
                    titleEn={titleEn}
                    bodyId={bodyId}
                    bodyEn={bodyEn}
                    statementDiagram={statementDiagram}
                    editorialDiagram={editorialDiagram}
                    editorialId={editorialId}
                    editorialEn={editorialEn}
                    answerKey={answerKey}
                    sebabPayload={sebabPayload}
                    k1234Payload={k1234Payload}
                    kbsPayload={kbsPayload}
                    essayParts={essayParts}
                    essayPartKeys={essayPartKeys}
                    previewLang={previewLang}
                    onChangePreviewLang={setPreviewLang}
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
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
