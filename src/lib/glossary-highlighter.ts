import { ECON_GLOSSARY, GlossaryEntry } from '@/lib/econ-glossary';

export type GlossarySegment =
  | { type: 'text'; text: string }
  | { type: 'term'; text: string; entry: GlossaryEntry };

interface AliasRecord {
  aliasLower: string;
  entry: GlossaryEntry;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Build longest-alias-first index & compiled regex once at module load
const ALIAS_MAP = new Map<string, GlossaryEntry>();
const SORTED_ALIASES: AliasRecord[] = [];

for (const entry of ECON_GLOSSARY) {
  const candidates = [entry.termEn, entry.termId, ...entry.aliases];
  for (const raw of candidates) {
    const cleaned = raw.trim();
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (!ALIAS_MAP.has(lower)) {
      ALIAS_MAP.set(lower, entry);
      SORTED_ALIASES.push({ aliasLower: lower, entry });
    }
  }
}

// Longest aliases first so "Marginal Revenue" matches before "MR" or shorter substrings
SORTED_ALIASES.sort((a, b) => b.aliasLower.length - a.aliasLower.length);

const TERM_ALTERNATION = SORTED_ALIASES.map((r) => escapeRegex(r.aliasLower)).join('|');
// Word boundary check using ASCII/Unicode-safe lookarounds (avoids matching inside words like "MRTS" or "firm")
const TERM_REGEX = new RegExp(
  `(?<![A-Za-z0-9_])(${TERM_ALTERNATION})(?![A-Za-z0-9_])`,
  'gi'
);

/**
 * Splits a raw string into protected chunks (math `$$...$$`, `$...$`, fenced/inline code,
 * Markdown links `[label](url)`, raw URLs, HTML tags) vs. plain prose chunks.
 * Only plain prose chunks are eligible for glossary matching.
 */
const PROTECTED_REGEX =
  /(\$\$[\s\S]*?\$\$|\$(?!\s)(?:\\\$|[^$\n])+?(?<!\s)\$|```[\s\S]*?```|`[^`\n]+`|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s)]+|<[^>]+>)/g;

/**
 * Tokenizes plain text into glossary term matches while strictly skipping
 * inline/display LaTeX math, code spans, URLs, Markdown links, and HTML tags.
 *
 * Anti-clutter: mutates `seenIds` so only the FIRST occurrence of each distinct
 * glossary concept (`entry.id`) is highlighted across an entire editorial.
 */
export function tokenizeGlossaryText(
  input: string,
  seenIds: Set<string> = new Set()
): GlossarySegment[] {
  if (!input) return [];

  const output: GlossarySegment[] = [];
  const pushText = (txt: string) => {
    if (!txt) return;
    const last = output[output.length - 1];
    if (last && last.type === 'text') {
      last.text += txt;
    } else {
      output.push({ type: 'text', text: txt });
    }
  };

  let cursor = 0;
  PROTECTED_REGEX.lastIndex = 0;
  let protMatch: RegExpExecArray | null;

  const processPlainChunk = (chunk: string) => {
    if (!chunk) return;
    let plainCursor = 0;
    TERM_REGEX.lastIndex = 0;
    let m: RegExpExecArray | null;

    while ((m = TERM_REGEX.exec(chunk)) !== null) {
      const matchedText = m[1];
      const matchStart = m.index;
      const entry = ALIAS_MAP.get(matchedText.toLowerCase());
      if (!entry) continue;

      // Only highlight the first occurrence per glossary concept ID
      if (seenIds.has(entry.id)) {
        continue;
      }

      // Guard against short all-caps acronyms (2-3 chars like MR, MC, AD) matching lowercase normal words
      if (matchedText.length <= 3 && matchedText === matchedText.toLowerCase()) {
        continue;
      }

      if (matchStart > plainCursor) {
        pushText(chunk.slice(plainCursor, matchStart));
      }
      seenIds.add(entry.id);
      output.push({ type: 'term', text: matchedText, entry });
      plainCursor = matchStart + matchedText.length;
    }

    if (plainCursor < chunk.length) {
      pushText(chunk.slice(plainCursor));
    }
  };

  while ((protMatch = PROTECTED_REGEX.exec(input)) !== null) {
    if (protMatch.index > cursor) {
      processPlainChunk(input.slice(cursor, protMatch.index));
    }
    // Protected segment passes through untouched
    pushText(protMatch[0]);
    cursor = protMatch.index + protMatch[0].length;
  }

  if (cursor < input.length) {
    processPlainChunk(input.slice(cursor));
  }

  return output;
}
