'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Pin, Plus, Search, Trash2, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { pick } from '@/lib/i18n/dictionary';
import {
  getProfileInkLabel,
  getProfileInkStyle,
  PROFILE_INK_MAP,
  PROFILE_INK_ORDER,
} from '@/lib/profile-ink';
import {
  FAVORITE_QUOTE_MAX,
  MAX_PINNED_ITEMS,
  MAX_SOCIAL_LINKS,
  PIN_NOTE_MAX,
  PROFILE_TRACKS,
  QUOTE_AUTHOR_MAX,
  SCHOOLS_OF_THOUGHT,
  schoolOfThoughtLabel,
  SOCIAL_PLATFORMS,
  socialPlatformLabel,
  TRACK_GOAL_MAX,
  trackLabel,
} from '@/lib/profile-validation';
import type {
  AccentInk,
  PinnedItemInput,
  ProfileSocialLink,
  ProfileTrack,
  ResolvedPinnedItem,
  SchoolOfThought,
  SocialPlatformKey,
} from '@/lib/types';
import type { PinCandidateItem } from '@/app/api/profile/pin-candidates/route';
import { EditorialSelect, type EditorialSelectOption } from '@/components/ui/EditorialSelect';
import { Panel } from '@/components/ui/Primitives';
import { UserAvatar } from '@/components/ui/UserAvatar';

export interface DossierDraftState {
  track: ProfileTrack | '';
  trackGoal: string;
  schoolOfThought: SchoolOfThought | '';
  favoriteQuote: string;
  quoteAuthor: string;
  accentInk: AccentInk;
  socialLinks: ProfileSocialLink[];
  pinnedItems: PinnedItemInput[];
  showActivityGrid: boolean;
}

interface PinDisplayMeta {
  codeOrSlug: string;
  titleId: string;
  titleEn: string;
  tag: string;
}

interface DossierIdentityFieldsProps {
  draft: DossierDraftState;
  onChange: (updater: (prev: DossierDraftState) => DossierDraftState) => void;
  fieldError?: string | null;
}

