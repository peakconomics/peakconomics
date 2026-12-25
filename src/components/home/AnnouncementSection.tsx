'use client';

import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  ANNOUNCEMENT_CATEGORIES,
  ANNOUNCEMENT_MAX_BODY_LEN,
  ANNOUNCEMENT_MAX_CTA_LABEL_LEN,
  ANNOUNCEMENT_MAX_CTA_URL_LEN,
  ANNOUNCEMENT_MAX_TITLE_LEN,
  ANNOUNCEMENT_TONES,
  getAnnouncementToneTokens,
  isoToLocalDateTimeInput,
  localDateTimeInputToIso,
  validateAnnouncementUrl,
} from '@/lib/announcement-utils';
import { invalidateCachePrefix } from '@/lib/client-cache';
import { t, type TranslationKey } from '@/lib/i18n/dictionary';
import { normalizeAccentInk } from '@/lib/profile-ink';
import type {
  Announcement,
  AnnouncementCategory,
  AnnouncementTone,
  Profile,
  UiLanguage,
} from '@/lib/types';
import { ErrorNote } from '@/components/ui/Primitives';
import { AnnouncementCard } from '@/components/home/AnnouncementCard';

function categoryTranslationKey(cat: AnnouncementCategory): TranslationKey {
  switch (cat) {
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

function toneTranslationKey(tone: AnnouncementTone): TranslationKey {
  switch (tone) {
    case 'olive':
      return 'ann_tone_olive';
    case 'brass':
      return 'ann_tone_brass';
    case 'oxblood':
      return 'ann_tone_oxblood';
    default:
      return 'ann_tone_default';
  }
}

interface ComposerDraft {
  title: string;
  body: string;
  title_id: string;
  body_id: string;
  category: AnnouncementCategory;
  accent_tone: AnnouncementTone;
  is_pinned: boolean;
  cta_label: string;
  cta_url: string;
  expires_local: string;
}

const EMPTY_DRAFT: ComposerDraft = {
  title: '',
  body: '',
  title_id: '',
  body_id: '',
  category: 'general',
  accent_tone: 'default',
  is_pinned: false,
  cta_label: '',
  cta_url: '',
  expires_local: '',
};

export interface AnnouncementSectionProps {
  items: Announcement[];
  loading: boolean;
  isAdmin: boolean;
  currentProfile: Profile | null;
  uiLang: UiLanguage;
  theme: 'light' | 'dark';
  onMutated: () => void | Promise<void>;
}

export function AnnouncementSection({
  items,
  loading,
  isAdmin,
  currentProfile,
  uiLang,
  theme,
  onMutated,
}: AnnouncementSectionProps) {
  const [composeOpen, setComposeOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [idVersionOpen, setIdVersionOpen] = useState(false);
  const [draft, setDraft] = useState<ComposerDraft>(EMPTY_DRAFT);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyById, setBusyById] = useState<Record<string, 'pin' | 'delete'>>({});
  const [showAll, setShowAll] = useState(false);

  const composerRef = useRef<HTMLDivElement>(null);

  const resetComposer = () => {
    setComposeOpen(false);
    setEditingId(null);
    setTab('write');
    setOptionsOpen(false);
    setIdVersionOpen(false);
    setDraft(EMPTY_DRAFT);
    setFormError(null);
  };

  const openCreateComposer = () => {
    if (composeOpen && !editingId) {
      resetComposer();
      return;
    }
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
    setTab('write');
    setOptionsOpen(false);
    setIdVersionOpen(false);
    setFormError(null);
    setComposeOpen(true);
  };

  const openEditComposer = (item: Announcement) => {
    const hasExtras = Boolean(
      item.is_pinned ||
        item.cta_label ||
        item.cta_url ||
        item.expires_at ||
        item.title_id ||
        item.body_id
    );
    setEditingId(item.id);
    setDraft({
      title: item.title,
      body: item.body ?? '',
      title_id: item.title_id ?? '',
      body_id: item.body_id ?? '',
      category: item.category,
      accent_tone: item.accent_tone,
      is_pinned: item.is_pinned,
      cta_label: item.cta_label ?? '',
      cta_url: item.cta_url ?? '',
      expires_local: isoToLocalDateTimeInput(item.expires_at),
    });
    setTab('write');
    setOptionsOpen(hasExtras);
    setIdVersionOpen(Boolean(item.title_id || item.body_id));
    setFormError(null);
    setActionError(null);
    setComposeOpen(true);

    requestAnimationFrame(() => {
      composerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const inlineCtaError = useMemo(() => {
    const hasLabel = draft.cta_label.trim().length > 0;
    const hasUrl = draft.cta_url.trim().length > 0;
    if (hasLabel !== hasUrl) {
      return t(uiLang, 'ann_cta_pair_error');
    }
    if (hasUrl && !validateAnnouncementUrl(draft.cta_url)) {
      return t(uiLang, 'ann_cta_url_error');
    }
    return null;
  }, [draft.cta_label, draft.cta_url, uiLang]);

  const previewItem: Announcement = useMemo(() => {
    const nowIso = new Date().toISOString();
    return {
      id: editingId ?? 'preview',
      author_id: currentProfile?.id ?? null,
      title: draft.title.trim() || t(uiLang, 'ann_preview_empty'),
      body: draft.body.trim() || null,
      title_id: draft.title_id.trim() || null,
      body_id: draft.body_id.trim() || null,
      category: draft.category,
      accent_tone: draft.accent_tone,
      is_pinned: draft.is_pinned,
      cta_label: draft.cta_label.trim() || null,
      cta_url: draft.cta_url.trim() || null,
      expires_at: localDateTimeInputToIso(draft.expires_local),
      created_at: nowIso,
      updated_at: nowIso,
      author: currentProfile
        ? {
            id: currentProfile.id,
            handle: currentProfile.handle ?? null,
            display_name: currentProfile.display_name ?? currentProfile.full_name ?? null,
            avatar_url: currentProfile.avatar_url ?? null,
            accent_ink: currentProfile.accent_ink
              ? normalizeAccentInk(currentProfile.accent_ink)
              : null,
          }
        : null,
    };
  }, [draft, editingId, currentProfile, uiLang]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || submitting) return;
    if (draft.title.trim().length === 0) return;
    if (inlineCtaError) {
      setFormError(inlineCtaError);
      return;
    }

    setFormError(null);
    setSubmitting(true);

    const payload = {
      title: draft.title.trim(),
      body: draft.body.trim() || null,
      title_id: draft.title_id.trim() || null,
      body_id: draft.body_id.trim() || null,
      category: draft.category,
      accent_tone: draft.accent_tone,
      is_pinned: draft.is_pinned,
      cta_label: draft.cta_label.trim() || null,
      cta_url: draft.cta_url.trim() || null,
      expires_at: localDateTimeInputToIso(draft.expires_local),
    };

    try {
      const endpoint = editingId ? `/api/announcements/${editingId}` : '/api/announcements';
      const method = editingId ? 'PATCH' : 'POST';
      const res = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        message_en?: string;
        message_id?: string;
        error?: string;
      };
      if (!res.ok) {
        const msg =
          (uiLang === 'id' ? json.message_id : json.message_en) ||
          json.message_en ||
          json.error ||
          t(uiLang, 'error_generic');
        setFormError(msg);
        return;
      }

      invalidateCachePrefix('announcements:');
      resetComposer();
      await onMutated();
    } catch {
      setFormError(t(uiLang, 'error_generic'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleTogglePin = async (item: Announcement) => {
    if (!isAdmin) return;
    setActionError(null);
    setBusyById((prev) => ({ ...prev, [item.id]: 'pin' }));
    try {
      const res = await fetch(`/api/announcements/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_pinned: !item.is_pinned }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as {
          message_en?: string;
          message_id?: string;
        };
        setActionError(
          (uiLang === 'id' ? json.message_id : json.message_en) || t(uiLang, 'error_generic')
        );
        return;
      }
      invalidateCachePrefix('announcements:');
      await onMutated();
    } catch {
      setActionError(t(uiLang, 'error_generic'));
    } finally {
      setBusyById((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  };

  const handleDelete = async (item: Announcement) => {
    if (!isAdmin) return;
    setActionError(null);
    setBusyById((prev) => ({ ...prev, [item.id]: 'delete' }));
    try {
      const res = await fetch(`/api/announcements/${item.id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as {
          message_en?: string;
          message_id?: string;
        };
        setActionError(
          (uiLang === 'id' ? json.message_id : json.message_en) || t(uiLang, 'error_generic')
        );
        return;
      }
      if (editingId === item.id) {
        resetComposer();
      }
      invalidateCachePrefix('announcements:');
      await onMutated();
    } catch {
      setActionError(t(uiLang, 'error_generic'));
    } finally {
      setBusyById((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  };

  const visibleItems = showAll ? items : items.slice(0, 2);
  const hasMoreItems = items.length > 2;

  return (
    <section
      ref={composerRef}
      className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-5"
    >
      {/* Section Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5">
        <h2 className="font-sans text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
          {t(uiLang, 'announcements')}
        </h2>
        {isAdmin && (
          <button
            type="button"
            onClick={openCreateComposer}
            className="text-xs font-medium text-[var(--accent-primary)] hover:underline"
          >
            {composeOpen && !editingId ? t(uiLang, 'cancel') : t(uiLang, 'dispatch_btn')}
          </button>
        )}
      </div>

      {actionError && (
        <div className="mt-3">
          <ErrorNote message={actionError} />
        </div>
      )}

      {/* Expanded Inline Dispatch Composer (Create & Edit Mode) */}
      {composeOpen && isAdmin && (
        <form
          onSubmit={handleSubmit}
          className="mb-4 mt-3 space-y-3 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)]/50 p-4"
        >
          {/* Top Composer Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-sans text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--text-primary)]">
                {editingId ? t(uiLang, 'ann_edit_title') : t(uiLang, 'ann_new_title')}
              </span>
              <div
                role="tablist"
                aria-label={t(uiLang, 'ann_new_title')}
                className="inline-flex rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'write'}
                  onClick={() => setTab('write')}
                  className={`rounded-[2px] px-2.5 py-1 font-medium transition-colors ${
                    tab === 'write'
                      ? 'bg-[var(--accent-forest)] text-[#FBF9F4] dark:bg-[var(--accent-primary)] dark:text-[#0C0F0D]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {t(uiLang, 'ann_tab_write')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'preview'}
                  onClick={() => setTab('preview')}
                  className={`rounded-[2px] px-2.5 py-1 font-medium transition-colors ${
                    tab === 'preview'
                      ? 'bg-[var(--accent-forest)] text-[#FBF9F4] dark:bg-[var(--accent-primary)] dark:text-[#0C0F0D]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {t(uiLang, 'ann_tab_preview')}
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={resetComposer}
              className="text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)] hover:underline"
            >
              {t(uiLang, 'cancel')}
            </button>
          </div>

          {tab === 'write' ? (
            <div className="space-y-3">
              {/* Primary Headline */}
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label
                    htmlFor="ann-title-input"
                    className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]"
                  >
                    {t(uiLang, 'col_title')}
                  </label>
                  <span className="mono tabular-nums text-[11px] text-[var(--text-muted)]">
                    {draft.title.length}/{ANNOUNCEMENT_MAX_TITLE_LEN}
                  </span>
                </div>
                <input
                  id="ann-title-input"
                  type="text"
                  required
                  maxLength={ANNOUNCEMENT_MAX_TITLE_LEN}
                  value={draft.title}
                  onChange={(e) => setDraft((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder={t(uiLang, 'ann_headline_placeholder')}
                  className="input"
                />
              </div>

              {/* Optional Body Note */}
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label
                    htmlFor="ann-body-input"
                    className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]"
                  >
                    {t(uiLang, 'ann_body_placeholder')}
                  </label>
                  <span className="mono tabular-nums text-[11px] text-[var(--text-muted)]">
                    {draft.body.length}/{ANNOUNCEMENT_MAX_BODY_LEN}
                  </span>
                </div>
                <textarea
                  id="ann-body-input"
                  rows={3}
                  maxLength={ANNOUNCEMENT_MAX_BODY_LEN}
                  value={draft.body}
                  onChange={(e) => setDraft((prev) => ({ ...prev, body: e.target.value }))}
                  placeholder={t(uiLang, 'ann_body_placeholder')}
                  className="input"
                />
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                  {t(uiLang, 'ann_formatting_hint')}
                </p>
              </div>

              {/* Compact Customization Strip: Category + Tone Swatches */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="ann-category-select"
                    className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]"
                  >
                    {t(uiLang, 'ann_category_label')}
                  </label>
                  <select
                    id="ann-category-select"
                    value={draft.category}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        category: e.target.value as AnnouncementCategory,
                      }))
                    }
                    className="input py-1.5 text-xs"
                  >
                    {ANNOUNCEMENT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {t(uiLang, categoryTranslationKey(cat))}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <span
                    id="ann-tone-group-label"
                    className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]"
                  >
                    {t(uiLang, 'ann_tone_label')}
                  </span>
                  <div
                    role="radiogroup"
                    aria-labelledby="ann-tone-group-label"
                    className="flex flex-wrap items-center gap-1.5"
                  >
                    {ANNOUNCEMENT_TONES.map((tone) => {
                      const def = getAnnouncementToneTokens(tone);
                      const dotColor = theme === 'dark' ? def.dark.swatchDot : def.light.swatchDot;
                      const selected = draft.accent_tone === tone;
                      return (
                        <button
                          key={tone}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          onClick={() => setDraft((prev) => ({ ...prev, accent_tone: tone }))}
                          className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-xs font-medium transition-colors ${
                            selected
                              ? 'border-[var(--accent-primary)] bg-[var(--surface-card)] text-[var(--text-primary)]'
                              : 'border-[var(--border-hairline)] bg-[var(--surface-card)]/60 text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: dotColor }}
                          />
                          <span>{t(uiLang, toneTranslationKey(tone))}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Collapsible Extras Drawer (Options) */}
              <div className="border-t border-[var(--border-hairline)] pt-2.5">
                <button
                  type="button"
                  aria-expanded={optionsOpen}
                  onClick={() => setOptionsOpen((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                >
                  {optionsOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <span>{t(uiLang, 'ann_options_toggle')}</span>
                </button>

                {optionsOpen && (
                  <div className="mt-3 space-y-3 border-l border-[var(--border-hairline)] pl-3">
                    {/* Pin to top */}
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
                      <input
                        type="checkbox"
                        checked={draft.is_pinned}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, is_pinned: e.target.checked }))
                        }
                        className="h-4 w-4 rounded-[2px] border-[var(--border-hairline)] accent-[var(--accent-primary)]"
                      />
                      <span>{t(uiLang, 'ann_pin_to_top')}</span>
                    </label>

                    {/* Optional CTA Button */}
                    <div className="space-y-2">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                        {t(uiLang, 'ann_cta_section')}
                      </p>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="ann-cta-label"
                            className="mb-1 block text-[11px] text-[var(--text-muted)]"
                          >
                            {t(uiLang, 'ann_cta_label')}
                          </label>
                          <input
                            id="ann-cta-label"
                            type="text"
                            maxLength={ANNOUNCEMENT_MAX_CTA_LABEL_LEN}
                            value={draft.cta_label}
                            onChange={(e) =>
                              setDraft((prev) => ({ ...prev, cta_label: e.target.value }))
                            }
                            placeholder={t(uiLang, 'ann_cta_label_placeholder')}
                            className="input py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="ann-cta-url"
                            className="mb-1 block text-[11px] text-[var(--text-muted)]"
                          >
                            {t(uiLang, 'ann_cta_url')}
                          </label>
                          <input
                            id="ann-cta-url"
                            type="text"
                            maxLength={ANNOUNCEMENT_MAX_CTA_URL_LEN}
                            value={draft.cta_url}
                            onChange={(e) =>
                              setDraft((prev) => ({ ...prev, cta_url: e.target.value }))
                            }
                            placeholder={t(uiLang, 'ann_cta_url_placeholder')}
                            className="input py-1.5 text-xs"
                          />
                        </div>
                      </div>
                      {inlineCtaError && (
                        <p className="text-xs text-[#7D2E35] dark:text-[#D4747C]">
                          {inlineCtaError}
                        </p>
                      )}
                    </div>

                    {/* Optional Expiry Date/Time */}
                    <div>
                      <label
                        htmlFor="ann-expires-at"
                        className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]"
                      >
                        {t(uiLang, 'ann_expires_label')}
                      </label>
                      <input
                        id="ann-expires-at"
                        type="datetime-local"
                        value={draft.expires_local}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, expires_local: e.target.value }))
                        }
                        className="input max-w-xs py-1.5 text-xs"
                      />
                    </div>

                    {/* Optional Indonesian Version */}
                    <div className="pt-1">
                      <button
                        type="button"
                        aria-expanded={idVersionOpen}
                        onClick={() => setIdVersionOpen((v) => !v)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                      >
                        {idVersionOpen ? (
                          <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                        )}
                        <span>{t(uiLang, 'ann_id_section_toggle')}</span>
                      </button>

                      {idVersionOpen && (
                        <div className="mt-2.5 space-y-2.5">
                          <div>
                            <div className="mb-1 flex items-center justify-between gap-2">
                              <label
                                htmlFor="ann-title-id"
                                className="text-[11px] text-[var(--text-muted)]"
                              >
                                {t(uiLang, 'ann_title_id_label')}
                              </label>
                              <span className="mono tabular-nums text-[11px] text-[var(--text-muted)]">
                                {draft.title_id.length}/{ANNOUNCEMENT_MAX_TITLE_LEN}
                              </span>
                            </div>
                            <input
                              id="ann-title-id"
                              type="text"
                              maxLength={ANNOUNCEMENT_MAX_TITLE_LEN}
                              value={draft.title_id}
                              onChange={(e) =>
                                setDraft((prev) => ({ ...prev, title_id: e.target.value }))
                              }
                              placeholder={t(uiLang, 'ann_title_id_placeholder')}
                              className="input py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <div className="mb-1 flex items-center justify-between gap-2">
                              <label
                                htmlFor="ann-body-id"
                                className="text-[11px] text-[var(--text-muted)]"
                              >
                                {t(uiLang, 'ann_body_id_label')}
                              </label>
                              <span className="mono tabular-nums text-[11px] text-[var(--text-muted)]">
                                {draft.body_id.length}/{ANNOUNCEMENT_MAX_BODY_LEN}
                              </span>
                            </div>
                            <textarea
                              id="ann-body-id"
                              rows={2}
                              maxLength={ANNOUNCEMENT_MAX_BODY_LEN}
                              value={draft.body_id}
                              onChange={(e) =>
                                setDraft((prev) => ({ ...prev, body_id: e.target.value }))
                              }
                              placeholder={t(uiLang, 'ann_body_id_placeholder')}
                              className="input py-1.5 text-xs"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Live Preview Tab — renders exact AnnouncementCard */
            <div className="rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-1">
              <AnnouncementCard
                item={previewItem}
                uiLang={uiLang}
                theme={theme}
                isAdmin={isAdmin}
                isPreview
              />
            </div>
          )}

          {/* Composer Footer Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-3">
            <div className="min-w-0 flex-1">
              {formError && (
                <p className="text-xs font-medium text-[#7D2E35] dark:text-[#D4747C]">
                  {formError}
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={
                submitting || draft.title.trim().length === 0 || Boolean(inlineCtaError)
              }
              className="btn-gold min-h-[36px]"
            >
              {submitting
                ? t(uiLang, 'ann_saving')
                : editingId
                  ? t(uiLang, 'ann_save_changes')
                  : t(uiLang, 'ann_publish')}
            </button>
          </div>
        </form>
      )}

      {/* Rendered Announcements List */}
      {loading && items.length === 0 ? (
        <div className="space-y-2 py-4">
          <div className="h-4 w-48 rounded-[2px] bg-[var(--surface-recessed)]" />
          <div className="h-3 w-full rounded-[2px] bg-[var(--surface-recessed)]" />
        </div>
      ) : items.length === 0 ? (
        <p className="pt-3 text-xs text-[var(--text-muted)]">
          {t(uiLang, 'no_announcements')}
        </p>
      ) : (
        <>
          <div className="divide-y divide-[var(--border-hairline)]">
            {visibleItems.map((item) => (
              <AnnouncementCard
                key={item.id}
                item={item}
                uiLang={uiLang}
                theme={theme}
                isAdmin={isAdmin}
                busyAction={busyById[item.id] ?? null}
                onTogglePin={handleTogglePin}
                onEdit={openEditComposer}
                onDelete={handleDelete}
              />
            ))}
          </div>

          {hasMoreItems && (
            <div className="mt-3 border-t border-[var(--border-hairline)] pt-3">
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                className="inline-flex min-h-[34px] items-center rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-recessed)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
              >
                {showAll
                  ? t(uiLang, 'show_less')
                  : `${t(uiLang, 'ann_view_all')} (${items.length})`}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
