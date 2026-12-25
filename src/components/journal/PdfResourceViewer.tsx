'use client';

import React, { useEffect, useState } from 'react';
import { Download, ExternalLink, Eye, EyeOff, FileText } from 'lucide-react';
import { formatDate } from '@/lib/data';
import { domainLabel, t } from '@/lib/i18n/dictionary';
import { validateAndNormalizePdfUrl } from '@/lib/pdf-url';
import type { ReadableDetail } from '@/lib/readables';
import type { UiLanguage } from '@/lib/types';
import { MarkdownMath } from '@/components/ui/MarkdownMath';

interface PdfResourceViewerProps {
  readable: ReadableDetail;
  uiLang: UiLanguage;
}

export function PdfResourceViewer({ readable, uiLang }: PdfResourceViewerProps) {
  // Start collapsed on SSR so mobile devices never eagerly load an iframe; auto-expand on desktop (>= 768px)
  const [showPreview, setShowPreview] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth >= 768) {
      setShowPreview(true);
    }
  }, [readable.slug]);

  const title =
    (uiLang === 'id' ? readable.title_id || readable.title_en : readable.title_en || readable.title_id) ||
    readable.slug;
  const abstractText =
    uiLang === 'id'
      ? readable.body_id?.trim() || readable.body_en?.trim() || readable.excerpt_id
      : readable.body_en?.trim() || readable.body_id?.trim() || readable.excerpt_en;

  const pdfInfo =
    readable.normalizedPdf ??
    (readable.external_url
      ? (() => {
          const check = validateAndNormalizePdfUrl(readable.external_url);
          return check.valid ? check : null;
        })()
      : null);

  return (
    <div className="space-y-6">
      {/* Metadata Header */}
      <header className="space-y-3 border-b border-[var(--border-hairline)] pb-5">
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="mono inline-flex items-center gap-1 rounded-[2px] border border-[var(--accent-primary)]/45 bg-[var(--surface-recessed)] px-2 py-0.5 font-semibold uppercase tracking-[0.1em] text-[var(--accent-primary)]">
            <FileText className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{t(uiLang, 'journal_badge_pdf')}</span>
          </span>
          <span className="font-medium text-[var(--text-muted)]">
            {domainLabel(uiLang, readable.domain)}
          </span>
          {readable.source_label && (
            <>
              <span className="text-[var(--text-muted)]">·</span>
              <span className="text-[var(--text-muted)]">{readable.source_label}</span>
            </>
          )}
          {readable.file_meta && (
            <>
              <span className="text-[var(--text-muted)]">·</span>
              <span className="mono tabular-nums text-[var(--text-muted)]">
                {readable.file_meta}
              </span>
            </>
          )}
          <span className="text-[var(--text-muted)]">·</span>
          <span className="mono tabular-nums text-[var(--text-muted)]">
            {formatDate(readable.published_at, uiLang)}
          </span>
        </div>

        <h1 className="font-serif text-2xl font-medium leading-tight tracking-tight text-[var(--text-primary)] sm:text-3xl">
          {title}
        </h1>

        {readable.author_display && (
          <p className="text-xs text-[var(--text-muted)]">{readable.author_display}</p>
        )}
      </header>

      {/* Bilingual Abstract / Notes */}
      {abstractText && (
        <div className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-4 sm:p-5">
          <MarkdownMath
            content={abstractText}
            enableGlossary
            className="text-[15px] leading-[1.75] text-[var(--text-primary)]"
          />
        </div>
      )}

      {/* Primary Action Bar + Fallback Notice + Sandboxed Iframe Preview */}
      {pdfInfo && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <a
              href={pdfInfo.openUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[2px] bg-[var(--accent-primary)] px-4 py-2 text-xs font-semibold text-[#0C0F0D] transition-opacity hover:opacity-90"
            >
              <span>{t(uiLang, 'journal_pdf_open_tab')}</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            </a>

            {pdfInfo.downloadUrl && (
              <a
                href={pdfInfo.downloadUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
              >
                <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>{t(uiLang, 'journal_pdf_download')}</span>
              </a>
            )}

            <button
              type="button"
              onClick={() => setShowPreview((v) => !v)}
              aria-expanded={showPreview}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)]"
            >
              {showPreview ? (
                <EyeOff className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Eye className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>
                {showPreview
                  ? t(uiLang, 'journal_pdf_hide_preview')
                  : t(uiLang, 'journal_pdf_show_preview')}
              </span>
            </button>
          </div>

          <p className="text-xs text-[var(--text-muted)]">
            {t(uiLang, 'journal_pdf_fallback_note')}
          </p>

          {showPreview && (
            <iframe
              src={pdfInfo.embedUrl}
              title={title}
              loading="lazy"
              referrerPolicy="no-referrer"
              sandbox="allow-scripts allow-same-origin allow-popups"
              className="h-[70vh] min-h-[480px] max-h-[820px] w-full rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)]"
            />
          )}
        </div>
      )}
    </div>
  );
}
