'use client';

import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Camera,
  Check,
  Lock,
  LogOut,
  Shield,
  SlidersHorizontal,
  Trash2,
  User as UserIcon,
  UserCircle2,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { getRegionCooldownStatus } from '@/lib/elo';
import { pick, t } from '@/lib/i18n/dictionary';
import { INDONESIA_PROVINCES } from '@/lib/indonesia-provinces';
import { formatAntiCheatError } from '@/lib/problems-api';
import { invalidateCachePrefix } from '@/lib/client-cache';
import {
  extractAvatarStoragePath,
  processAvatarImage,
  validateAvatarFile,
} from '@/lib/avatar-upload';
import { isSoundMuted, setSoundMuted, subscribeSoundPref } from '@/lib/sound-fx';
import {
  isGlossaryHintsEnabled,
  setGlossaryHintsEnabled,
  subscribeGlossaryPref,
} from '@/lib/glossary-pref';
import { formatDate } from '@/lib/data';
import { normalizeAccentInk } from '@/lib/profile-ink';
import type {
  PinnedItemInput,
  ProfileSocialLink,
  ProfileTrack,
  SchoolOfThought,
  UserRole,
} from '@/lib/types';
import { Container, ErrorNote, Loading, LoginPrompt, Panel } from '@/components/ui/Primitives';
import { UserAvatar } from '@/components/ui/UserAvatar';
import {
  DossierAppearanceAndPins,
  DossierIdentityFields,
  type DossierDraftState,
} from '@/components/settings/DossierCustomizationSection';

type SettingsTab = 'profile' | 'preferences' | 'account';

const BIO_MAX = 240;

function resolveTab(raw: string | null): SettingsTab {
  if (raw === 'preferences' || raw === 'account' || raw === 'profile') return raw;
  return 'profile';
}

function roleBadgeMeta(role: UserRole, lang: 'id' | 'en'): { label: string; isGold: boolean } {
  switch (role) {
    case 'admin':
      return { label: 'Admin', isGold: true };
    case 'reviewer':
      return { label: 'Reviewer', isGold: true };
    case 'setter':
      return { label: 'Setter', isGold: true };
    default:
      return { label: lang === 'id' ? 'Pelajar' : 'Student', isGold: false };
  }
}

function SettingsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    supabase,
    status,
    user,
    profile,
    isAdmin,
    uiLang,
    setUiLang,
    theme,
    setTheme,
    signOut,
    refreshProfile,
  } = useAuth();

  const activeTab = resolveTab(searchParams.get('tab'));

  // Profile customization state
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [schoolName, setSchoolName] = useState('');
  const [province, setProvince] = useState('');
  const [dossierDraft, setDossierDraft] = useState<DossierDraftState>({
    track: '',
    trackGoal: '',
    schoolOfThought: '',
    favoriteQuote: '',
    quoteAuthor: '',
    accentInk: 'olive',
    socialLinks: [],
    pinnedItems: [],
    showActivityGrid: true,
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileErr, setProfileErr] = useState<string | null>(null);
  const [profileFieldErr, setProfileFieldErr] = useState<string | null>(null);
  const [profileSaved, setProfileSaved] = useState(false);

  // Avatar upload state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarErr, setAvatarErr] = useState<string | null>(null);
  const [avatarSaved, setAvatarSaved] = useState(false);

  // Preferences state
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [glossaryEnabled, setGlossaryEnabled] = useState(true);

  useEffect(() => {
    setSoundEnabled(!isSoundMuted());
    const unsubSound = subscribeSoundPref((muted) => setSoundEnabled(!muted));
    setGlossaryEnabled(isGlossaryHintsEnabled());
    const unsubGlossary = subscribeGlossaryPref(setGlossaryEnabled);
    return () => {
      unsubSound();
      unsubGlossary();
    };
  }, []);

  // Hydrate form from profile whenever profile updates
  const baseline = useMemo(() => {
    const rawSocials: ProfileSocialLink[] = Array.isArray(profile?.social_links)
      ? profile.social_links.filter(
          (x): x is ProfileSocialLink =>
            Boolean(x && typeof x.platform === 'string' && typeof x.value === 'string')
        )
      : [];
    const rawPins: PinnedItemInput[] = Array.isArray(profile?.pinned_items)
      ? profile.pinned_items
          .map((item): PinnedItemInput | null => {
            if (!item || typeof item !== 'object') return null;
            if (item.type === 'problem' && typeof item.id === 'string') {
              return { type: 'problem', id: item.id, note: typeof item.note === 'string' ? item.note : '' };
            }
            if (item.type === 'contest_result' && typeof item.contest_id === 'string') {
              return {
                type: 'contest_result',
                contest_id: item.contest_id,
                note: typeof item.note === 'string' ? item.note : '',
              };
            }
            return null;
          })
          .filter((x): x is PinnedItemInput => x !== null)
      : [];

    const dossier: DossierDraftState = {
      track: (profile?.track ?? '') as ProfileTrack | '',
      trackGoal: (profile?.track_goal ?? '').trim(),
      schoolOfThought: (profile?.school_of_thought ?? '') as SchoolOfThought | '',
      favoriteQuote: (profile?.favorite_quote ?? '').trim(),
      quoteAuthor: (profile?.quote_author ?? '').trim(),
      accentInk: normalizeAccentInk(profile?.accent_ink),
      socialLinks: rawSocials,
      pinnedItems: rawPins,
      showActivityGrid: profile?.show_activity_grid !== false,
    };

    return {
      displayName: (profile?.display_name ?? profile?.full_name ?? '').trim(),
      bio: (profile?.bio ?? '').trim(),
      schoolName: (profile?.school_name ?? profile?.school ?? '').trim(),
      province: (profile?.province ?? '').trim(),
      dossier,
      dossierKey: JSON.stringify(dossier),
    };
  }, [profile]);

  useEffect(() => {
    if (!profile) return;
    setDisplayName(baseline.displayName);
    setBio(baseline.bio);
    setSchoolName(baseline.schoolName);
    setProvince(baseline.province);
    setDossierDraft(baseline.dossier);
  }, [profile, baseline]);

  // Smoothly scroll to `#pinned-shelf` when deep-linked from profile empty prompt
  useEffect(() => {
    if (status !== 'authed' || activeTab !== 'profile') return;
    if (typeof window !== 'undefined' && window.location.hash === '#pinned-shelf') {
      const el = document.getElementById('pinned-shelf');
      if (el) {
        window.setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
      }
    }
  }, [status, activeTab]);

  const regionCooldown = useMemo(
    () => getRegionCooldownStatus(profile?.region_updated_at, isAdmin),
    [profile?.region_updated_at, isAdmin]
  );

  const isBasicDirty =
    displayName.trim() !== baseline.displayName ||
    bio.trim() !== baseline.bio ||
    (!regionCooldown.locked &&
      (schoolName.trim() !== baseline.schoolName || province.trim() !== baseline.province));

  const isDossierDirty = useMemo(
    () =>
      JSON.stringify({
        ...dossierDraft,
        trackGoal: dossierDraft.trackGoal.trim(),
        favoriteQuote: dossierDraft.favoriteQuote.trim(),
        quoteAuthor:
          dossierDraft.favoriteQuote.trim().length > 0 ? dossierDraft.quoteAuthor.trim() : '',
      }) !== baseline.dossierKey,
    [dossierDraft, baseline.dossierKey]
  );

  const isDirty = isBasicDirty || isDossierDirty;

  const resetAllDrafts = () => {
    setDisplayName(baseline.displayName);
    setBio(baseline.bio);
    setSchoolName(baseline.schoolName);
    setProvince(baseline.province);
    setDossierDraft(baseline.dossier);
    setProfileErr(null);
    setProfileFieldErr(null);
  };

  const setTab = (next: SettingsTab) => {
    router.replace(`/settings?tab=${next}`, { scroll: false });
  };

  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !supabase || !user) return;

    setAvatarErr(null);
    setAvatarSaved(false);

    const validation = validateAvatarFile(file);
    if (validation === 'invalid_type') {
      setAvatarErr(
        pick(
          uiLang,
          'Format gambar harus PNG, JPG, atau WEBP.',
          'Image must be a PNG, JPG, or WEBP file.'
        )
      );
      return;
    }
    if (validation === 'too_large') {
      setAvatarErr(
        pick(
          uiLang,
          'Ukuran file maksimal 2 MB sebelum diproses.',
          'Maximum file size is 2 MB before processing.'
        )
      );
      return;
    }

    setAvatarBusy(true);
    try {
      const processed = await processAvatarImage(file);
      const storagePath = `${user.id}/avatar-${Date.now()}.${processed.ext}`;
      const previousPath = extractAvatarStoragePath(profile?.avatar_url, user.id);

      const { error: uploadErr } = await supabase.storage
        .from('avatars')
        .upload(storagePath, processed.blob, {
          contentType: processed.contentType,
          cacheControl: '3600',
          upsert: true,
        });

      if (uploadErr) {
        throw new Error(
          uploadErr.message.includes('Bucket not found')
            ? pick(
                uiLang,
                'Bucket penyimpanan "avatars" belum dibuat. Jalankan migrasi SQL 004 di Supabase.',
                'Storage bucket "avatars" is missing. Please run SQL migration 004 in Supabase.'
              )
            : uploadErr.message
        );
      }

      const { data: pubData } = supabase.storage.from('avatars').getPublicUrl(storagePath);
      const nextUrl = pubData.publicUrl;

      const { error: updateErr } = await supabase
        .from('profiles')
        .update({ avatar_url: nextUrl })
        .eq('id', user.id);

      if (updateErr) throw new Error(updateErr.message);

      // Best-effort cleanup of prior avatar inside user's own folder
      if (previousPath && previousPath !== storagePath) {
        void supabase.storage.from('avatars').remove([previousPath]);
      }

      await refreshProfile();
      invalidateCachePrefix('profile:');
      setAvatarSaved(true);
      setTimeout(() => setAvatarSaved(false), 3000);
    } catch (err) {
      setAvatarErr(err instanceof Error ? err.message : t(uiLang, 'error_generic'));
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!supabase || !user || !profile?.avatar_url) return;
    setAvatarErr(null);
    setAvatarSaved(false);
    setAvatarBusy(true);
    try {
      const previousPath = extractAvatarStoragePath(profile.avatar_url, user.id);
      const { error: updateErr } = await supabase
        .from('profiles')
        .update({ avatar_url: null })
        .eq('id', user.id);

      if (updateErr) throw new Error(updateErr.message);

      if (previousPath) {
        void supabase.storage.from('avatars').remove([previousPath]);
      }

      await refreshProfile();
      invalidateCachePrefix('profile:');
      setAvatarSaved(true);
      setTimeout(() => setAvatarSaved(false), 3000);
    } catch (err) {
      setAvatarErr(err instanceof Error ? err.message : t(uiLang, 'error_generic'));
    } finally {
      setAvatarBusy(false);
    }
  };

  const saveAllProfileChanges = async () => {
    if (!supabase || !user || !isDirty) return;

    const cleanDisplayName = displayName.trim().slice(0, 80) || null;
    const cleanBio = bio.trim().slice(0, BIO_MAX) || null;
    const cleanSchool = schoolName.trim().replace(/\s+/g, ' ') || null;
    const cleanProvince = province.trim() || null;

    setProfileErr(null);
    setProfileFieldErr(null);
    setProfileSaved(false);
    setSavingProfile(true);

    try {
      // 1. Save Economist's Dossier customization columns via server-validated route
      //    (never touches `school` / `province` so the 30-day school cooldown is never affected)
      if (isDossierDirty) {
        const res = await fetch('/api/profile/customization', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            track: dossierDraft.track || null,
            track_goal: dossierDraft.trackGoal.trim() || null,
            school_of_thought: dossierDraft.schoolOfThought || null,
            favorite_quote: dossierDraft.favoriteQuote.trim() || null,
            quote_author:
              dossierDraft.favoriteQuote.trim().length > 0
                ? dossierDraft.quoteAuthor.trim() || null
                : null,
            accent_ink: dossierDraft.accentInk,
            social_links: dossierDraft.socialLinks,
            pinned_items: dossierDraft.pinnedItems,
            show_activity_grid: dossierDraft.showActivityGrid,
          }),
        });

        const json = (await res.json().catch(() => ({}))) as {
          error?: string;
          field?: string;
          message_en?: string;
          message_id?: string;
        };

        if (!res.ok) {
          if (json.field) setProfileFieldErr(json.field);
          const msg =
            uiLang === 'id'
              ? json.message_id || json.message_en || json.error || t(uiLang, 'error_generic')
              : json.message_en || json.message_id || json.error || t(uiLang, 'error_generic');
          throw new Error(msg);
        }
      }

      // 2. Save basic Identity / Region columns ONLY if modified
      if (isBasicDirty) {
        const primaryPayload: Record<string, string | null> = {
          display_name: cleanDisplayName,
          full_name: cleanDisplayName,
          bio: cleanBio,
        };

        if (!regionCooldown.locked) {
          if (cleanSchool !== (baseline.schoolName || null)) {
            primaryPayload.school_name = cleanSchool;
            primaryPayload.school = cleanSchool;
          }
          if (cleanProvince !== (baseline.province || null)) {
            primaryPayload.province = cleanProvince;
          }
        }

        const { error: err1 } = await supabase
          .from('profiles')
          .update(primaryPayload)
          .eq('id', user.id);

        if (err1) {
          const missingCol =
            err1.message.includes('display_name') ||
            err1.message.includes('bio') ||
            err1.message.includes('school_name');
          if (missingCol) {
            const fallbackPayload: Record<string, string | null> = {
              full_name: cleanDisplayName,
            };
            if (!regionCooldown.locked) {
              fallbackPayload.school = cleanSchool;
              fallbackPayload.province = cleanProvince;
            }
            const { error: err2 } = await supabase
              .from('profiles')
              .update(fallbackPayload)
              .eq('id', user.id);
            if (err2) throw new Error(err2.message);
            setProfileErr(
              pick(
                uiLang,
                'Nama & sekolah tersimpan, tetapi kolom bio/display_name memerlukan migrasi SQL 004 di Supabase.',
                'Name & school saved, but bio/display_name columns require running SQL migration 004 in Supabase.'
              )
            );
            await refreshProfile();
            return;
          }
          throw new Error(err1.message);
        }
      }

      invalidateCachePrefix('profile:');
      invalidateCachePrefix('rankings:');
      invalidateCachePrefix('user:');
      await refreshProfile();
      setProfileSaved(true);
      setTimeout(() => setProfileSaved(false), 3200);
    } catch (err) {
      const raw = err instanceof Error ? err.message : t(uiLang, 'error_generic');
      setProfileErr(formatAntiCheatError(raw, uiLang));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveAllProfileChanges();
  };

  if (status === 'loading') {
    return (
      <Container>
        <Loading />
      </Container>
    );
  }

  if (status !== 'authed' || !user || !profile) {
    return (
      <Container>
        <h1 className="mb-4 font-serif text-xl font-bold text-fg">{t(uiLang, 'settings')}</h1>
        <Panel>
          <LoginPrompt />
        </Panel>
      </Container>
    );
  }

  const navItems: { id: SettingsTab; icon: React.ReactNode; labelId: string; labelEn: string }[] = [
    {
      id: 'profile',
      icon: <UserCircle2 className="h-4 w-4" />,
      labelId: 'Kustomisasi Profil',
      labelEn: 'Profile Customization',
    },
    {
      id: 'preferences',
      icon: <SlidersHorizontal className="h-4 w-4" />,
      labelId: 'Preferensi',
      labelEn: 'Preferences',
    },
    {
      id: 'account',
      icon: <Shield className="h-4 w-4" />,
      labelId: 'Akun',
      labelEn: 'Account',
    },
  ];

  const roleMeta = roleBadgeMeta(profile.role, uiLang);
  const memberSince = profile.created_at || user.created_at;

  return (
    <Container className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-4">
        <div>
          <p className="eyebrow">{pick(uiLang, 'Akun & Antarmuka', 'Account & Preferences')}</p>
          <h1 className="mt-1 font-serif text-2xl font-medium tracking-tight text-fg sm:text-3xl">
            {t(uiLang, 'settings')}
          </h1>
          <p className="mt-1 text-xs text-muted">
            {pick(
              uiLang,
              'Pengaturan profil, tampilan, dan akun.',
              'Profile, display, and account settings.'
            )}
          </p>
        </div>
        {profile.handle && (
          <Link href={`/u/${profile.handle}`} className="btn-ghost">
            <UserIcon className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>{pick(uiLang, 'Lihat Profil Publik', 'View Public Profile')}</span>
          </Link>
        )}
      </div>

      {/* Mobile horizontal underline tabs */}
      <div className="flex gap-5 overflow-x-auto border-b border-line md:hidden">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 pb-2.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-gold text-fg'
                  : 'border-transparent text-muted hover:text-fg'
              }`}
            >
              {item.icon}
              <span>{uiLang === 'id' ? item.labelId : item.labelEn}</span>
            </button>
          );
        })}
      </div>

      {/* Two-Column Settings Layout */}
      <div className="grid grid-cols-1 gap-8 md:grid-cols-12">
        {/* Left Sidebar (Desktop) */}
        <aside className="hidden md:col-span-3 md:block">
          <nav
            aria-label={pick(uiLang, 'Navigasi pengaturan', 'Settings navigation')}
            className="space-y-1 border-r border-line pr-4"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex w-full items-center gap-2.5 border-l-2 px-3 py-2 text-left text-xs font-medium transition-colors ${
                    active
                      ? 'border-gold bg-panel text-fg'
                      : 'border-transparent text-muted hover:bg-panel/60 hover:text-fg'
                  }`}
                >
                  <span className={active ? 'text-gold' : 'text-muted'}>{item.icon}</span>
                  <span>{uiLang === 'id' ? item.labelId : item.labelEn}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Main Content Pane */}
        <div className="space-y-5 md:col-span-9">
          {/* ── TAB 1: PROFILE CUSTOMIZATION ── */}
          {activeTab === 'profile' && (
            <>
              {/* Profile Picture Card */}
              <Panel
                title={pick(uiLang, 'Foto Profil', 'Profile Picture')}
                right={
                  avatarSaved ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-ac">
                      <Check className="h-3.5 w-3.5" />
                      <span>{pick(uiLang, 'Foto diperbarui', 'Photo updated')}</span>
                    </span>
                  ) : undefined
                }
              >
                <div className="p-5">
                  {avatarErr && <ErrorNote message={avatarErr} />}
                  <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
                    <UserAvatar
                      src={profile.avatar_url}
                      name={displayName || profile.full_name}
                      handle={profile.handle}
                      size="xl"
                    />

                    <div className="min-w-0 flex-1 space-y-2.5">
                      <div>
                        <div className="text-sm font-medium text-fg">
                          {pick(uiLang, 'Ubah foto profil publik Anda', 'Update your public avatar')}
                        </div>
                        <p className="mt-0.5 text-xs text-muted">
                          {pick(
                            uiLang,
                            'PNG, JPG, atau WEBP (maks. 2 MB), dipotong persegi 256×256 px.',
                            'PNG, JPG, or WEBP (max 2 MB), cropped to 256×256 px.'
                          )}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleAvatarSelected}
                          className="sr-only"
                        />
                        <button
                          type="button"
                          disabled={avatarBusy}
                          onClick={() => fileInputRef.current?.click()}
                          className="btn text-xs"
                        >
                          <Camera className="h-3.5 w-3.5" />
                          <span>
                            {avatarBusy
                              ? pick(uiLang, 'Mengunggah…', 'Uploading…')
                              : pick(uiLang, 'Unggah Foto', 'Upload Photo')}
                          </span>
                        </button>

                        {profile.avatar_url && (
                          <button
                            type="button"
                            disabled={avatarBusy}
                            onClick={handleRemoveAvatar}
                            className="btn-ghost text-xs text-muted hover:border-wa/50 hover:text-wa"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>{pick(uiLang, 'Hapus Foto', 'Remove Photo')}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </Panel>

              {/* Identity, Bio & Region Form */}
              <Panel
                title={pick(uiLang, 'Identitas, Bio & Wilayah', 'Identity, Bio & Region')}
                right={
                  profileSaved ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-ac">
                      <Check className="h-3.5 w-3.5" />
                      <span>{pick(uiLang, 'Perubahan tersimpan', 'Changes saved')}</span>
                    </span>
                  ) : isDirty ? (
                    <span className="text-[11px] font-medium text-gold">
                      {pick(uiLang, 'Belum disimpan', 'Unsaved changes')}
                    </span>
                  ) : undefined
                }
              >
                <form onSubmit={handleSaveProfile} className="space-y-4 p-5">
                  {profileErr && <ErrorNote message={profileErr} />}

                  <div>
                    <label htmlFor="settings-display-name" className="label">
                      {pick(uiLang, 'Nama Tampilan', 'Display Name')}
                    </label>
                    <input
                      id="settings-display-name"
                      type="text"
                      maxLength={80}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder={pick(
                        uiLang,
                        'Nama lengkap atau nama panggilan Anda',
                        'Your full name or preferred display name'
                      )}
                      className="input"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label htmlFor="settings-bio" className="text-xs font-semibold text-muted">
                        Bio
                      </label>
                      <span
                        className={`mono tabular-nums text-[11px] ${
                          bio.length >= 220 ? 'text-gold' : 'text-subtle'
                        }`}
                      >
                        {bio.length} / {BIO_MAX}
                      </span>
                    </div>
                    <textarea
                      id="settings-bio"
                      rows={3}
                      maxLength={BIO_MAX}
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                      placeholder={pick(
                        uiLang,
                        'Ceritakan minat ekonomi Anda, target OSN/IEO, atau tim belajar Anda…',
                        'Share your economics interests, OSN/IEO goals, or study club…'
                      )}
                      className="input resize-none leading-relaxed"
                    />
                  </div>

                  {regionCooldown.locked && regionCooldown.unlockAt && (
                    <div className="flex items-start gap-2 rounded-md border border-gold/35 bg-gold/10 px-3 py-2 text-xs text-gold">
                      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        {pick(
                          uiLang,
                          `Sekolah dan provinsi terkunci hingga ${formatDate(regionCooldown.unlockAt.toISOString(), uiLang)} (${regionCooldown.daysRemaining} hari lagi) untuk mencegah manipulasi papan peringkat daerah.`,
                          `School and province edits are locked until ${formatDate(regionCooldown.unlockAt.toISOString(), uiLang)} (${regionCooldown.daysRemaining} days left) under our 30-day regional fair-play cooldown.`
                        )}
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="settings-school" className="label">
                        {pick(uiLang, 'Asal Sekolah', 'School Name')}
                      </label>
                      <input
                        id="settings-school"
                        type="text"
                        maxLength={120}
                        disabled={regionCooldown.locked}
                        value={schoolName}
                        onChange={(e) => setSchoolName(e.target.value)}
                        placeholder={pick(uiLang, 'cth. SMAN 8 Jakarta', 'e.g. SMAN 8 Jakarta')}
                        className="input disabled:cursor-not-allowed disabled:opacity-60"
                      />
                      <p className="mt-1 text-[11px] text-subtle">
                        {pick(
                          uiLang,
                          'Digunakan untuk papan peringkat sekolah (jeda ubah 30 hari).',
                          'Used for the School leaderboard (30-day edit cooldown).'
                        )}
                      </p>
                    </div>

                    <div>
                      <label htmlFor="settings-province" className="label">
                        {pick(uiLang, 'Provinsi', 'Province')}
                      </label>
                      <select
                        id="settings-province"
                        disabled={regionCooldown.locked}
                        value={province}
                        onChange={(e) => setProvince(e.target.value)}
                        className="input disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <option value="">
                          {pick(uiLang, '— Pilih provinsi —', '— Select province —')}
                        </option>
                        {INDONESIA_PROVINCES.map((p) => (
                          <option key={p.value} value={p.value}>
                            {uiLang === 'id' ? p.labelId : p.labelEn}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <DossierIdentityFields
                    draft={dossierDraft}
                    onChange={setDossierDraft}
                    fieldError={profileFieldErr}
                  />

                  <div className="flex items-center justify-end gap-2.5 border-t border-line pt-4">
                    {isDirty && (
                      <button
                        type="button"
                        onClick={resetAllDrafts}
                        className="btn-ghost text-xs"
                      >
                        {t(uiLang, 'cancel')}
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={!isDirty || savingProfile}
                      className="btn-gold text-xs"
                    >
                      {savingProfile
                        ? pick(uiLang, 'Menyimpan…', 'Saving…')
                        : pick(uiLang, 'Simpan Perubahan', 'Save Changes')}
                    </button>
                  </div>
                </form>
              </Panel>

              <DossierAppearanceAndPins
                draft={dossierDraft}
                onChange={setDossierDraft}
                avatarUrl={profile.avatar_url}
                displayName={displayName || profile.full_name}
                handle={profile.handle}
                userId={user.id}
                isDirty={isDirty}
                saving={savingProfile}
                onSave={() => void saveAllProfileChanges()}
                onReset={resetAllDrafts}
              />
            </>
          )}

          {/* ── TAB 2: PREFERENCES ── */}
          {activeTab === 'preferences' && (
            <Panel title={pick(uiLang, 'Preferensi Antarmuka', 'Interface Preferences')}>
              <div className="divide-y divide-line">
                {/* Interface Language */}
                <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-fg">
                      {pick(uiLang, 'Bahasa Antarmuka', 'Interface Language')}
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      {pick(
                        uiLang,
                        'Bahasa bawaan untuk navigasi, tabel, dan pembahasan soal.',
                        'Default language for navigation, tables, and problem statements.'
                      )}
                    </p>
                  </div>
                  <div className="inline-flex rounded-md border border-line bg-panel-alt p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setUiLang('id')}
                      className={`rounded px-3 py-1 font-medium transition-colors ${
                        uiLang === 'id'
                          ? 'bg-olive text-[#F3F1EA]'
                          : 'text-muted hover:text-fg'
                      }`}
                    >
                      Bahasa Indonesia
                    </button>
                    <button
                      type="button"
                      onClick={() => setUiLang('en')}
                      className={`rounded px-3 py-1 font-medium transition-colors ${
                        uiLang === 'en'
                          ? 'bg-olive text-[#F3F1EA]'
                          : 'text-muted hover:text-fg'
                      }`}
                    >
                      English
                    </button>
                  </div>
                </div>

                {/* Appearance Theme */}
                <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-fg">
                      {pick(uiLang, 'Tema Tampilan', 'Appearance Theme')}
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      {pick(
                        uiLang,
                        'Pilih mode gelap atau terang.',
                        'Switch between dark and light mode.'
                      )}
                    </p>
                  </div>
                  <div className="inline-flex rounded-md border border-line bg-panel-alt p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setTheme('dark')}
                      className={`rounded px-3 py-1 font-medium transition-colors ${
                        theme === 'dark'
                          ? 'bg-olive text-[#F3F1EA]'
                          : 'text-muted hover:text-fg'
                      }`}
                    >
                      {pick(uiLang, 'Gelap', 'Dark')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTheme('light')}
                      className={`rounded px-3 py-1 font-medium transition-colors ${
                        theme === 'light'
                          ? 'bg-olive text-[#F3F1EA]'
                          : 'text-muted hover:text-fg'
                      }`}
                    >
                      {pick(uiLang, 'Terang', 'Light')}
                    </button>
                  </div>
                </div>

                {/* Submission Sound Effects */}
                <div className="flex items-center justify-between gap-4 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-fg">
                      {pick(uiLang, 'Efek Suara Pengumpulan', 'Submission Sound Effects')}
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      {pick(
                        uiLang,
                        'Putar suara singkat saat jawaban dinilai.',
                        'Play a short sound when an answer is graded.'
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={soundEnabled}
                    onClick={() => {
                      const next = !soundEnabled;
                      setSoundEnabled(next);
                      setSoundMuted(!next);
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus:outline-none focus:ring-2 focus:ring-gold/50 ${
                      soundEnabled
                        ? 'border-gold/60 bg-gold'
                        : 'border-line-strong bg-panel-alt'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                        soundEnabled
                          ? 'translate-x-5 bg-[#141912]'
                          : 'translate-x-1 bg-muted'
                      }`}
                    />
                  </button>
                </div>

                {/* Editorial Glossary Hints */}
                <div className="flex items-center justify-between gap-4 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-fg">
                      {pick(uiLang, 'Petunjuk Glosarium Pembahasan', 'Editorial Glossary Hints')}
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      {pick(
                        uiLang,
                        'Garis bawahi istilah glosarium di pembahasan untuk definisi singkat.',
                        'Underline glossary terms inside editorials for quick definitions.'
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={glossaryEnabled}
                    onClick={() => {
                      const next = !glossaryEnabled;
                      setGlossaryEnabled(next);
                      setGlossaryHintsEnabled(next);
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus:outline-none focus:ring-2 focus:ring-gold/50 ${
                      glossaryEnabled
                        ? 'border-gold/60 bg-gold'
                        : 'border-line-strong bg-panel-alt'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                        glossaryEnabled
                          ? 'translate-x-5 bg-[#141912]'
                          : 'translate-x-1 bg-muted'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </Panel>
          )}

          {/* ── TAB 3: ACCOUNT ── */}
          {activeTab === 'account' && (
            <Panel title={pick(uiLang, 'Ringkasan Akun', 'Account Summary')}>
              <div className="divide-y divide-line text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
                  <span className="text-xs font-medium text-muted">
                    {pick(uiLang, 'Email Terhubung', 'Connected Email')}
                  </span>
                  <span className="mono text-xs text-fg">{profile.email || user.email || '—'}</span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
                  <span className="text-xs font-medium text-muted">Handle</span>
                  <span className="mono text-xs font-semibold text-gold">
                    {profile.handle ? `@${profile.handle}` : '—'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
                  <span className="text-xs font-medium text-muted">
                    {pick(uiLang, 'Peran', 'Role')}
                  </span>
                  <span
                    className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                      roleMeta.isGold
                        ? 'border-gold/40 bg-gold/10 text-gold'
                        : 'border-line-strong bg-panel-alt text-fg'
                    }`}
                  >
                    {roleMeta.label}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
                  <span className="text-xs font-medium text-muted">
                    {pick(uiLang, 'Anggota Sejak', 'Member Since')}
                  </span>
                  <span className="mono text-xs text-fg">
                    {memberSince ? formatDate(memberSince, uiLang) : '—'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-4 px-5 py-4">
                  <div className="text-xs text-muted">
                    {pick(
                      uiLang,
                      'Akhiri sesi Google Anda di perangkat ini.',
                      'Sign out of your Google session on this device.'
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void signOut()}
                    className="btn-ghost text-xs text-wa hover:border-wa/60"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>{t(uiLang, 'logout')}</span>
                  </button>
                </div>
              </div>
            </Panel>
          )}
        </div>
      </div>
    </Container>
  );
}

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <Container>
          <Loading />
        </Container>
      }
    >
      <SettingsContent />
    </Suspense>
  );
}
