import type { EconomicsDomain } from '@/lib/types';

/**
 * Active canonical economics domains matching the PostgreSQL `problems.domain` CHECK constraint.
 * Legacy `'accounting'` rows remain intact in the database and normalize to `'microeconomics'`
 * on read via `normalizePublicDomain`.
 */
export const ACTIVE_ECONOMICS_DOMAINS: readonly EconomicsDomain[] = [
  'microeconomics',
  'macroeconomics',
  'financial_literacy',
  'international',
  'mathematical_economics',
] as const;

const ACTIVE_DOMAIN_SET = new Set<string>(ACTIVE_ECONOMICS_DOMAINS);

/**
 * Deterministic legacy-safe read normalizer:
 * Maps canonical active economics domains to themselves, and safely maps legacy
 * `'accounting'` / `'akuntansi'`, `null`, `undefined`, or unknown values to `'microeconomics'`
 * so legacy database rows render cleanly with zero data loss or runtime errors.
 */
export function normalizePublicDomain(domain: string | null | undefined): EconomicsDomain {
  if (typeof domain !== 'string') return 'microeconomics';
  const cleaned = domain.trim().toLowerCase();
  if (!cleaned) return 'microeconomics';

  if (ACTIVE_DOMAIN_SET.has(cleaned)) {
    return cleaned as EconomicsDomain;
  }

  switch (cleaned) {
    case 'micro':
    case 'mikro':
    case 'mikroekonomi':
      return 'microeconomics';
    case 'macro':
    case 'makro':
    case 'makroekonomi':
      return 'macroeconomics';
    case 'monetary':
    case 'moneter':
    case 'finance':
    case 'keuangan':
    case 'monetary_finance':
    case 'monetary & finance':
    case 'moneter & keuangan':
      return 'financial_literacy';
    case 'international economics':
    case 'ekonomi internasional':
    case 'internasional':
      return 'international';
    case 'math':
    case 'mathematical economics':
    case 'ekonomi matematika':
      return 'mathematical_economics';
    case 'accounting':
    case 'akuntansi':
    default:
      return 'microeconomics';
  }
}
