'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  ExternalLink,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from 'lucide-react';
import {
  getAnnouncementInitials,
  getAnnouncementToneTokens,
  isAnnouncementEdited,
  isAnnouncementExpired,
  isExternalUrl,
  parseAnnouncementBody,
  validateAnnouncementUrl,
  type AnnouncementInlineToken,
} from '@/lib/announcement-utils';
import { formatDate } from '@/lib/data';
import { t, type TranslationKey } from '@/lib/i18n/dictionary';
import { getProfileInkTokens } from '@/lib/profile-ink';
import type { Announcement, AnnouncementCategory, UiLanguage } from '@/lib/types';

function categoryLabelKey(category: AnnouncementCategory): TranslationKey {
  switch (category) {
    case 'update':
      return 'ann_cat_update';
    case 'contest':
      return 'ann_cat_contest';
    case 'maintenance':
      return 'ann_cat_maintenance';
    case 'community':
      return 'ann_cat_community';
    default:
      return 'ann_cat_general';
  }
}

function renderInlineTokens(tokens: AnnouncementInlineToken[], keyPrefix: string) {
  return tokens.map((tok, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (tok.type) {
      case 'bold':
        return (
          <strong key={key} className="font-semibold text-[var(--text-primary)]">
            {tok.value}
          </strong>
        );
      case 'italic':
        return (
          <em key={key} className="italic">
            {tok.value}
          </em>
        );
      case 'link':
        if (tok.external) {
          return (
            <a
              key={key}
              href={tok.href}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="font-medium text-[var(--accent-primary)] underline decoration-[var(--accent-primary)]/60 hover:decoration-[var(--accent-primary)]"
            >
              {tok.label}
            </a>
          );
        }
        return (
          <Link
            key={key}
            href={tok.href}
            className="font-medium text-[var(--accent-primary)] underline decoration-[var(--accent-primary)]/60 hover:decoration-[var(--accent-primary)]"
          >
            {tok.label}
          </Link>
        );
      case 'break':
        return <br key={key} />;
      default:
        return <React.Fragment key={key}>{tok.value}</React.Fragment>;
    }
  });
}

export interface AnnouncementCardProps {
  item: Announcement;
  uiLang: UiLanguage;
  theme: 'light' | 'dark';
  isAdmin?: boolean;
  isPreview?: boolean;
  busyAction?: 'pin' | 'delete' | null;
  onTogglePin?: (item: Announcement) => void;
  onEdit?: (item: Announcement) => void;
  onDelete?: (item: Announcement) => void;
}

