'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CheckCircle2, Trash2, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { fetchWithSWR, invalidateCachePrefix } from '@/lib/client-cache';
import { defaultDiagramConfig, type EconModelKind } from '@/lib/econ-models';
import { domainLabel, pick, t } from '@/lib/i18n/dictionary';
import { validateAndNormalizePdfUrl } from '@/lib/pdf-url';
import {
  estimateReadingMinutes,
  READABLE_DOMAINS,
  READABLE_MAX_AUTHOR_DISPLAY_CHARS,
  READABLE_MAX_BODY_CHARS,
  READABLE_MAX_DIAGRAM_BYTES,
  READABLE_MAX_EXCERPT_CHARS,
  READABLE_MAX_FILE_META_CHARS,
  READABLE_MAX_SOURCE_CHARS,
  READABLE_MAX_TITLE_CHARS,
  slugifyReadableTitle,
  utf8ByteLength,
  validateDiagramConfigSafe,
  type ReadableContentType,
  type ReadableDetail,
  type ReadableDomain,
} from '@/lib/readables';
import { removeOfflineReadable } from '@/lib/read-storage';
import type { CatalogProblemSummary } from '@/app/api/problems/catalog/route';
import type { UiLanguage } from '@/lib/types';
import { MathWarningBanner, RichTextToolbar } from '@/components/editor/RichTextToolbar';
import { JournalTabs } from '@/components/journal/JournalTabs';
import { MarkdownMath } from '@/components/ui/MarkdownMath';
import { ErrorNote, Loading } from '@/components/ui/Primitives';

const InteractiveEconDiagram = dynamic(
  () =>
    import('@/components/InteractiveEconDiagram').then(
      (m) => m.InteractiveEconDiagram
    ),
  { ssr: false }
);

interface JournalStudioFormProps {
  mode: 'create' | 'edit';
  initialReadable?: ReadableDetail;
}

const DIAGRAM_PRESET_MODELS: Array<{ kind: EconModelKind; label: string }> = [
  { kind: 'supply-demand', label: 'Supply & Demand' },
  { kind: 'ad-as', label: 'AD-AS' },
  { kind: 'is-lm', label: 'IS-LM' },
  { kind: 'monopoly', label: 'Monopoly' },
  { kind: 'ppf', label: 'PPF' },
  { kind: 'trade-tariff', label: 'Trade Tariff' },
  { kind: 'phillips-curve', label: 'Phillips Curve' },
  { kind: 'lorenz-gini', label: 'Lorenz & Gini' },
];

