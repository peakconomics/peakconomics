'use client';

import React, { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { checkJournalBalance, STANDARD_ACCOUNTS } from '@/lib/grading/engine';
import { formatCurrencyIdr } from '@/lib/rating';
import { pick, t } from '@/lib/i18n/dictionary';
import { JournalLineInput, UiLanguage } from '@/lib/types';
import { EditorialSelect, type EditorialSelectOption } from '@/components/ui/EditorialSelect';

interface JournalSolverProps {
  uiLang: UiLanguage;
  submitting: boolean;
  cooldownSeconds?: number;
  onSubmit: (lines: JournalLineInput[]) => void;
}

export function JournalSolver({
  uiLang,
  submitting,
  cooldownSeconds = 0,
  onSubmit,
}: JournalSolverProps) {
  const [rows, setRows] = useState<JournalLineInput[]>([
    { accountCode: '1101', side: 'D', amount: 0 },
    { accountCode: '4103', side: 'C', amount: 0 },
  ]);

  const balance = useMemo(() => checkJournalBalance(rows), [rows]);

  const accountOptions = useMemo<EditorialSelectOption<string>[]>(
    () =>
      STANDARD_ACCOUNTS.map((acc) => ({
        value: acc.code,
        label: `${acc.code} · ${uiLang === 'id' ? acc.nameId : acc.nameEn}`,
      })),
    [uiLang]
  );

  const sideOptions: EditorialSelectOption<'D' | 'C'>[] = [
    { value: 'D', label: 'Debit' },
    { value: 'C', label: 'Credit' },
  ];

  const updateRow = (idx: number, patch: Partial<JournalLineInput>) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-md border border-line">
        <table className="tbl">
          <thead>
            <tr>
              <th>{pick(uiLang, 'Akun', 'Account')}</th>
              <th className="w-24">D / C</th>
              <th className="w-36 text-right">{pick(uiLang, 'Nominal', 'Amount')}</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => (
              <tr key={idx}>
                <td>
                  <EditorialSelect
                    mono
                    value={row.accountCode}
                    options={accountOptions}
                    onChange={(code) => updateRow(idx, { accountCode: code })}
                    buttonClassName="py-1 text-xs"
                  />
                </td>
                <td>
                  <EditorialSelect
                    mono
                    value={row.side}
                    options={sideOptions}
                    onChange={(side) => updateRow(idx, { side })}
                    buttonClassName="py-1 text-xs font-semibold"
                  />
                </td>
                <td>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={row.amount === 0 ? '' : row.amount}
                    onChange={(e) =>
                      updateRow(idx, { amount: e.target.value === '' ? 0 : Number(e.target.value) })
                    }
                    placeholder="0"
                    className="input mono py-1 text-right text-xs font-semibold"
                  />
                </td>
                <td className="text-center">
                  <button
                    type="button"
                    onClick={() => rows.length > 2 && setRows((prev) => prev.filter((_, i) => i !== idx))}
                    disabled={rows.length <= 2}
                    className="text-muted hover:text-wa disabled:opacity-30"
                    aria-label="Remove row"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <button
          type="button"
          onClick={() => setRows((prev) => [...prev, { accountCode: '1101', side: 'D', amount: 0 }])}
          className="btn-ghost py-1 text-xs"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{pick(uiLang, 'Tambah Baris', 'Add Row')}</span>
        </button>

        <div className="mono text-muted">
          D: <strong className="text-fg">{formatCurrencyIdr(balance.totalDebit)}</strong>
          <span className="mx-2">|</span>
          C: <strong className="text-fg">{formatCurrencyIdr(balance.totalCredit)}</strong>
        </div>
      </div>

      <div
        className={`rounded-md border px-3 py-2 text-xs font-medium ${
          balance.balanced ? 'border-ac/40 bg-ac/10 text-ac' : 'border-pr/40 bg-pr/10 text-pr'
        }`}
      >
        {balance.balanced
          ? pick(uiLang, 'Seimbang (Debit = Kredit)', 'Balanced (Debit = Credit)')
          : pick(uiLang, 'Belum seimbang — Total Debit harus sama dengan Total Kredit.', 'Unbalanced — Total Debit must equal Total Credit.')}
      </div>

      <button
        type="button"
        onClick={() => onSubmit(rows)}
        disabled={submitting || !balance.balanced || cooldownSeconds > 0}
        className="btn w-full"
      >
        {submitting
          ? pick(uiLang, 'Menilai…', 'Grading…')
          : cooldownSeconds > 0
            ? uiLang === 'id'
              ? `Tunggu ${cooldownSeconds}d sebelum menjawab lagi`
              : `Wait ${cooldownSeconds}s before retrying`
            : t(uiLang, 'submit')}
      </button>
    </div>
  );
}
