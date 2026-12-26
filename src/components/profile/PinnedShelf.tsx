'use client';

import React from 'react';
import Link from 'next/link';
import { Pin } from 'lucide-react';
import { domainLabel, pick } from '@/lib/i18n/dictionary';
import { resolveLocalizedField, resolveLocalizedTitle } from '@/lib/localize';
import type { ResolvedPinnedItem, UiLanguage } from '@/lib/types';
import { LangFallbackBadge } from '@/components/ui/LangFallbackBadge';

interface PinnedShelfProps {
  items: ResolvedPinnedItem[];
  isFallback: boolean;
  isOwnProfile: boolean;
  uiLang: UiLanguage;
}

export function PinnedShelf({
  items,
  isFallback,
  isOwnProfile,
  uiLang,
}: PinnedShelfProps) {
  // Owner with 0 explicit pins: show one understated hairline inline prompt
  if (isFallback && isOwnProfile) {
    return (
      <div className="border-t border-line pt-3">
        <Link
          href="/settings#pinned-shelf"
          className="inline-flex min-h-[36px] items-center gap-1.5 text-xs text-muted transition-colors hover:text-gold hover:underline"
        >
          <Pin className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
          <span>
            {pick(
              uiLang,
              'Sematkan hingga 3 soal atau hasil kontes',
              'Pin up to 3 problems or contest results'
            )}
          </span>
        </Link>
      </div>
    );
  }

  // Public visitor with 0 pins and 0 fallback items: omit section entirely
  if (items.length === 0) return null;

  const gridClass =
    items.length === 1
      ? 'grid grid-cols-1 md:max-w-md'
      : items.length === 2
        ? 'grid grid-cols-1 gap-3 md:grid-cols-2'
        : 'grid grid-cols-1 gap-3 md:grid-cols-3';

  const heading = isFallback
    ? pick(uiLang, 'Karya & Penyelesaian Terbaru', 'Recent Work')
    : pick(uiLang, 'Disematkan', 'Pinned');

  return (
    <section aria-label={heading} className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-sans text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
          {heading}
        </h2>
        {isOwnProfile && !isFallback && (
          <Link
            href="/settings#pinned-shelf"
            className="text-xs text-muted transition-colors hover:text-gold hover:underline"
          >
            {pick(uiLang, 'Ubah sematan', 'Edit pins')}
          </Link>
        )}
      </div>

      <div className={gridClass}>
        {items.map((item) => {
          if (item.type === 'problem') {
            const titleInfo = resolveLocalizedTitle(item, uiLang);
            const relationText =
              item.relation === 'authored'
                ? pick(uiLang, 'Dibuat', 'Authored')
                : pick(uiLang, 'Diselesaikan', 'Solved');

            return (
              <article
                key={`pin-prob-${item.id}`}
                className="flex flex-col justify-between gap-2 rounded-[2px] border border-line bg-panel p-3.5"
              >
                <div className="space-y-1">
                  <div className="mono flex items-center justify-between gap-2 text-xs text-muted">
                    <span>
                      {item.code} · {relationText}
                    </span>
                    <LangFallbackBadge
                      isFallback={titleInfo.isFallback}
                      sourceLang={titleInfo.sourceLang}
                      uiLang={uiLang}
                    />
                  </div>
                  <Link
                    href={`/problems/${item.code}`}
                    className="block font-serif text-sm font-medium leading-snug text-fg transition-colors hover:text-gold hover:underline"
                  >
                    {titleInfo.text}
                  </Link>
                  <div className="mono tabular-nums text-[11px] text-subtle">
                    {domainLabel(uiLang, item.domain)} · Rating {item.rating}
                  </div>
                </div>

                {item.note && item.note.trim().length > 0 && (
                  <p className="border-t border-line/70 pt-2 text-xs leading-relaxed text-muted">
                    {item.note}
                  </p>
                )}
              </article>
            );
          }

          const contestTitleInfo = resolveLocalizedField(
            uiLang === 'id' ? item.title_id : item.title_en,
            uiLang === 'id' ? item.title_en : item.title_id,
            item.slug,
            { primaryLang: uiLang }
          );
          const title = contestTitleInfo.text;
          const rankSuffix =
            typeof item.rank === 'number' && item.rank > 0
              ? uiLang === 'id'
                ? ` · Peringkat #${item.rank}`
                : ` · Rank #${item.rank}`
              : '';

          return (
            <article
              key={`pin-contest-${item.contest_id}`}
              className="flex flex-col justify-between gap-2 rounded-[2px] border border-line bg-panel p-3.5"
            >
              <div className="space-y-1">
                <div className="mono text-xs text-muted">
                  {pick(uiLang, 'Kontes', 'Contest')}
                  {rankSuffix}
                </div>
                <Link
                  href={`/contests/${item.slug}`}
                  className="block font-serif text-sm font-medium leading-snug text-fg transition-colors hover:text-gold hover:underline"
                >
                  {title}
                </Link>
                <div className="mono tabular-nums text-[11px] text-subtle">
                  {uiLang === 'id'
                    ? `${item.score} poin · ${item.participant_count} peserta`
                    : `${item.score} pts · ${item.participant_count} participants`}
                </div>
              </div>

              {item.note && item.note.trim().length > 0 && (
                <p className="border-t border-line/70 pt-2 text-xs leading-relaxed text-muted">
                  {item.note}
                </p>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