export function JournalStudioForm({ mode, initialReadable }: JournalStudioFormProps) {
  const router = useRouter();
  const { status, isAdmin, profile, uiLang } = useAuth();

  const [editLang, setEditLang] = useState<UiLanguage>('en');
  const [contentType, setContentType] = useState<ReadableContentType>(
    initialReadable?.content_type ?? 'article'
  );
  const [slug, setSlug] = useState(initialReadable?.slug ?? '');
  const [slugTouched, setSlugTouched] = useState(mode === 'edit');
  const [domain, setDomain] = useState<ReadableDomain>(
    initialReadable?.domain ?? 'microeconomics'
  );
  const [sourceLabel, setSourceLabel] = useState(initialReadable?.source_label ?? '');
  const [authorDisplay, setAuthorDisplay] = useState(
    initialReadable?.author_display ??
      profile?.display_name?.trim() ??
      profile?.handle?.trim() ??
      ''
  );
  const [isPublished, setIsPublished] = useState(initialReadable?.is_published ?? true);
  const [isFeatured, setIsFeatured] = useState(initialReadable?.is_featured ?? false);

  const [titleId, setTitleId] = useState(initialReadable?.title_id ?? '');
  const [titleEn, setTitleEn] = useState(initialReadable?.title_en ?? '');
  const [excerptId, setExcerptId] = useState(initialReadable?.excerpt_id ?? '');
  const [excerptEn, setExcerptEn] = useState(initialReadable?.excerpt_en ?? '');
  const [bodyId, setBodyId] = useState(initialReadable?.body_id ?? '');
  const [bodyEn, setBodyEn] = useState(initialReadable?.body_en ?? '');

  const [readingMinutes, setReadingMinutes] = useState<number>(
    initialReadable?.reading_minutes ?? 5
  );
  const [minutesTouched, setMinutesTouched] = useState(mode === 'edit');

  const [externalUrl, setExternalUrl] = useState(initialReadable?.external_url ?? '');
  const [fileMeta, setFileMeta] = useState(initialReadable?.file_meta ?? '');
  const [diagramJsonText, setDiagramJsonText] = useState(
    initialReadable?.diagram_config
      ? JSON.stringify(initialReadable.diagram_config, null, 2)
      : ''
  );

  const [relatedCodes, setRelatedCodes] = useState<string[]>(
    initialReadable?.related_problem_codes ?? []
  );
  const [codeQuery, setCodeQuery] = useState('');
  const [catalog, setCatalog] = useState<CatalogProblemSummary[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const bodyTextareaRef = useRef<HTMLTextAreaElement>(null);

  // Sync default author display when profile finishes loading in create mode
  useEffect(() => {
    if (mode === 'create' && !authorDisplay && profile) {
      const def = profile.display_name?.trim() || profile.handle?.trim() || '';
      if (def) setAuthorDisplay(def);
    }
  }, [mode, authorDisplay, profile]);

  // Auto-suggest slug from English title in create mode until manually edited
  useEffect(() => {
    if (mode === 'create' && !slugTouched) {
      setSlug(slugifyReadableTitle(titleEn || titleId));
    }
  }, [mode, slugTouched, titleEn, titleId]);

  // Auto-calculate reading minutes for articles/guides until manually edited
  useEffect(() => {
    if (contentType !== 'pdf' && !minutesTouched) {
      setReadingMinutes(estimateReadingMinutes(bodyEn || bodyId));
    }
  }, [contentType, minutesTouched, bodyEn, bodyId]);

  // Load cached public problems catalog for the Related Problem Codes picker
  useEffect(() => {
    let active = true;
    fetchWithSWR<{ items?: CatalogProblemSummary[] }>(
      'problems:catalog',
      async () => {
        const res = await fetch('/api/problems/catalog');
        if (!res.ok) return { items: [] };
        return (await res.json()) as { items?: CatalogProblemSummary[] };
      },
      { ttlMs: 300_000 }
    )
      .then(({ data }) => {
        if (!active || !Array.isArray(data?.items)) return;
        setCatalog(
          data.items.filter((p) => !p.code.trim().toUpperCase().startsWith('CNT-'))
        );
      })
      .catch(() => {
        // optional helper
      });
    return () => {
      active = false;
    };
  }, []);

  const pdfCheck = useMemo(() => {
    if (contentType !== 'pdf' && !externalUrl.trim()) return null;
    if (!externalUrl.trim()) return null;
    return validateAndNormalizePdfUrl(externalUrl);
  }, [contentType, externalUrl]);

  const diagramParseState = useMemo(() => {
    const trimmed = diagramJsonText.trim();
    if (!trimmed) {
      return { value: null as Record<string, unknown> | null, validConfig: null, error: null as string | null };
    }
    if (utf8ByteLength(trimmed) > READABLE_MAX_DIAGRAM_BYTES) {
      return {
        value: null,
        validConfig: null,
        error: pick(uiLang, 'JSON diagram melebihi batas 16 KB.', 'Diagram JSON exceeds 16 KB limit.'),
      };
    }
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {
          value: null,
          validConfig: null,
          error: pick(uiLang, 'JSON diagram harus berupa objek.', 'Diagram JSON must be an object.'),
        };
      }
      const validated = validateDiagramConfigSafe(parsed);
      if (!validated) {
        return {
          value: parsed as Record<string, unknown>,
          validConfig: null,
          error: pick(
            uiLang,
            'Model atau parameter diagram tidak dikenali. Gunakan salah satu preset model.',
            'Unrecognized diagram model or parameters. Use one of the model presets.'
          ),
        };
      }
      return { value: parsed as Record<string, unknown>, validConfig: validated, error: null };
    } catch {
      return {
        value: null,
        validConfig: null,
        error: pick(uiLang, 'Sintaks JSON tidak valid.', 'Invalid JSON syntax.'),
      };
    }
  }, [diagramJsonText, uiLang]);

  const catalogSuggestions = useMemo(() => {
    const q = codeQuery.trim().toLowerCase();
    if (!q || relatedCodes.length >= 3) return [];
    const selectedSet = new Set(relatedCodes.map((c) => c.toUpperCase()));
    return catalog
      .filter((p) => {
        const upper = p.code.trim().toUpperCase();
        if (selectedSet.has(upper) || upper.startsWith('CNT-')) return false;
        const hay = `${p.code} ${p.title_en} ${p.title_id}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 6);
  }, [catalog, codeQuery, relatedCodes]);

  const addRelatedCode = (rawCode: string) => {
    const clean = rawCode.trim().toUpperCase();
    if (!clean || clean.startsWith('CNT-') || relatedCodes.length >= 3) return;
    if (relatedCodes.includes(clean)) return;
    setRelatedCodes((prev) => [...prev, clean]);
    setCodeQuery('');
  };

  const removeRelatedCode = (code: string) => {
    setRelatedCodes((prev) => prev.filter((c) => c !== code));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || submitting) return;
    setErrorMsg(null);

    if (contentType === 'pdf') {
      if (!externalUrl.trim()) {
        setErrorMsg(
          pick(uiLang, 'URL PDF HTTPS eksternal wajib diisi.', 'External HTTPS PDF URL is required.')
        );
        return;
      }
      if (pdfCheck && !pdfCheck.valid) {
        setErrorMsg(uiLang === 'id' ? pdfCheck.message_id : pdfCheck.message_en);
        return;
      }
    }

    if (contentType !== 'pdf' && diagramParseState.error) {
      setErrorMsg(diagramParseState.error);
      return;
    }

    setSubmitting(true);

    const payload = {
      slug: slug.trim().toLowerCase(),
      content_type: contentType,
      title_id: titleId.trim(),
      title_en: titleEn.trim(),
      excerpt_id: excerptId.trim(),
      excerpt_en: excerptEn.trim(),
      body_id: bodyId.trim() || null,
      body_en: bodyEn.trim() || null,
      domain,
      reading_minutes: Math.max(1, Math.min(180, Number(readingMinutes) || 5)),
      external_url: contentType === 'pdf' ? externalUrl.trim() : null,
      source_label: sourceLabel.trim() || null,
      file_meta: contentType === 'pdf' ? fileMeta.trim() || null : null,
      diagram_config: contentType === 'pdf' ? null : diagramParseState.value,
      related_problem_codes: relatedCodes,
      author_display: authorDisplay.trim() || null,
      is_featured: isFeatured,
      is_published: isPublished,
    };

    try {
      const endpoint =
        mode === 'edit' && initialReadable
          ? `/api/readables/${encodeURIComponent(initialReadable.slug)}`
          : '/api/readables';
      const method = mode === 'edit' ? 'PATCH' : 'POST';

      const res = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        item?: ReadableDetail;
        message_en?: string;
        message_id?: string;
        error?: string;
      };

      if (!res.ok || !json.item) {
        const msg =
          (uiLang === 'id' ? json.message_id : json.message_en) ||
          json.message_en ||
          json.error ||
          t(uiLang, 'error_generic');
        setErrorMsg(msg);
        return;
      }

      invalidateCachePrefix('readables:');
      if (mode === 'edit' && initialReadable && initialReadable.slug !== json.item.slug) {
        removeOfflineReadable(initialReadable.slug);
      }
      router.push(`/journal/${json.item.slug}`);
      router.refresh();
    } catch {
      setErrorMsg(t(uiLang, 'error_generic'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!isAdmin || mode !== 'edit' || !initialReadable || deleting) return;
    setErrorMsg(null);
    setDeleting(true);
    try {
      const res = await fetch(
        `/api/readables/${encodeURIComponent(initialReadable.slug)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as {
          message_en?: string;
          message_id?: string;
        };
        setErrorMsg(
          (uiLang === 'id' ? json.message_id : json.message_en) || t(uiLang, 'error_generic')
        );
        return;
      }
      invalidateCachePrefix('readables:');
      removeOfflineReadable(initialReadable.slug);
      router.push('/journal');
      router.refresh();
    } catch {
      setErrorMsg(t(uiLang, 'error_generic'));
    } finally {
      setDeleting(false);
    }
  };

  if (status === 'loading') {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12">
        <Loading />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <div className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-6 space-y-4">
          <p className="mono text-xs font-semibold uppercase tracking-[0.12em] text-[#7D2E35] dark:text-[#D4747C]">
            403 Forbidden
          </p>
          <p className="text-sm text-[var(--text-primary)]">
            {t(uiLang, 'journal_studio_admin_only')}
          </p>
          <Link
            href="/journal"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>{t(uiLang, 'journal_back')}</span>
          </Link>
        </div>
      </div>
    );
  }

  const activeTitle = editLang === 'id' ? titleId : titleEn;
  const activeExcerpt = editLang === 'id' ? excerptId : excerptEn;
  const activeBody = editLang === 'id' ? bodyId : bodyEn;

  const setActiveBody = (next: string) => {
    if (editLang === 'id') setBodyId(next);
    else setBodyEn(next);
  };

  const providerLabel = (provider: 'google_drive' | 'cloudflare_r2' | 'direct_https') => {
    if (provider === 'google_drive') return t(uiLang, 'journal_provider_gdrive');
    if (provider === 'cloudflare_r2') return t(uiLang, 'journal_provider_r2');
    return t(uiLang, 'journal_provider_https');
  };

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-16 pt-6 sm:px-6 lg:px-8">
      <JournalTabs className="mb-5" />

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
        <div>
          <h1 className="font-serif text-2xl font-medium text-[var(--text-primary)]">
            {mode === 'edit' ? t(uiLang, 'journal_studio_edit') : t(uiLang, 'journal_studio_new')}
          </h1>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            {pick(
              uiLang,
              'Tanpa unggah biner ke Storage — artikel menggunakan Markdown + LaTeX, sumber PDF menggunakan tautan HTTPS publik.',
              'Zero binary storage uploads — articles use Markdown + LaTeX, PDF resources link external public HTTPS URLs.'
            )}
          </p>
        </div>

        <Link
          href={mode === 'edit' && initialReadable ? `/journal/${initialReadable.slug}` : '/journal'}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          <span>{t(uiLang, 'journal_back')}</span>
        </Link>
      </div>

      {errorMsg && (
        <div className="mt-4">
          <ErrorNote message={errorMsg} />
        </div>
      )}

      {/* Split-Pane Studio Layout (Left Form + Right Independent Scrollable Preview Rail) */}
      <form
        onSubmit={handleSubmit}
        className="mt-6 grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]"
      >
        {/* Left Editor Column */}
        <div className="min-w-0 space-y-5">
          {/* Content Type Switcher */}
          <div className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 space-y-4">
            <div>
              <span className="label">{pick(uiLang, 'Tipe Bacaan', 'Readable Type')}</span>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['article', 'journal_type_label_article'],
                    ['guide', 'journal_type_label_guide'],
                    ['pdf', 'journal_type_label_pdf'],
                  ] as const
                ).map(([ct, labelKey]) => {
                  const active = contentType === ct;
                  return (
                    <button
                      key={ct}
                      type="button"
                      onClick={() => setContentType(ct)}
                      className={`inline-flex min-h-[36px] items-center rounded-[2px] border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? 'border-[var(--accent-primary)] bg-[var(--surface-recessed)] text-[var(--accent-primary)]'
                          : 'border-[var(--border-hairline)] bg-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {t(uiLang, labelKey)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Metadata Grid */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="j-slug" className="label">
                  {t(uiLang, 'journal_field_slug')}
                </label>
                <input
                  id="j-slug"
                  type="text"
                  required
                  value={slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''));
                  }}
                  placeholder="elasticity-primer"
                  className="input mono text-xs"
                />
              </div>

              <div>
                <label htmlFor="j-domain" className="label">
                  {t(uiLang, 'journal_field_domain')}
                </label>
                <select
                  id="j-domain"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value as ReadableDomain)}
                  className="input text-xs"
                >
                  {READABLE_DOMAINS.map((dom) => (
                    <option key={dom} value={dom}>
                      {domainLabel(uiLang, dom)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="j-source" className="label">
                  {t(uiLang, 'journal_field_source')}
                </label>
                <input
                  id="j-source"
                  type="text"
                  maxLength={READABLE_MAX_SOURCE_CHARS}
                  value={sourceLabel}
                  onChange={(e) => setSourceLabel(e.target.value)}
                  placeholder="OSN-N 2025 / Bank Indonesia"
                  className="input text-xs"
                />
              </div>

              <div>
                <label htmlFor="j-author" className="label">
                  {t(uiLang, 'journal_field_author')}
                </label>
                <input
                  id="j-author"
                  type="text"
                  maxLength={READABLE_MAX_AUTHOR_DISPLAY_CHARS}
                  value={authorDisplay}
                  onChange={(e) => setAuthorDisplay(e.target.value)}
                  placeholder="Peakconomics Editorial"
                  className="input text-xs"
                />
              </div>
            </div>

            {/* Visibility & Feature Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-3">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                  {t(uiLang, 'journal_field_status')}:
                </span>
                <div className="inline-flex rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setIsPublished(true)}
                    className={`rounded-[2px] px-2.5 py-1 font-medium ${
                      isPublished
                        ? 'bg-[var(--accent-forest)] text-[#FBF9F4] dark:bg-[var(--accent-primary)] dark:text-[#0C0F0D]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {t(uiLang, 'journal_status_published')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsPublished(false)}
                    className={`rounded-[2px] px-2.5 py-1 font-medium ${
                      !isPublished
                        ? 'bg-[var(--accent-forest)] text-[#FBF9F4] dark:bg-[var(--accent-primary)] dark:text-[#0C0F0D]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {t(uiLang, 'journal_status_draft')}
                  </button>
                </div>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={isFeatured}
                  onChange={(e) => setIsFeatured(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent-primary)]"
                />
                <span>{t(uiLang, 'journal_field_featured')}</span>
              </label>
            </div>
          </div>

          {/* PDF Resource Fields (Strictly External HTTPS Only) */}
          {contentType === 'pdf' && (
            <div className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 space-y-3">
              <div>
                <label htmlFor="j-ext-url" className="label">
                  {t(uiLang, 'journal_field_external_url')}
                </label>
                <input
                  id="j-ext-url"
                  type="url"
                  required
                  maxLength={500}
                  value={externalUrl}
                  onChange={(e) => setExternalUrl(e.target.value)}
                  placeholder="https://drive.google.com/file/d/.../view?usp=sharing"
                  className="input mono text-xs"
                />
              </div>

              {pdfCheck && (
                <div
                  className={`rounded-[2px] border px-3 py-2.5 text-xs ${
                    pdfCheck.valid
                      ? 'border-[#1F3B2C]/40 bg-[#1F3B2C]/5 dark:border-[#8EB297]/35 dark:bg-[#3D5A45]/15'
                      : 'border-[#7D2E35]/50 bg-[#7D2E35]/10 text-[#7D2E35] dark:border-[#D4747C]/50 dark:text-[#D4747C]'
                  }`}
                >
                  {pdfCheck.valid ? (
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 font-semibold text-[#1F3B2C] dark:text-[#8EB297]">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                        <span>{providerLabel(pdfCheck.provider)}</span>
                      </div>
                      <p className="mono break-all text-[11px] text-[var(--text-muted)]">
                        Embed: {pdfCheck.embedUrl}
                      </p>
                      <p className="mono break-all text-[11px] text-[var(--text-muted)]">
                        Open: {pdfCheck.openUrl}
                      </p>
                      {pdfCheck.downloadUrl && (
                        <p className="mono break-all text-[11px] text-[var(--text-muted)]">
                          Download: {pdfCheck.downloadUrl}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p>{uiLang === 'id' ? pdfCheck.message_id : pdfCheck.message_en}</p>
                  )}
                </div>
              )}

              <div>
                <label htmlFor="j-file-meta" className="label">
                  {t(uiLang, 'journal_field_file_meta')}
                </label>
                <input
                  id="j-file-meta"
                  type="text"
                  maxLength={READABLE_MAX_FILE_META_CHARS}
                  value={fileMeta}
                  onChange={(e) => setFileMeta(e.target.value)}
                  placeholder="PDF · 14 pages"
                  className="input text-xs"
                />
              </div>
            </div>
          )}

          {/* Bilingual Content Editor (ID | EN Tabs + Hardened Toolbar) */}
          <div className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5">
              <div className="inline-flex rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setEditLang('en')}
                  className={`rounded-[2px] px-3 py-1 font-semibold ${
                    editLang === 'en'
                      ? 'bg-[var(--accent-forest)] text-[#FBF9F4] dark:bg-[var(--accent-primary)] dark:text-[#0C0F0D]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  EN {titleEn.trim() ? '✓' : '*'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditLang('id')}
                  className={`rounded-[2px] px-3 py-1 font-semibold ${
                    editLang === 'id'
                      ? 'bg-[var(--accent-forest)] text-[#FBF9F4] dark:bg-[var(--accent-primary)] dark:text-[#0C0F0D]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  ID {titleId.trim() ? '✓' : '*'}
                </button>
              </div>

              <span className="text-[11px] text-[var(--text-muted)]">
                {pick(
                  uiLang,
                  'Judul & ringkasan wajib diisi untuk ID dan EN',
                  'Titles & excerpts required in both ID and EN'
                )}
              </span>
            </div>

            {/* Active Language Title */}
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="j-title" className="label mb-0">
                  {editLang === 'id'
                    ? t(uiLang, 'journal_field_title_id')
                    : t(uiLang, 'journal_field_title_en')}
                </label>
                <span className="mono tabular-nums text-[11px] text-[var(--text-muted)]">
                  {activeTitle.length}/{READABLE_MAX_TITLE_CHARS}
                </span>
              </div>
              <input
                id="j-title"
                type="text"
                maxLength={READABLE_MAX_TITLE_CHARS}
                value={activeTitle}
                onChange={(e) => {
                  if (editLang === 'id') setTitleId(e.target.value);
                  else setTitleEn(e.target.value);
                }}
                placeholder={
                  editLang === 'id'
                    ? 'Elastisitas Harga & Insiden Pajak'
                    : 'Price Elasticity & Tax Incidence'
                }
                className="input font-serif text-sm"
              />
            </div>

            {/* Active Language Excerpt */}
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="j-excerpt" className="label mb-0">
                  {editLang === 'id'
                    ? t(uiLang, 'journal_field_excerpt_id')
                    : t(uiLang, 'journal_field_excerpt_en')}
                </label>
                <span className="mono tabular-nums text-[11px] text-[var(--text-muted)]">
                  {activeExcerpt.length}/{READABLE_MAX_EXCERPT_CHARS}
                </span>
              </div>
              <textarea
                id="j-excerpt"
                rows={2}
                maxLength={READABLE_MAX_EXCERPT_CHARS}
                value={activeExcerpt}
                onChange={(e) => {
                  if (editLang === 'id') setExcerptId(e.target.value);
                  else setExcerptEn(e.target.value);
                }}
                className="input text-xs"
              />
            </div>

            {/* Active Language Body with Reusable Math/Table/Term Toolbar (No Storage Upload) */}
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="j-body" className="label mb-0">
                  {contentType === 'pdf'
                    ? editLang === 'id'
                      ? t(uiLang, 'journal_field_pdf_notes_id')
                      : t(uiLang, 'journal_field_pdf_notes_en')
                    : editLang === 'id'
                      ? t(uiLang, 'journal_field_body_id')
                      : t(uiLang, 'journal_field_body_en')}
                </label>
                <span className="mono tabular-nums text-[11px] text-[var(--text-muted)]">
                  {activeBody.length.toLocaleString()}/{READABLE_MAX_BODY_CHARS.toLocaleString()}
                </span>
              </div>

              <RichTextToolbar
                value={activeBody}
                onChange={setActiveBody}
                textareaRef={bodyTextareaRef}
                uiLang={uiLang}
                contentLang={editLang}
                hideMediaUpload
              />

              <textarea
                id="j-body"
                ref={bodyTextareaRef}
                rows={contentType === 'pdf' ? 5 : 14}
                maxLength={READABLE_MAX_BODY_CHARS}
                value={activeBody}
                onChange={(e) => setActiveBody(e.target.value)}
                placeholder={
                  contentType === 'pdf'
                    ? pick(uiLang, 'Ringkasan isi PDF (opsional)...', 'Brief PDF notes (optional)...')
                    : pick(
                        uiLang,
                        '## Konsep Inti\n\nGunakan Markdown, tabel, dan $LaTeX$...',
                        '## Core Concept\n\nUse Markdown headings (## / ###), tables, and $LaTeX$...'
                      )
                }
                className="input mono peak-scrollbar text-xs leading-relaxed"
              />
              <MathWarningBanner value={activeBody} uiLang={uiLang} />
            </div>
          </div>

          {/* Article/Guide Extras: Reading Minutes & Interactive Curve Config JSON */}
          {contentType !== 'pdf' && (
            <div className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 space-y-4">
              <div className="max-w-[200px]">
                <label htmlFor="j-minutes" className="label">
                  {t(uiLang, 'journal_field_reading_minutes')}
                </label>
                <input
                  id="j-minutes"
                  type="number"
                  min={1}
                  max={180}
                  value={readingMinutes}
                  onChange={(e) => {
                    setMinutesTouched(true);
                    setReadingMinutes(Number(e.target.value));
                  }}
                  className="input mono tabular-nums text-xs"
                />
              </div>

              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="j-diagram" className="label mb-0">
                    {t(uiLang, 'journal_field_diagram_json')}
                  </label>
                  <div className="flex flex-wrap gap-1">
                    {DIAGRAM_PRESET_MODELS.map((preset) => (
                      <button
                        key={preset.kind}
                        type="button"
                        onClick={() =>
                          setDiagramJsonText(
                            JSON.stringify(defaultDiagramConfig(preset.kind), null, 2)
                          )
                        }
                        className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)]"
                      >
                        {preset.label}
                      </button>
                    ))}
                    {diagramJsonText.trim() && (
                      <button
                        type="button"
                        onClick={() => setDiagramJsonText('')}
                        className="rounded-[2px] border border-[var(--border-hairline)] px-1.5 py-0.5 text-[10px] font-medium text-[#7D2E35] dark:text-[#D4747C]"
                      >
                        {pick(uiLang, 'Hapus', 'Clear')}
                      </button>
                    )}
                  </div>
                </div>
                <textarea
                  id="j-diagram"
                  rows={6}
                  value={diagramJsonText}
                  onChange={(e) => setDiagramJsonText(e.target.value)}
                  placeholder='{"model": "supply-demand", ...}'
                  className="input mono peak-scrollbar text-[11px] leading-relaxed"
                />
                {diagramParseState.error && (
                  <p className="mt-1 text-xs text-[#7D2E35] dark:text-[#D4747C]">
                    {diagramParseState.error}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Related Public Problem Codes Picker (Max 3, Strictly PKO-/PKC-) */}
          <div className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 space-y-3">
            <label htmlFor="j-related-codes" className="label mb-0">
              {t(uiLang, 'journal_field_related_codes')}
            </label>

            {relatedCodes.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {relatedCodes.map((code) => (
                  <span
                    key={code}
                    className="mono inline-flex items-center gap-1.5 rounded-[2px] border border-[var(--accent-primary)]/50 bg-[var(--surface-recessed)] px-2 py-1 text-xs font-medium text-[var(--text-primary)]"
                  >
                    <span>{code}</span>
                    <button
                      type="button"
                      onClick={() => removeRelatedCode(code)}
                      aria-label={`Remove ${code}`}
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="h-3 w-3" strokeWidth={2} />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {relatedCodes.length < 3 && (
              <div className="space-y-1.5">
                <div className="flex gap-2">
                  <input
                    id="j-related-codes"
                    type="text"
                    value={codeQuery}
                    onChange={(e) => setCodeQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && codeQuery.trim()) {
                        e.preventDefault();
                        addRelatedCode(codeQuery);
                      }
                    }}
                    placeholder={t(uiLang, 'journal_related_search')}
                    className="input text-xs"
                  />
                  <button
                    type="button"
                    disabled={!codeQuery.trim()}
                    onClick={() => addRelatedCode(codeQuery)}
                    className="btn-ghost shrink-0 text-xs"
                  >
                    {pick(uiLang, 'Tambah', 'Add')}
                  </button>
                </div>

                {catalogSuggestions.length > 0 && (
                  <div className="divide-y divide-[var(--border-hairline)] rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)]/50">
                    {catalogSuggestions.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => addRelatedCode(p.code)}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-[var(--surface-recessed)]"
                      >
                        <span className="truncate">
                          <span className="mono font-semibold text-[var(--accent-primary)]">
                            {p.code}
                          </span>{' '}
                          <span className="text-[var(--text-primary)]">
                            {uiLang === 'id' ? p.title_id || p.title_en : p.title_en || p.title_id}
                          </span>
                        </span>
                        <span className="mono shrink-0 text-[10px] text-[var(--text-muted)]">
                          {p.rating}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Submit & Delete Action Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {mode === 'edit' && initialReadable ? (
              confirmDelete ? (
                <div className="flex items-center gap-2 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-3 py-1.5 text-xs">
                  <span className="font-medium text-[var(--text-primary)]">
                    {t(uiLang, 'ann_confirm_delete')}
                  </span>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => setConfirmDelete(false)}
                    className="px-2 py-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    {t(uiLang, 'cancel')}
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleDelete()}
                    className="rounded-[2px] bg-[#7D2E35] px-2.5 py-1 font-semibold text-[#FBF9F4] hover:opacity-90 dark:bg-[#A6444D]"
                  >
                    {t(uiLang, 'ann_delete')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[2px] border border-[#7D2E35]/40 px-3 py-1.5 text-xs font-medium text-[#7D2E35] transition-colors hover:bg-[#7D2E35]/10 dark:border-[#D4747C]/40 dark:text-[#D4747C]"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>{t(uiLang, 'journal_delete_readable')}</span>
                </button>
              )
            ) : (
              <span />
            )}

            <button
              type="submit"
              disabled={
                submitting ||
                !slug.trim() ||
                !titleId.trim() ||
                !titleEn.trim() ||
                !excerptId.trim() ||
                !excerptEn.trim()
              }
              className="btn-gold min-h-[40px]"
            >
              {submitting
                ? t(uiLang, 'ann_saving')
                : mode === 'edit'
                  ? t(uiLang, 'ann_save_changes')
                  : t(uiLang, 'ann_publish')}
            </button>
          </div>
        </div>

        {/* Right Independent Split-Pane Live Preview Rail */}
        <aside className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-5 lg:sticky lg:top-[calc(var(--navbar-height)+1.25rem)] lg:max-h-[calc(100vh-var(--navbar-height)-2.5rem)] lg:overflow-y-auto peak-scrollbar">
          <div className="mb-4 flex items-center justify-between border-b border-[var(--border-hairline)] pb-2.5">
            <span className="font-sans text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
              {t(uiLang, 'ann_tab_preview')} ({editLang.toUpperCase()})
            </span>
            <span className="mono text-[11px] text-[var(--text-muted)]">
              /journal/{slug || '...'}
            </span>
          </div>

          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="mono rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-1.5 py-0.5 font-semibold uppercase tracking-[0.08em] text-[var(--accent-primary)]">
                {contentType.toUpperCase()}
              </span>
              <span className="text-[var(--text-muted)]">{domainLabel(editLang, domain)}</span>
              <span className="text-[var(--text-muted)]">·</span>
              <span className="mono tabular-nums text-[var(--text-muted)]">
                {contentType === 'pdf' && fileMeta
                  ? fileMeta
                  : `${readingMinutes} ${t(editLang, 'journal_min_read')}`}
              </span>
            </div>

            <h2 className="font-serif text-2xl font-medium leading-tight text-[var(--text-primary)]">
              {activeTitle || pick(editLang, 'Judul pratinjau...', 'Preview headline...')}
            </h2>

            {activeExcerpt && (
              <p className="border-l-2 border-[var(--accent-primary)]/50 pl-3 text-xs leading-relaxed text-[var(--text-muted)]">
                {activeExcerpt}
              </p>
            )}

            {activeBody ? (
              <div className="border-t border-[var(--border-hairline)] pt-4">
                <MarkdownMath
                  content={activeBody}
                  enableGlossary
                  enableHeadingAnchors
                  className="text-[15px] leading-[1.75]"
                />
              </div>
            ) : (
              <p className="border-t border-[var(--border-hairline)] pt-4 text-xs text-[var(--text-muted)]">
                {pick(
                  editLang,
                  'Tulis isi di panel kiri untuk melihat pratinjau langsung.',
                  'Write body content on the left to see live KaTeX & Markdown rendering.'
                )}
              </p>
            )}

            {contentType !== 'pdf' && diagramParseState.validConfig && (
              <div className="border-t border-[var(--border-hairline)] pt-4">
                <InteractiveEconDiagram config={diagramParseState.validConfig} />
              </div>
            )}
          </div>
        </aside>
      </form>
    </div>
  );
}