export function DossierIdentityFields({
  draft,
  onChange,
  fieldError,
}: DossierIdentityFieldsProps) {
  const { uiLang } = useAuth();

  const trackOptions: EditorialSelectOption<ProfileTrack | ''>[] = useMemo(
    () => [
      { value: '', label: pick(uiLang, 'Tidak dipilih', 'None') },
      ...PROFILE_TRACKS.map((tr) => ({
        value: tr,
        label: trackLabel(tr, uiLang),
      })),
    ],
    [uiLang]
  );

  const schoolOptions: EditorialSelectOption<SchoolOfThought | ''>[] = useMemo(
    () => [
      { value: '', label: pick(uiLang, 'Tidak dipilih', 'None') },
      ...SCHOOLS_OF_THOUGHT.map((sc) => ({
        value: sc,
        label: schoolOfThoughtLabel(sc, uiLang),
      })),
    ],
    [uiLang]
  );

  const usedPlatforms = new Set(draft.socialLinks.map((l) => l.platform));
  const canAddSocial = draft.socialLinks.length < MAX_SOCIAL_LINKS;

  const handleAddSocial = () => {
    if (!canAddSocial) return;
    const nextPlatform = SOCIAL_PLATFORMS.find((p) => !usedPlatforms.has(p)) ?? 'website';
    onChange((prev) => ({
      ...prev,
      socialLinks: [...prev.socialLinks, { platform: nextPlatform, value: '' }],
    }));
  };

  const handleSocialChange = (
    idx: number,
    patch: Partial<ProfileSocialLink>
  ) => {
    onChange((prev) => ({
      ...prev,
      socialLinks: prev.socialLinks.map((row, i) => (i === idx ? { ...row, ...patch } : row)),
    }));
  };

  const handleRemoveSocial = (idx: number) => {
    onChange((prev) => ({
      ...prev,
      socialLinks: prev.socialLinks.filter((_, i) => i !== idx),
    }));
  };

  const quoteEmpty = draft.favoriteQuote.trim().length === 0;

  return (
    <div className="space-y-4 border-t border-line pt-4">
      {/* 1. Competition Track & Goal */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="label">
            {pick(uiLang, 'Jalur Kompetisi', 'Competition Track')}
          </label>
          <EditorialSelect
            value={draft.track}
            options={trackOptions}
            ariaLabel={pick(uiLang, 'Jalur Kompetisi', 'Competition Track')}
            onChange={(val) => onChange((prev) => ({ ...prev, track: val }))}
          />
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label
              htmlFor="settings-track-goal"
              className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted"
            >
              {pick(uiLang, 'Target', 'Goal')}
            </label>
            <span className="mono tabular-nums text-[11px] text-subtle">
              {draft.trackGoal.length}/{TRACK_GOAL_MAX}
            </span>
          </div>
          <input
            id="settings-track-goal"
            type="text"
            maxLength={TRACK_GOAL_MAX}
            value={draft.trackGoal}
            onChange={(e) => onChange((prev) => ({ ...prev, trackGoal: e.target.value }))}
            placeholder={pick(uiLang, 'Target OSN-P 2027', 'Aiming for OSN-P 2027')}
            className="input"
          />
        </div>
      </div>

      {/* 2. School of Thought */}
      <div>
        <label className="label">
          {pick(uiLang, 'Aliran Pemikiran Ekonomi', 'School of Thought')}
        </label>
        <EditorialSelect
          value={draft.schoolOfThought}
          options={schoolOptions}
          ariaLabel={pick(uiLang, 'Aliran Pemikiran Ekonomi', 'School of Thought')}
          onChange={(val) => onChange((prev) => ({ ...prev, schoolOfThought: val }))}
        />
      </div>

      {/* 3. Favorite Quote / Epigraph */}
      <div className="space-y-2.5">
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label
              htmlFor="settings-favorite-quote"
              className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted"
            >
              {pick(uiLang, 'Kutipan Favorit', 'Favorite Quote')}
            </label>
            <span
              className={`mono tabular-nums text-[11px] ${
                draft.favoriteQuote.length >= 125 ? 'text-gold' : 'text-subtle'
              }`}
            >
              {draft.favoriteQuote.length}/{FAVORITE_QUOTE_MAX}
            </span>
          </div>
          <textarea
            id="settings-favorite-quote"
            rows={2}
            maxLength={FAVORITE_QUOTE_MAX}
            value={draft.favoriteQuote}
            onChange={(e) => {
              const nextQuote = e.target.value;
              onChange((prev) => ({
                ...prev,
                favoriteQuote: nextQuote,
                quoteAuthor: nextQuote.trim().length === 0 ? '' : prev.quoteAuthor,
              }));
            }}
            placeholder={pick(
              uiLang,
              'Dalam jangka panjang kita semua mati.',
              'In the long run we are all dead.'
            )}
            className="input resize-none font-serif italic leading-relaxed"
          />
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label
              htmlFor="settings-quote-author"
              className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted"
            >
              {pick(uiLang, 'Sumber Kutipan', 'Attribution')}
            </label>
            <span className="mono tabular-nums text-[11px] text-subtle">
              {draft.quoteAuthor.length}/{QUOTE_AUTHOR_MAX}
            </span>
          </div>
          <input
            id="settings-quote-author"
            type="text"
            maxLength={QUOTE_AUTHOR_MAX}
            disabled={quoteEmpty}
            value={draft.quoteAuthor}
            onChange={(e) => onChange((prev) => ({ ...prev, quoteAuthor: e.target.value }))}
            placeholder="J.M. Keynes"
            className="input disabled:cursor-not-allowed disabled:opacity-55"
          />
        </div>
      </div>

      {/* 4. Contact Handles (max 2) */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted">
            {pick(uiLang, 'Tautan Kontak (maks. 2)', 'Contact Handles (max 2)')}
          </span>
          {canAddSocial && (
            <button
              type="button"
              onClick={handleAddSocial}
              className="btn-ghost min-h-[36px] px-2.5 py-1 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{pick(uiLang, 'Tambah Tautan', 'Add Handle')}</span>
            </button>
          )}
        </div>

        {draft.socialLinks.length > 0 && (
          <div className="space-y-2">
            {draft.socialLinks.map((row, idx) => {
              const platformOpts: EditorialSelectOption<SocialPlatformKey>[] = SOCIAL_PLATFORMS.filter(
                (p) => p === row.platform || !usedPlatforms.has(p)
              ).map((p) => ({
                value: p,
                label: socialPlatformLabel(p, uiLang),
              }));

              const isWebsite = row.platform === 'website';

              return (
                <div
                  key={`${row.platform}-${idx}`}
                  className="grid grid-cols-1 gap-2 rounded-[2px] border border-line bg-canvas/40 p-2.5 sm:grid-cols-12 sm:items-start"
                >
                  <div className="sm:col-span-4">
                    <EditorialSelect
                      value={row.platform}
                      options={platformOpts}
                      ariaLabel={pick(uiLang, 'Platform kontak', 'Contact platform')}
                      onChange={(val) => handleSocialChange(idx, { platform: val })}
                    />
                  </div>
                  <div className="sm:col-span-7">
                    <input
                      type={isWebsite ? 'url' : 'text'}
                      maxLength={isWebsite ? 200 : 41}
                      value={row.value}
                      onChange={(e) => handleSocialChange(idx, { value: e.target.value })}
                      placeholder={
                        isWebsite
                          ? 'https://example.com'
                          : pick(uiLang, 'handle (tanpa @)', 'handle (without @)')
                      }
                      aria-label={socialPlatformLabel(row.platform, uiLang)}
                      className="input"
                    />
                    <p className="mt-1 text-[11px] text-subtle">
                      {isWebsite
                        ? pick(
                            uiLang,
                            'Gunakan URL https:// lengkap.',
                            'Must start with https://'
                          )
                        : pick(
                            uiLang,
                            'Masukkan handle saja tanpa @ atau tautan.',
                            'Handle only without @ or URL.'
                          )}
                    </p>
                  </div>
                  <div className="flex justify-end sm:col-span-1">
                    <button
                      type="button"
                      onClick={() => handleRemoveSocial(idx)}
                      aria-label={pick(uiLang, 'Hapus tautan', 'Remove handle')}
                      className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-wa/50 hover:text-wa"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {fieldError === 'social_links' && (
          <p className="text-xs text-wa">
            {pick(
              uiLang,
              'Periksa kembali format tautan kontak di atas.',
              'Check the contact link format above.'
            )}
          </p>
        )}
      </div>
    </div>
  );
}

interface DossierAppearanceAndPinsProps {
  draft: DossierDraftState;
  onChange: (updater: (prev: DossierDraftState) => DossierDraftState) => void;
  avatarUrl: string | null;
  displayName: string | null;
  handle: string | null;
  userId: string;
  isDirty: boolean;
  saving: boolean;
  onSave: () => void;
  onReset: () => void;
}

export function DossierAppearanceAndPins({
  draft,
  onChange,
  avatarUrl,
  displayName,
  handle,
  userId,
  isDirty,
  saving,
  onSave,
  onReset,
}: DossierAppearanceAndPinsProps) {
  const { supabase, uiLang, theme } = useAuth();

  // Picker state
  const [pickerTab, setPickerTab] = useState<'authored' | 'solved' | 'contests'>('authored');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [candidates, setCandidates] = useState<PinCandidateItem[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [metaByKey, setMetaByKey] = useState<Record<string, PinDisplayMeta>>({});

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 240);
    return () => window.clearTimeout(timer);
  }, [query]);

  // Hydrate labels for already-pinned items once
  useEffect(() => {
    if (!supabase || !userId || draft.pinnedItems.length === 0) return;
    let active = true;
    void (async () => {
      try {
        const { data } = await supabase.rpc('get_public_profile_pins_and_fallback', {
          p_profile_id: userId,
        });
        if (!active || !data || typeof data !== 'object') return;
        const parsed = data as { is_fallback?: boolean; items?: ResolvedPinnedItem[] };
        if (parsed.is_fallback || !Array.isArray(parsed.items)) return;
        const next: Record<string, PinDisplayMeta> = {};
        for (const item of parsed.items) {
          if (item.type === 'problem') {
            next[`problem:${item.id}`] = {
              codeOrSlug: item.code,
              titleId: item.title_id,
              titleEn: item.title_en,
              tag: item.relation === 'authored' ? 'Authored' : 'Solved',
            };
          } else {
            next[`contest_result:${item.contest_id}`] = {
              codeOrSlug: item.slug,
              titleId: item.title_id,
              titleEn: item.title_en,
              tag: 'Contest',
            };
          }
        }
        setMetaByKey((prev) => ({ ...next, ...prev }));
      } catch {
        // Pre-migration graceful ignore
      }
    })();
    return () => {
      active = false;
    };
  }, [supabase, userId, draft.pinnedItems.length]);

  // Fetch picker candidates lazily
  useEffect(() => {
    let active = true;
    setLoadingCandidates(true);
    const params = new URLSearchParams({ kind: pickerTab });
    if (debouncedQuery) params.set('q', debouncedQuery);

    fetch(`/api/profile/pin-candidates?${params.toString()}`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((json: { items?: PinCandidateItem[] }) => {
        if (!active) return;
        const list = Array.isArray(json.items) ? json.items : [];
        setCandidates(list);
        const discovered: Record<string, PinDisplayMeta> = {};
        for (const c of list) {
          discovered[`${c.type}:${c.id}`] = {
            codeOrSlug: c.codeOrSlug,
            titleId: c.title_id,
            titleEn: c.title_en,
            tag:
              c.kind === 'authored'
                ? 'Authored'
                : c.kind === 'solved'
                  ? 'Solved'
                  : 'Contest',
          };
        }
        setMetaByKey((prev) => ({ ...prev, ...discovered }));
      })
      .catch(() => {
        if (active) setCandidates([]);
      })
      .finally(() => {
        if (active) setLoadingCandidates(false);
      });

    return () => {
      active = false;
    };
  }, [pickerTab, debouncedQuery]);

  const hasContestPin = draft.pinnedItems.some((p) => p.type === 'contest_result');
  const pinsFull = draft.pinnedItems.length >= MAX_PINNED_ITEMS;
  const pinnedKeySet = new Set(
    draft.pinnedItems.map((p) =>
      p.type === 'problem' ? `problem:${p.id}` : `contest_result:${p.contest_id}`
    )
  );

  const addCandidatePin = (cand: PinCandidateItem) => {
    if (pinsFull) return;
    const key = `${cand.type}:${cand.id}`;
    if (pinnedKeySet.has(key)) return;
    if (cand.type === 'contest_result' && hasContestPin) return;

    const nextItem: PinnedItemInput =
      cand.type === 'problem'
        ? { type: 'problem', id: cand.id, note: '' }
        : { type: 'contest_result', contest_id: cand.id, note: '' };

    onChange((prev) => ({
      ...prev,
      pinnedItems: [...prev.pinnedItems, nextItem],
    }));
  };

  const movePin = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= draft.pinnedItems.length) return;
    onChange((prev) => {
      const next = [...prev.pinnedItems];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return { ...prev, pinnedItems: next };
    });
  };

  const removePin = (idx: number) => {
    onChange((prev) => ({
      ...prev,
      pinnedItems: prev.pinnedItems.filter((_, i) => i !== idx),
    }));
  };

  const updatePinNote = (idx: number, note: string) => {
    onChange((prev) => ({
      ...prev,
      pinnedItems: prev.pinnedItems.map((item, i) =>
        i === idx ? { ...item, note: note.slice(0, PIN_NOTE_MAX) } : item
      ),
    }));
  };

  const inkStyle = getProfileInkStyle(draft.accentInk, theme);
  const previewTrackText = draft.track
    ? trackLabel(draft.track, uiLang)
    : 'OSN-P';

  return (
    <div className="space-y-5">
      {/* 5. Editorial Ink Selector + Instant Mini-Preview */}
      <Panel title={pick(uiLang, 'Warna Tinta Profil', 'Editorial Ink')}>
        <div className="space-y-4 p-5">
          <div
            role="radiogroup"
            aria-label={pick(uiLang, 'Pilih warna tinta profil', 'Choose profile editorial ink')}
            className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
          >
            {PROFILE_INK_ORDER.map((inkId) => {
              const def = PROFILE_INK_MAP[inkId];
              const selected = draft.accentInk === inkId;
              const dotColor = theme === 'dark' ? def.dark.swatchDot : def.light.swatchDot;
              const ringColor = theme === 'dark' ? def.dark.ring : def.light.ring;

              return (
                <button
                  key={inkId}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onChange((prev) => ({ ...prev, accentInk: inkId }))}
                  className={`flex min-h-[44px] items-center gap-2.5 rounded-[2px] border px-3 py-2 text-left text-xs font-medium transition-colors ${
                    selected
                      ? 'bg-panel-alt text-fg'
                      : 'border-line bg-canvas/50 text-muted hover:border-line-strong hover:text-fg'
                  }`}
                  style={selected ? { borderColor: ringColor } : undefined}
                >
                  <span
                    aria-hidden="true"
                    className="h-3.5 w-3.5 shrink-0 rounded-full border border-black/20"
                    style={{ backgroundColor: dotColor }}
                  />
                  <span>{getProfileInkLabel(inkId, uiLang)}</span>
                </button>
              );
            })}
          </div>

          {/* Instant 3-spot mini-preview */}
          <div
            style={inkStyle}
            className="flex flex-wrap items-center justify-between gap-4 rounded-[2px] border border-line bg-canvas/70 px-4 py-3"
          >
            <div className="flex items-center gap-3">
              <UserAvatar
                src={avatarUrl}
                name={displayName}
                handle={handle}
                size="md"
                ringColor="var(--profile-ink-ring)"
              />
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-serif text-sm font-medium text-fg">
                    {displayName || (handle ? `@${handle}` : 'Economist')}
                  </span>
                  <span
                    className="mono rounded-[2px] border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider"
                    style={{
                      borderColor: 'var(--profile-ink-badge-border)',
                      color: 'var(--profile-ink-badge-text)',
                    }}
                  >
                    {previewTrackText}
                  </span>
                </div>
                <div className="flex items-center gap-4 border-b border-line text-[11px]">
                  <span
                    className="border-b-2 pb-1 font-semibold text-fg"
                    style={{ borderColor: 'var(--profile-ink-underline)' }}
                  >
                    {pick(uiLang, 'Ringkasan', 'Overview')}
                  </span>
                  <span className="pb-1 text-muted">
                    {pick(uiLang, 'Soal Dibuat', 'Authored')}
                  </span>
                  <span className="pb-1 text-muted">
                    {pick(uiLang, 'Diselesaikan', 'Solved')}
                  </span>
                </div>
              </div>
            </div>
            <span className="text-[11px] text-subtle">
              {pick(
                uiLang,
                'Berlaku pada bingkai avatar, garis tab aktif, dan lencana jalur.',
                'Applies to avatar ring, active tab underline, and track badge.'
              )}
            </span>
          </div>
        </div>
      </Panel>

      {/* 6. Activity Grid Visibility Toggle */}
      <Panel title={pick(uiLang, 'Visibilitas Aktivitas', 'Activity Visibility')}>
        <div className="flex items-center justify-between gap-4 px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-fg">
              {pick(
                uiLang,
                'Tampilkan kalender aktivitas di profil publik',
                'Show activity grid on public profile'
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted">
              {pick(
                uiLang,
                'Sembunyikan jika Anda tidak ingin menampilkan kalender pengerjaan harian.',
                'Hide if you prefer not to display your daily solving grid.'
              )}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={draft.showActivityGrid}
            onClick={() =>
              onChange((prev) => ({ ...prev, showActivityGrid: !prev.showActivityGrid }))
            }
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus:outline-none focus:ring-2 focus:ring-gold/50 ${
              draft.showActivityGrid
                ? 'border-gold/60 bg-gold'
                : 'border-line-strong bg-panel-alt'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                draft.showActivityGrid
                  ? 'translate-x-5 bg-[#141912]'
                  : 'translate-x-1 bg-muted'
              }`}
            />
          </button>
        </div>
      </Panel>

      {/* 7. Pinned Shelf Picker (#pinned-shelf) */}
      <div id="pinned-shelf" className="scroll-mt-20">
        <Panel
          title={pick(uiLang, 'Sematkan Soal & Hasil Kontes', 'Pinned Shelf')}
          right={
            <span className="mono tabular-nums text-xs text-muted">
              {draft.pinnedItems.length}/{MAX_PINNED_ITEMS}
            </span>
          }
        >
          <div className="space-y-4 p-5">
            {/* Current pinned slots */}
            {draft.pinnedItems.length === 0 ? (
              <p className="text-xs text-muted">
                {pick(
                  uiLang,
                  'Belum ada item disematkan. Pilih hingga 3 soal publik atau maksimal 1 hasil kontes di bawah.',
                  'No pinned items yet. Pick up to 3 public problems or at most 1 contest result below.'
                )}
              </p>
            ) : (
              <div className="space-y-2.5">
                {draft.pinnedItems.map((pin, idx) => {
                  const key =
                    pin.type === 'problem'
                      ? `problem:${pin.id}`
                      : `contest_result:${pin.contest_id}`;
                  const meta = metaByKey[key];
                  const labelTitle = meta
                    ? uiLang === 'id'
                      ? meta.titleId
                      : meta.titleEn
                    : pin.type === 'problem'
                      ? pin.id.slice(0, 8)
                      : pin.contest_id.slice(0, 8);
                  const codeLabel = meta?.codeOrSlug ?? (pin.type === 'contest_result' ? 'Contest' : 'Problem');

                  return (
                    <div
                      key={key}
                      className="space-y-2 rounded-[2px] border border-line bg-canvas/50 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="mono flex items-center gap-1.5 text-[11px] text-gold">
                            <Pin className="h-3 w-3 shrink-0" />
                            <span>{codeLabel}</span>
                            {pin.type === 'contest_result' && (
                              <span className="text-subtle">
                                · {pick(uiLang, 'Hasil Kontes', 'Contest Result')}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 truncate font-serif text-sm text-fg">
                            {labelTitle}
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => movePin(idx, -1)}
                            title={pick(uiLang, 'Naik', 'Move Up')}
                            aria-label={pick(uiLang, 'Naik', 'Move Up')}
                            className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-line-strong hover:text-fg disabled:opacity-35"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === draft.pinnedItems.length - 1}
                            onClick={() => movePin(idx, 1)}
                            title={pick(uiLang, 'Turun', 'Move Down')}
                            aria-label={pick(uiLang, 'Turun', 'Move Down')}
                            className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-line-strong hover:text-fg disabled:opacity-35"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removePin(idx)}
                            title={pick(uiLang, 'Hapus', 'Remove')}
                            aria-label={pick(uiLang, 'Hapus', 'Remove')}
                            className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-[2px] border border-line text-muted transition-colors hover:border-wa/50 hover:text-wa"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div>
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <label
                            htmlFor={`pin-note-${idx}`}
                            className="text-[11px] text-subtle"
                          >
                            {pick(uiLang, 'Catatan tepi (opsional)', 'Margin note (optional)')}
                          </label>
                          <span className="mono tabular-nums text-[11px] text-subtle">
                            {pin.note.length}/{PIN_NOTE_MAX}
                          </span>
                        </div>
                        <input
                          id={`pin-note-${idx}`}
                          type="text"
                          maxLength={PIN_NOTE_MAX}
                          value={pin.note}
                          onChange={(e) => updatePinNote(idx, e.target.value)}
                          placeholder={pick(
                            uiLang,
                            'Teks biasa singkat tentang soal atau kontes ini…',
                            'Short plain-text note about this item…'
                          )}
                          className="input text-xs"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Candidate picker */}
            <div className="space-y-3 border-t border-line pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1 border-b border-line">
                  <button
                    type="button"
                    onClick={() => setPickerTab('authored')}
                    className={`tab min-h-[38px] ${pickerTab === 'authored' ? 'tab-active' : ''}`}
                  >
                    {pick(uiLang, 'Soal Dibuat', 'Authored')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPickerTab('solved')}
                    className={`tab min-h-[38px] ${pickerTab === 'solved' ? 'tab-active' : ''}`}
                  >
                    {pick(uiLang, 'Diselesaikan', 'Solved')}
                  </button>
                  <button
                    type="button"
                    disabled={hasContestPin}
                    onClick={() => setPickerTab('contests')}
                    className={`tab min-h-[38px] disabled:cursor-not-allowed disabled:opacity-45 ${
                      pickerTab === 'contests' ? 'tab-active' : ''
                    }`}
                  >
                    {pick(uiLang, 'Kontes', 'Contests')}
                  </button>
                </div>

                {hasContestPin && (
                  <span className="text-[11px] text-subtle">
                    {pick(
                      uiLang,
                      'Maksimal 1 hasil kontes yang dapat disematkan.',
                      'Max 1 contest result can be pinned.'
                    )}
                  </span>
                )}
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle" />
                <input
                  type="search"
                  maxLength={50}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={pick(
                    uiLang,
                    'Cari kode atau judul…',
                    'Search code or title…'
                  )}
                  className="input pl-8 text-xs"
                />
              </div>

              {loadingCandidates ? (
                <p className="py-2 text-xs text-subtle">
                  {pick(uiLang, 'Memuat kandidat…', 'Loading candidates…')}
                </p>
              ) : candidates.length === 0 ? (
                <p className="py-2 text-xs text-muted">
                  {pickerTab === 'authored'
                    ? pick(uiLang, 'Belum ada soal publik yang dibuat.', 'No published public problems authored yet.')
                    : pickerTab === 'solved'
                      ? pick(uiLang, 'Belum ada soal publik yang diselesaikan.', 'No public problems solved yet.')
                      : pick(uiLang, 'Belum ada hasil kontes yang selesai.', 'No completed contests yet.')}
                </p>
              ) : (
                <div className="max-h-60 divide-y divide-line overflow-y-auto rounded-[2px] border border-line bg-canvas/40">
                  {candidates.map((cand) => {
                    const key = `${cand.type}:${cand.id}`;
                    const alreadyPinned = pinnedKeySet.has(key);
                    const disabled =
                      alreadyPinned ||
                      pinsFull ||
                      (cand.type === 'contest_result' && hasContestPin);
                    const title = uiLang === 'id' ? cand.title_id : cand.title_en;

                    return (
                      <div
                        key={key}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="mono text-[11px] text-gold">
                            {cand.codeOrSlug}
                            {typeof cand.rating === 'number' && (
                              <span className="ml-2 text-subtle">Rating {cand.rating}</span>
                            )}
                            {typeof cand.score === 'number' && (
                              <span className="ml-2 text-subtle">{cand.score} pts</span>
                            )}
                          </div>
                          <div className="truncate font-serif text-fg">{title}</div>
                        </div>
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => addCandidatePin(cand)}
                          className="btn-ghost min-h-[34px] shrink-0 px-2.5 py-1 text-[11px]"
                        >
                          {alreadyPinned
                            ? pick(uiLang, 'Disematkan', 'Pinned')
                            : pick(uiLang, 'Sematkan', 'Pin')}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Bottom save bar so users editing Ink / Activity / Pins don't have to scroll back up */}
            <div className="flex items-center justify-end gap-2.5 border-t border-line pt-4">
              {isDirty && (
                <button
                  type="button"
                  onClick={onReset}
                  className="btn-ghost text-xs"
                >
                  {pick(uiLang, 'Batal', 'Cancel')}
                </button>
              )}
              <button
                type="button"
                disabled={!isDirty || saving}
                onClick={onSave}
                className="btn-gold text-xs"
              >
                {saving
                  ? pick(uiLang, 'Menyimpan…', 'Saving…')
                  : pick(uiLang, 'Simpan Perubahan', 'Save Changes')}
              </button>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}
