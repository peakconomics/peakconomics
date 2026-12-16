'use client';

import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { callAdminDeleteSubmission } from '@/lib/admin-submissions';
import { pick } from '@/lib/i18n/dictionary';
import type { UiLanguage } from '@/lib/types';

interface AdminDeleteSubmissionControlProps {
  supabase: SupabaseClient | null;
  submissionId: string;
  uiLang: UiLanguage;
  onDeleted: (submissionId: string) => void;
  onError?: (message: string) => void;
}

/**
 * Inline admin-only submission deletion control with explicit two-step confirmation
 * (`Delete` -> `Confirm Delete` / `Cancel`) backed by `public.admin_delete_submission()`.
 */
export function AdminDeleteSubmissionControl({
  supabase,
  submissionId,
  uiLang,
  onDeleted,
  onError,
}: AdminDeleteSubmissionControlProps) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    if (!supabase || busy) return;
    setBusy(true);
    try {
      const res = await callAdminDeleteSubmission(supabase, submissionId, uiLang);
      if (!res.ok) {
        onError?.(res.error);
        setConfirming(false);
        return;
      }
      onDeleted(submissionId);
    } finally {
      setBusy(false);
    }
  };

  if (confirming) {
    return (
      <div className="inline-flex items-center gap-1.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleConfirm()}
          className="rounded-[2px] border border-wa bg-wa/15 px-2 py-0.5 text-[11px] font-semibold text-wa transition-colors hover:bg-wa/25 disabled:opacity-50"
        >
          {busy
            ? pick(uiLang, 'Menghapus…', 'Deleting…')
            : pick(uiLang, 'Konfirmasi Hapus', 'Confirm Delete')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setConfirming(false)}
          className="rounded-[2px] border border-line px-2 py-0.5 text-[11px] text-muted transition-colors hover:border-line-strong hover:text-fg"
        >
          {pick(uiLang, 'Batal', 'Cancel')}
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setConfirming(true)}
      title={pick(uiLang, 'Hapus pengumpulan (Admin)', 'Delete submission (Admin)')}
      aria-label={pick(uiLang, 'Hapus pengumpulan', 'Delete submission')}
      className="inline-flex items-center gap-1 rounded-[2px] border border-line px-2 py-0.5 text-[11px] text-muted transition-colors hover:border-wa/60 hover:text-wa"
    >
      <Trash2 className="h-3 w-3" strokeWidth={1.5} />
      <span>{pick(uiLang, 'Hapus', 'Delete')}</span>
    </button>
  );
}
