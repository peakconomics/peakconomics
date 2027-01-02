'use client';

import React from 'react';
import { pick } from '@/lib/i18n/dictionary';
import { resolveLocalizedField } from '@/lib/localize';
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
  /** Optional legacy fallback when a `sebab_akibat` row stored `PERNYATAAN` inside `statements.body`. */
  fallbackStatement?: string;
}

function resolvePair(
  pair: { id: string; en: string },
  lang: UiLanguage
): string {
  const primary = lang === 'id' ? pair.id : pair.en;
  const fallback = lang === 'id' ? pair.en : pair.id;
  return resolveLocalizedField(primary, fallback, '', { primaryLang: lang }).text;
}

function hasBlockMathOrTable(text: string): boolean {
  return (
    text.includes('$$') ||
    text.includes('\\[') ||
    /\\begin\{(table|tabular|align|aligned|cases|matrix|pmatrix|bmatrix)/i.test(text) ||
    /^\s*\|.+\|\s*$/m.test(text)
  );
}

/**
 * Renders structured OSN statement layouts (`Sebab-Akibat` and `Kompleks 1-2-3-4`)
 * identically across `/problems/[code]`, Full-Screen Focus Mode, Active Contests, and Setter Preview.
 * Uses compact mobile gutters (`px-3.5 py-3.5`) and switches items containing display math or
 * tables to block-heading labels so wide equations use 100% of the mobile card width.
 */
export function OsnStatementBlock({
  problemFormat,
  questionFormat,
  formatPayload,
  statementLang,
  proseScaleClass = '',
  fallbackStatement = '',
}: OsnStatementBlockProps) {
  const qf = normalizeQuestionFormat(questionFormat, problemFormat);

  if (qf === 'sebab_akibat') {
    const parsed = parseSebabAkibatPayload(formatPayload);
    const stmtText = resolvePair(parsed.statement, statementLang) || fallbackStatement.trim();
    const reasonText = resolvePair(parsed.reason, statementLang);
    if (!stmtText.trim() && !reasonText.trim()) return null;

    return (
      <div className="space-y-4 rounded-[2px] border border-line bg-panel/40 px-3.5 py-3.5 sm:px-6 sm:py-5">
        <div>
          <div className="eyebrow mb-1.5 text-subtle">
            {pick(statementLang, 'Pernyataan', 'Statement')}
          </div>
          {stmtText.trim() ? (
            <MarkdownMath
              content={stmtText}
              className={`problem-prose ${proseScaleClass} [&>p:last-child]:mb-0`}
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
              className={`problem-prose ${proseScaleClass} [&>p:last-child]:mb-0`}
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
          const text = resolvePair(st, statementLang);
          const useBlockHeading = hasBlockMathOrTable(text);

          if (useBlockHeading) {
            return (
              <div key={idx} className="space-y-1.5 px-3.5 py-3 sm:px-5 sm:py-3.5">
                <div className="mono tabular-nums text-xs font-semibold text-gold">
                  ({idx + 1})
                </div>
                <div className="min-w-0">
                  <MarkdownMath
                    content={text}
                    className={`problem-prose ${proseScaleClass} [&>p:last-child]:mb-0`}
                  />
                </div>
              </div>
            );
          }

          return (
            <div key={idx} className="flex items-start gap-1.5 px-3.5 py-3 sm:gap-2.5 sm:px-5 sm:py-3.5">
              <span className="mono tabular-nums mt-0.5 w-7 shrink-0 text-xs font-semibold text-gold">
                ({idx + 1})
              </span>
              <div className="min-w-0 flex-1">
                {text.trim() ? (
                  <MarkdownMath
                    content={text}
                    className={`problem-prose ${proseScaleClass} [&>p:last-child]:mb-0`}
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