export function AnnouncementCard({
  item,
  uiLang,
  theme,
  isAdmin = false,
  isPreview = false,
  busyAction = null,
  onTogglePin,
  onEdit,
  onDelete,
}: AnnouncementCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  const avatarUrl = item.author?.avatar_url?.trim() || null;

  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  const effectiveTitle = useMemo(() => {
    if (uiLang === 'id' && item.title_id && item.title_id.trim().length > 0) {
      return item.title_id.trim();
    }
    return item.title;
  }, [uiLang, item.title, item.title_id]);

  const effectiveBody = useMemo(() => {
    if (uiLang === 'id' && item.body_id && item.body_id.trim().length > 0) {
      return item.body_id.trim();
    }
    return item.body && item.body.trim().length > 0 ? item.body.trim() : '';
  }, [uiLang, item.body, item.body_id]);

  const parsedBlocks = useMemo(() => parseAnnouncementBody(effectiveBody), [effectiveBody]);

  useEffect(() => {
    setExpanded(false);
  }, [item.id, uiLang]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el || expanded || parsedBlocks.length === 0) {
      if (parsedBlocks.length === 0) setIsOverflowing(false);
      return;
    }

    const measure = () => {
      if (!bodyRef.current) return;
      setIsOverflowing(bodyRef.current.scrollHeight > bodyRef.current.clientHeight + 2);
    };

    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const obs = new ResizeObserver(measure);
      obs.observe(el);
      return () => obs.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [parsedBlocks, expanded]);

  const toneDef = getAnnouncementToneTokens(item.accent_tone);
  const toneTokens = theme === 'dark' ? toneDef.dark : toneDef.light;
  const expired = isAnnouncementExpired(item.expires_at);
  const edited = !isPreview && isAnnouncementEdited(item.created_at, item.updated_at);
  const safeCtaUrl = item.cta_url ? validateAnnouncementUrl(item.cta_url) : null;
  const showCta = Boolean(item.cta_label?.trim() && safeCtaUrl);

  const showCategoryBadge = item.category !== 'general' || toneDef.hasStripe;
  const showMetaTags = item.is_pinned || showCategoryBadge || (isAdmin && expired);

  const authorName =
    item.author?.display_name?.trim() ||
    item.author?.handle?.trim() ||
    'Peakconomics';
  const authorHandle = item.author?.handle?.trim() || null;
  const authorInitials = getAnnouncementInitials(authorName);
  const avatarRingColor = item.author?.accent_ink
    ? getProfileInkTokens(item.author.accent_ink, theme).ring
    : 'var(--border-hairline)';

  const authorContent = (
    <>
      {avatarUrl && !imgFailed ? (
        // Native <img> intentionally used to avoid Vercel Image Optimization quota.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt={authorName}
          width={28}
          height={28}
          loading="lazy"
          decoding="async"
          onError={() => setImgFailed(true)}
          className="h-7 w-7 shrink-0 rounded-full border object-cover"
          style={{ borderColor: avatarRingColor }}
        />
      ) : (
        <span
          aria-hidden="true"
          className="mono inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border bg-[var(--surface-recessed)] text-[11px] font-semibold text-[var(--text-primary)]"
          style={{ borderColor: avatarRingColor }}
        >
          {authorInitials}
        </span>
      )}
      <span className="min-w-0 truncate text-xs font-medium text-[#1F3B2C] dark:text-[#8EB297]">
        {authorName}
      </span>
    </>
  );

  return (
    <article
      className={`py-4 first:pt-3 last:pb-1 transition-colors ${
        toneDef.hasStripe ? 'border-l-[3px] pl-3.5' : ''
      } ${expired ? 'opacity-75' : ''}`}
      style={toneDef.hasStripe ? { borderLeftColor: toneTokens.stripe } : undefined}
    >
      {/* Optional Top Meta Tag Row (Pinned, Category Badge, Admin-Only Expired) */}
      {showMetaTags && (
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          {item.is_pinned && (
            <span className="inline-flex items-center gap-1 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--accent-primary)]">
              <Pin className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>{t(uiLang, 'ann_pinned')}</span>
            </span>
          )}

          {showCategoryBadge && (
            <span
              className="inline-flex items-center rounded-[2px] border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em]"
              style={{
                color: toneTokens.badgeText,
                borderColor: toneTokens.badgeBorder,
                backgroundColor: toneTokens.badgeBg,
              }}
            >
              {t(uiLang, categoryLabelKey(item.category))}
            </span>
          )}

          {isAdmin && expired && (
            <span className="inline-flex items-center rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
              {t(uiLang, 'ann_expired')}
            </span>
          )}
        </div>
      )}

      {/* Headline & Date Row */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="font-serif text-base font-medium leading-snug text-[var(--text-primary)]">
          {effectiveTitle}
        </h3>
        <span className="mono tabular-nums shrink-0 text-[11px] text-[var(--text-muted)]">
          {formatDate(item.created_at, uiLang)}
          {edited ? ` ${t(uiLang, 'ann_edited')}` : ''}
        </span>
      </div>

      {/* Safe Formatted Body (Zero dangerouslySetInnerHTML) */}
      {parsedBlocks.length > 0 && (
        <div className="mt-1.5">
          <div
            ref={bodyRef}
            className={`space-y-1.5 break-words text-xs leading-relaxed text-[var(--text-muted)] ${
              expanded ? '' : 'line-clamp-4 max-h-[6.5rem] overflow-hidden'
            }`}
          >
            {parsedBlocks.map((block, bIdx) => {
              if (block.type === 'list') {
                return (
                  <ul
                    key={`blk-${bIdx}`}
                    className="list-disc space-y-0.5 pl-4 text-xs leading-relaxed"
                  >
                    {block.items.map((itemTokens, iIdx) => (
                      <li key={`li-${bIdx}-${iIdx}`}>
                        {renderInlineTokens(itemTokens, `li-${bIdx}-${iIdx}`)}
                      </li>
                    ))}
                  </ul>
                );
              }
              return (
                <p key={`blk-${bIdx}`}>
                  {renderInlineTokens(block.tokens, `p-${bIdx}`)}
                </p>
              );
            })}
          </div>

          {(isOverflowing || expanded) && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mt-1.5 text-xs font-medium text-[var(--accent-primary)] hover:underline"
            >
              {expanded ? t(uiLang, 'show_less') : t(uiLang, 'read_more')}
            </button>
          )}
        </div>
      )}

      {/* Optional CTA Link Button */}
      {showCta && safeCtaUrl && (
        <div className="mt-2.5">
          {isExternalUrl(safeCtaUrl) ? (
            <a
              href={safeCtaUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
            >
              <span>{item.cta_label?.trim()}</span>
              <ExternalLink className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            </a>
          ) : (
            <Link
              href={safeCtaUrl}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
            >
              <span>{item.cta_label?.trim()}</span>
              <ArrowRight className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            </Link>
          )}
        </div>
      )}

      {/* Publisher Byline Row + Admin Controls */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {authorHandle ? (
            <Link
              href={`/u/${authorHandle}`}
              className="group inline-flex min-w-0 items-center gap-2.5 rounded-[2px] transition-opacity hover:opacity-90 [&>span:last-child]:group-hover:underline"
            >
              {authorContent}
            </Link>
          ) : (
            <div className="inline-flex min-w-0 items-center gap-2.5">{authorContent}</div>
          )}
        </div>

        {isAdmin && !isPreview && (
          <div className="flex shrink-0 flex-wrap items-center gap-1">
            {confirmingDelete ? (
              <div className="flex items-center gap-1.5 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-2 py-1 text-[11px]">
                <span className="font-medium text-[var(--text-primary)]">
                  {t(uiLang, 'ann_confirm_delete')}
                </span>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => setConfirmingDelete(false)}
                  className="min-h-[28px] rounded-[2px] px-1.5 font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  {t(uiLang, 'cancel')}
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => {
                    onDelete?.(item);
                  }}
                  className="min-h-[28px] rounded-[2px] bg-[#7D2E35] px-2 font-semibold text-[#FBF9F4] transition-opacity hover:opacity-90 disabled:opacity-50 dark:bg-[#A6444D]"
                >
                  {t(uiLang, 'ann_delete')}
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => onTogglePin?.(item)}
                  aria-label={item.is_pinned ? t(uiLang, 'ann_unpin') : t(uiLang, 'ann_pin')}
                  title={item.is_pinned ? t(uiLang, 'ann_unpin') : t(uiLang, 'ann_pin')}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-[2px] px-2 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-recessed)] hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  {item.is_pinned ? (
                    <PinOff className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Pin className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <span>{item.is_pinned ? t(uiLang, 'ann_unpin') : t(uiLang, 'ann_pin')}</span>
                </button>

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => onEdit?.(item)}
                  aria-label={t(uiLang, 'ann_edit')}
                  title={t(uiLang, 'ann_edit')}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-[2px] px-2 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-recessed)] hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  <Pencil className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t(uiLang, 'ann_edit')}</span>
                </button>

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => setConfirmingDelete(true)}
                  aria-label={t(uiLang, 'ann_delete')}
                  title={t(uiLang, 'ann_delete')}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-[2px] px-2 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-recessed)] hover:text-[#7D2E35] disabled:opacity-50 dark:hover:text-[#D4747C]"
                >
                  <Trash2 className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t(uiLang, 'ann_delete')}</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
