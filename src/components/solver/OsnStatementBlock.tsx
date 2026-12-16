'use client';

import React from 'react';
import { pick, resolveBilingualPair } from '@/lib/i18n/dictionary';
import {
  normalizeQuestionFormat,
  parseKompleks1234Payload,
  parseSebabAkibatPayload,
} from '@/lib/osn-formats';
import type { ProblemFormat, QuestionFormat, UiLanguage } from '@/lib/types';
import { MarkdownMath } from '@/components/ui/MarkdownMath';

interface OsnStatementBlockProps {
  problemFormat: ProblemFormat;
  questionFormat?: QuestionFormat;
  formatPayload?: unknown;
  statementLang: UiLanguage;
  proseScaleClass?: string;
}

/**
 * Renders structured OSN statement layouts (`Sebab-Akibat` and `Kompleks 1-2-3-4`)
 * identically across `/problems/[code]`, Full-Screen Focus Mode, and Setter Studio Live Preview.
 * Safely degrades when `format_payload` is missing or partial.
 */
export function OsnStatementBlock({
  problemFormat,
  questionFormat,
  formatPayload,
  statementLang,
  proseScaleClass = '',
}: OsnStatementBlockProps) {
  const qf = normalizeQuestionFormat(questionFormat, problemFormat);

  if (qf === 'sebab_akibat') {
    const parsed = parseSebabAkibatPayload(formatPayload);
    const stmtText = resolveBilingualPair(parsed.statement.id, parsed.statement.en, statementLang, '');
    const reasonText = resolveBilingualPair(parsed.reason.id, parsed.reason.en, statementLang, '');
    if (!stmtText.trim() && !reasonText.trim()) return null;

    return (
      <div className="space-y-4 rounded-[2px] border border-line bg-panel/40 p-4 sm:p-5">
        <div>
          <div className="eyebrow mb-1.5 text-subtle">
            {pick(statementLang, 'Pernyataan', 'Statement')}
          </div>
          {stmtText.trim() ? (
            <MarkdownMath
              content={stmtText}
              className={`${proseScaleClass} [&>p:last-child]:mb-0`}
            />
          ) : (
            <p className="text-xs italic text-subtle">
              {pick(statementLang, '(Pernyataan belum diisi)', '(Statement not entered)')}
            </p>
          )}
        </div>

        {/* Crisp Centered SEBAB / BECAUSE Hairline Divider */}
        <div className="flex items-center gap-3 py-1" role="separator">
          <div className="h-[1px] flex-1 bg-line-strong" />
          <span className="mono text-[11px] font-semibold uppercase tracking-[0.22em] text-gold">
            {statementLang === 'id' ? 'SEBAB' : 'BECAUSE'}
          </span>
          <div className="h-[1px] flex-1 bg-line-strong" />
        </div>

        <div>
          <div className="eyebrow mb-1.5 text-subtle">
            {pick(statementLang, 'Alasan', 'Reason')}
          </div>
          {reasonText.trim() ? (
            <MarkdownMath
              content={reasonText}
              className={`${proseScaleClass} [&>p:last-child]:mb-0`}
            />
          ) : (
            <p className="text-xs italic text-subtle">
              {pick(statementLang, '(Alasan belum diisi)', '(Reason not entered)')}
            </p>
          )}
        </div>
      </div>
    );
  }

  if (qf === 'kompleks_1234') {
    const parsed = parseKompleks1234Payload(formatPayload);
    const hasAny = parsed.statements.some((s) => (s.id || s.en).trim().length > 0);
    if (!hasAny) return null;

    return (
      <div className="divide-y divide-line rounded-[2px] border border-line bg-panel/35">
        {parsed.statements.map((st, idx) => {
          const text = resolveBilingualPair(st.id, st.en, statementLang, '');
          return (
            <div key={idx} className="flex items-start gap-3 px-4 py-3">
              <span className="mono tabular-nums mt-0.5 shrink-0 text-xs font-semibold text-gold">
                ({idx + 1})
              </span>
              <div className="min-w-0 flex-1">
                {text.trim() ? (
                  <MarkdownMath
                    content={text}
                    className={`${proseScaleClass} text-sm [&>p:last-child]:mb-0`}
                  />
                ) : (
                  <span className="text-xs italic text-subtle">
                    {pick(statementLang, '(Kosong)', '(Empty)')}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return null;
}
