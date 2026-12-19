'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Lock, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { formatDate } from '@/lib/data';
import { getRegionCooldownStatus } from '@/lib/elo';
import { pick, t } from '@/lib/i18n/dictionary';
import { INDONESIA_PROVINCES } from '@/lib/indonesia-provinces';
import { formatAntiCheatError } from '@/lib/problems-api';
import { invalidateCachePrefix } from '@/lib/client-cache';
import { ErrorNote } from '@/components/ui/Primitives';

interface ProfileAffiliationModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

export function ProfileAffiliationModal({ open, onClose, onSaved }: ProfileAffiliationModalProps) {
  const { supabase, user, profile, isAdmin, uiLang, refreshProfile } = useAuth();
  const [province, setProvince] = useState('');
  const [schoolName, setSchoolName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cooldown = useMemo(
    () => getRegionCooldownStatus(profile?.region_updated_at, isAdmin),
    [profile?.region_updated_at, isAdmin]
  );

  useEffect(() => {
    if (open && profile) {
      setProvince(profile.province ?? '');
      setSchoolName(profile.school_name ?? profile.school ?? '');
      setError(null);
    }
  }, [open, profile]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !user) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setError(null);
    setSaving(true);

    const cleanSchool = schoolName.trim().replace(/\s+/g, ' ') || null;
    const cleanProvince = province.trim() || null;

    // Attempt with school_name + school; if migration 003 isn't applied yet, gracefully fall back to legacy `school`
    let updErr = (
      await supabase
        .from('profiles')
        .update({
          province: cleanProvince,
          school_name: cleanSchool,
          school: cleanSchool,
        })
        .eq('id', user.id)
    ).error;

    if (updErr && /school_name/i.test(updErr.message)) {
      updErr = (
        await supabase
          .from('profiles')
          .update({
            province: cleanProvince,
            school: cleanSchool,
          })
          .eq('id', user.id)
      ).error;
    }

    setSaving(false);
    if (updErr) {
      setError(formatAntiCheatError(updErr.message, uiLang));
      return;
    }

    invalidateCachePrefix('rankings:');
    invalidateCachePrefix('user:');
    await refreshProfile();
    onSaved?.();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-affiliation-title"
    >
      <div className="card w-full max-w-md overflow-hidden">
        <div className="card-head">
          <h2 id="edit-affiliation-title" className="card-title">
            {pick(uiLang, 'Sunting Afiliasi Sekolah & Provinsi', 'Edit School & Province')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-muted hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4 p-5">
          {error && <ErrorNote message={error} />}
          {cooldown.locked && cooldown.unlockAt && (
            <div className="flex items-start gap-2 rounded-md border border-gold/35 bg-gold/10 px-3 py-2 text-xs text-gold">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                {pick(
                  uiLang,
                  `Terkunci hingga ${formatDate(cooldown.unlockAt.toISOString(), uiLang)} (jeda 30 hari).`,
                  `Locked until ${formatDate(cooldown.unlockAt.toISOString(), uiLang)} (30-day cooldown).`
                )}
              </span>
            </div>
          )}

          <div>
            <label htmlFor="modal-province" className="label">
              {pick(uiLang, 'Provinsi', 'Province')}
            </label>
            <select
              id="modal-province"
              disabled={cooldown.locked}
              value={province}
              onChange={(e) => setProvince(e.target.value)}
              className="input disabled:cursor-not-allowed disabled:opacity-60"
            >
              <option value="">
                {pick(uiLang, '— Pilih Provinsi (opsional) —', '— Select Province (optional) —')}
              </option>
              {INDONESIA_PROVINCES.map((p) => (
                <option key={p.value} value={p.value}>
                  {uiLang === 'id' ? p.labelId : p.labelEn}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="modal-school" className="label">
              {pick(uiLang, 'Nama Sekolah / Institusi', 'School / Institution Name')}
            </label>
            <input
              id="modal-school"
              type="text"
              maxLength={100}
              disabled={cooldown.locked}
              value={schoolName}
              onChange={(e) => setSchoolName(e.target.value)}
              placeholder="SMAN 8 Jakarta"
              className="input disabled:cursor-not-allowed disabled:opacity-60"
            />
            <p className="mt-1 text-xs text-muted">
              {pick(
                uiLang,
                'Gunakan format standar (misal: SMAN 8 Jakarta). Setelah disimpan, sekolah & provinsi terkunci selama 30 hari.',
                'Use a clean canonical name (e.g., SMAN 8 Jakarta). Once saved, school & province lock for 30 days.'
              )}
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="btn-ghost text-xs">
              {t(uiLang, 'cancel')}
            </button>
            <button type="submit" disabled={saving || cooldown.locked} className="btn text-xs">
              {saving ? pick(uiLang, 'Menyimpan…', 'Saving…') : t(uiLang, 'save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
