'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { pick } from '@/lib/i18n/dictionary';
import { INDONESIA_PROVINCES } from '@/lib/indonesia-provinces';
import { Container, ErrorNote, Loading } from '@/components/ui/Primitives';

const HANDLE_RE = /^[A-Za-z0-9_]{3,20}$/;

function OnboardingInner() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get('next') || '/';
  const { supabase, status, user, profile, uiLang, refreshProfile } = useAuth();

  const [handle, setHandle] = useState('');
  const [school, setSchool] = useState('');
  const [province, setProvince] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (status === 'anon') {
      router.replace('/login');
    } else if (status === 'authed' && profile?.onboarded && profile.handle) {
      router.replace(next);
    }
  }, [status, profile, router, next]);

  if (status === 'loading' || !user) {
    return (
      <Container>
        <Loading />
      </Container>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setError(null);

    const trimmed = handle.trim();
    if (!HANDLE_RE.test(trimmed)) {
      setError(
        pick(
          uiLang,
          'Handle harus terdiri dari 3–20 karakter huruf, angka, atau garis bawah (_).',
          'Handle must be 3–20 characters using letters, numbers, or underscores (_).'
        )
      );
      return;
    }

    setSaving(true);
    try {
      // Check uniqueness against public_profiles (case-insensitive)
      const { data: taken } = await supabase
        .from('public_profiles')
        .select('id')
        .ilike('handle', trimmed)
        .neq('id', user.id)
        .maybeSingle();

      if (taken) {
        setError(
          pick(uiLang, `Handle "${trimmed}" sudah digunakan.`, `Handle "${trimmed}" is already taken.`)
        );
        setSaving(false);
        return;
      }

      const cleanSchool = school.trim().replace(/\s+/g, ' ') || null;
      const cleanProvince = province.trim() || null;

      let { error: updErr } = await supabase
        .from('profiles')
        .update({
          handle: trimmed,
          school: cleanSchool,
          school_name: cleanSchool,
          province: cleanProvince,
          onboarded: true,
        })
        .eq('id', user.id);

      if (updErr && /school_name/i.test(updErr.message)) {
        const retry = await supabase
          .from('profiles')
          .update({
            handle: trimmed,
            school: cleanSchool,
            province: cleanProvince,
            onboarded: true,
          })
          .eq('id', user.id);
        updErr = retry.error;
      }

      if (updErr) {
        setError(
          updErr.code === '23505'
            ? pick(uiLang, 'Handle sudah digunakan.', 'Handle is already taken.')
            : updErr.message
        );
        setSaving(false);
        return;
      }

      await refreshProfile();
      router.replace(next);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unexpected error');
      setSaving(false);
    }
  };

  return (
    <Container className="py-10">
      <div className="card mx-auto max-w-md p-6">
        <h1 className="font-serif text-xl font-bold text-fg">
          {pick(uiLang, 'Lengkapi Profil Peakconomics', 'Complete Your Peakconomics Profile')}
        </h1>
        <p className="mt-1.5 text-sm text-muted">
          {pick(
            uiLang,
            'Pilih handle unik yang akan ditampilkan pada papan peringkat, kontes, dan klasemen harian Peak Trillion.',
            'Choose a unique handle that will appear on rankings, contests, and Peak Trillion daily leaderboards.'
          )}
        </p>

        {profile?.role === 'admin' && (
          <div className="mt-3 rounded-md border border-link/40 bg-link/10 px-3 py-2 text-xs text-link">
            {pick(
              uiLang,
              'Akun Anda terdaftar sebagai Admin platform — Anda dapat langsung menerbitkan soal dan membuat kontes.',
              'Your account has Admin privileges — you can publish problems and create contests immediately.'
            )}
          </div>
        )}

        {error && <ErrorNote message={error} />}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="handle" className="label">
              Handle *
            </label>
            <input
              id="handle"
              type="text"
              required
              minLength={3}
              maxLength={20}
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              placeholder="e.g. econ_solver"
              className="input mono"
            />
            <p className="mt-1 text-xs text-muted">
              {pick(uiLang, '3–20 karakter: huruf, angka, atau _', '3–20 characters: letters, numbers, or _')}
            </p>
          </div>

          <div>
            <label htmlFor="school" className="label">
              {pick(uiLang, 'Sekolah / Institusi (opsional)', 'School / Institution (optional)')}
            </label>
            <input
              id="school"
              type="text"
              maxLength={100}
              value={school}
              onChange={(e) => setSchool(e.target.value)}
              placeholder="SMAN 8 Jakarta"
              className="input"
            />
            <p className="mt-1 text-xs text-muted">
              {pick(
                uiLang,
                'Contoh format: SMAN 8 Jakarta, SMAK 1 BPK Penabur, MAN IC Serpong.',
                'Example format: SMAN 8 Jakarta, SMAK 1 BPK Penabur, MAN IC Serpong.'
              )}
            </p>
          </div>

          <div>
            <label htmlFor="province" className="label">
              {pick(uiLang, 'Provinsi (opsional)', 'Province (optional)')}
            </label>
            <select
              id="province"
              value={province}
              onChange={(e) => setProvince(e.target.value)}
              className="input"
            >
              <option value="">
                {pick(uiLang, '— Pilih Provinsi —', '— Select Province —')}
              </option>
              {INDONESIA_PROVINCES.map((p) => (
                <option key={p.value} value={p.value}>
                  {uiLang === 'id' ? p.labelId : p.labelEn}
                </option>
              ))}
            </select>
          </div>

          <button type="submit" disabled={saving} className="btn w-full">
            {saving
              ? pick(uiLang, 'Menyimpan…', 'Saving…')
              : pick(uiLang, 'Simpan & Masuk', 'Save & Continue')}
          </button>
        </form>
      </div>
    </Container>
  );
}

export default function OnboardingPage() {
  return (
    <Suspense fallback={<Container><Loading /></Container>}>
      <OnboardingInner />
    </Suspense>
  );
}
