import type { SupabaseClient } from '@supabase/supabase-js';
import {
  BroadEconPillar,
  DailyThemeAndPrompts,
  DailyThemeAndPromptsSchema,
  DEEP_BANK_MIN_PER_HIGH_TIER,
  DEEP_BANK_MIN_RARE_PLUS_DEEP_CUT,
  enforceSingleOneInATrillion,
  evaluateDeepBankExpansionNeed,
  GeneratedDailyPuzzle,
  OPEN_PROMPT_MIN_ANSWERS,
  parseStage2BankResponse,
  PEAK_TRILLION_PILLARS,
  selectNextBroadPillar,
  validateDailyPuzzlePayload,
  validatePromptAnswerBank,
} from '@/lib/daily-ai-schema';
import {
  DAILY_PUZZLE_COLUMNS,
  invalidateCompiledEdition,
  warmCompiledEdition,
} from '@/lib/daily-edition-cache';
import {
  buildGeminiEndpointUrl,
  GEMINI_TOKEN_BUDGETS,
  getTrillionGeminiModelChain,
  sanitizeGeminiModelSlug,
} from '@/lib/gemini';
import type {
  DailyAnswerBankPrompt,
  DailyAnswerEntry,
  DailyPromptPublic,
  DailyPuzzlePublic,
} from '@/lib/types';

export const DEFAULT_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
] as const;

const DEPRECATED_GEMINI_SLUG_RE =
  /^(?:gemini-1\.0|gemini-1\.5|gemini-2\.5|gemini-3\.5-flash$|gemini-pro(?:-vision)?$)/i;

/**
 * Strips whitespace and any accidental `models/` or `/v1beta/models/` prefixes from a model slug.
 * Rejects deprecated v1beta slugs (`gemini-1.5-*`, `gemini-2.5-*`, `gemini-3.5-flash`, `gemini-pro`)
 * that return 404 or "no longer available to new users".
 */
export function normalizeGeminiModelSlug(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/[^/]+\/v1(?:beta)?\/models\//i, '')
    .replace(/^\/?v1(?:beta)?\/models\//i, '')
    .replace(/^models\//i, '')
    .replace(/:generateContent$/i, '')
    .trim();

  if (!cleaned || !/^[a-z0-9._-]+$/i.test(cleaned)) return null;
  if (DEPRECATED_GEMINI_SLUG_RE.test(cleaned)) {
    console.warn(
      `[PeakTrillion][Gemini] Ignoring deprecated model slug "${cleaned}"; falling back to ${DEFAULT_GEMINI_MODELS.join(' -> ')}.`
    );
    return null;
  }
  return cleaned;
}

/**
 * Builds the exact v1beta REST endpoint with zero duplicate `models/` segments.
 * API key is passed via the `x-goog-api-key` header (never embedded in the URL).
 */
export function buildGeminiGenerateContentUrl(modelSlug: string): string {
  const normalized = normalizeGeminiModelSlug(modelSlug) ?? DEFAULT_GEMINI_MODELS[0];
  return `https://generativelanguage.googleapis.com/v1beta/models/${normalized}:generateContent`;
}

/**
 * Returns the ordered, deduplicated Gemini model fallback chain:
 * honors `GEMINI_MODEL` (or `GEMINI_DAILY_MODEL`) first if valid, then falls back through
 * `['gemini-3.5-flash-lite', 'gemini-3.6-flash']`.
 */
export function getGeminiModelChain(envOverride?: string | null): string[] {
  const rawOverride =
    envOverride !== undefined
      ? envOverride
      : process.env.GEMINI_MODEL ?? process.env.GEMINI_DAILY_MODEL ?? null;

  const chain: string[] = [];
  const custom = normalizeGeminiModelSlug(rawOverride);
  if (custom) chain.push(custom);

  for (const fallback of DEFAULT_GEMINI_MODELS) {
    if (!chain.includes(fallback)) chain.push(fallback);
  }
  return chain;
}

export class DailyAiGenerationError extends Error {
  readonly code: 'AI_KEY_MISSING' | 'AI_GENERATION_FAILED';
  readonly diagnostic: string;

  constructor(code: 'AI_KEY_MISSING' | 'AI_GENERATION_FAILED', message: string, diagnostic?: string) {
    super(message);
    this.name = 'DailyAiGenerationError';
    this.code = code;
    this.diagnostic = diagnostic || message;
  }
}

function getGeminiApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  return key || null;
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }
  return trimmed;
}

export interface GeminiCallOptions {
  timeoutMs: number;
  temperature?: number;
  maxOutputTokens?: number;
  apiKey?: string | null;
  models?: string[];
  fetchFn?: typeof fetch;
}

export interface GeminiCallResult {
  ok: boolean;
  data: unknown | null;
  modelUsed: string | null;
  error: string | null;
  attemptedModels: string[];
}

const RETRYABLE_HTTP_STATUSES = new Set([404, 429, 500, 502, 503, 504]);
const MODEL_UNAVAILABLE_BODY_RE =
  /no longer available|not found|not supported|deprecated|invalid model|model .* not available/i;

/**
 * Executes a JSON-mode Gemini `generateContent` request with automatic fallback across
 * the configured model chain on `404` or transient `503`/`429`/`5xx` failures.
 */
export async function callGeminiJson(
  promptText: string,
  options: GeminiCallOptions
): Promise<GeminiCallResult> {
  const apiKey = options.apiKey !== undefined ? options.apiKey : getGeminiApiKey();
  if (!apiKey) {
    return {
      ok: false,
      data: null,
      modelUsed: null,
      error: 'GEMINI_API_KEY is not configured.',
      attemptedModels: [],
    };
  }

  const models =
    options.models && options.models.length > 0 ? options.models : getTrillionGeminiModelChain();
  const fetchFn = options.fetchFn ?? fetch;
  const attemptedModels: string[] = [];
  let lastError = 'Gemini request failed.';

  for (const model of models) {
    const cleanModel = sanitizeGeminiModelSlug(model);
    if (!cleanModel) continue;

    attemptedModels.push(cleanModel);
    const url = buildGeminiEndpointUrl(cleanModel);

    const generationConfig: Record<string, unknown> = {
      responseMimeType: 'application/json',
      temperature: options.temperature ?? 0.75,
    };
    if (options.maxOutputTokens) {
      generationConfig.maxOutputTokens = options.maxOutputTokens;
    }

    try {
      const res = await fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        signal: AbortSignal.timeout(options.timeoutMs),
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: promptText }] }],
          generationConfig,
        }),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastError = `Gemini ${cleanModel} HTTP ${res.status}: ${errText.slice(0, 300)}`;
        console.error('[PeakTrillion][Gemini] Endpoint error', {
          model: cleanModel,
          status: res.status,
          url,
          body: errText.slice(0, 500),
        });
        if (
          RETRYABLE_HTTP_STATUSES.has(res.status) ||
          MODEL_UNAVAILABLE_BODY_RE.test(errText)
        ) {
          continue;
        }
        return {
          ok: false,
          data: null,
          modelUsed: null,
          error: lastError,
          attemptedModels,
        };
      }

      const json = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
      };
      const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) {
        lastError = `Gemini ${cleanModel} returned empty candidate text (finishReason=${json.candidates?.[0]?.finishReason ?? 'unknown'}).`;
        console.error('[PeakTrillion][Gemini] Empty response', { model: cleanModel, url });
        continue;
      }

      const parsed = JSON.parse(stripJsonCodeFences(text));
      return {
        ok: true,
        data: parsed,
        modelUsed: cleanModel,
        error: null,
        attemptedModels,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = `Gemini ${cleanModel} exception: ${msg}`;
      console.error('[PeakTrillion][Gemini] Exception calling endpoint', {
        model: cleanModel,
        url,
        error: msg,
      });
    }
  }

  return {
    ok: false,
    data: null,
    modelUsed: null,
    error: lastError,
    attemptedModels,
  };
}

export interface GenerateAiPuzzleResult {
  ok: true;
  data: GeneratedDailyPuzzle;
  modelUsed: string;
}

export interface GenerateAiPuzzleFailure {
  ok: false;
  code: 'AI_KEY_MISSING' | 'AI_GENERATION_FAILED';
  error: string;
}

// ---------------------------------------------------------------------------
// STEP A: Generate Broad Theme + 7 Prompts (with `isFiniteSet` classification)
// ---------------------------------------------------------------------------
function buildStepAPrompt(params: {
  pillar: BroadEconPillar;
  recentThemes: string[];
  recentPrompts: string[];
  validationFeedback?: string;
}): string {
  const { pillar, recentThemes, recentPrompts, validationFeedback } = params;

  const avoidThemes =
    recentThemes.length > 0 ? recentThemes.map((t) => `- ${t}`).join('\n') : '- (none yet)';
  const avoidPrompts =
    recentPrompts.length > 0
      ? recentPrompts.slice(0, 120).map((p) => `- ${p}`).join('\n')
      : '- (none yet)';
  const feedbackBlock = validationFeedback
    ? `\nPREVIOUS ATTEMPT FAILED VALIDATION — FIX THIS EXACT ISSUE:\n${validationFeedback}\n`
    : '';

  return `You are the chief puzzle editor for Peakconomics, a bilingual competitive economics problem-solving platform.
Design STEP 1 of today's bilingual (English + Bahasa Indonesia) "Peak Trillion" daily trivia run inspired by Krillion.

REQUIRED BROAD PILLAR (use these EXACT theme strings):
- themeEn: "${pillar.themeEn}"
- themeId: "${pillar.themeId}"
- Pillar Scope: ${pillar.focusEn}

RECENT THEMES (LAST 30 DAYS — DO NOT REPEAT):
${avoidThemes}

RECENT PROMPTS FROM THE LAST 30 DAYS — DO NOT REPEAT OR PARAPHRASE ANY OF THESE:
${avoidPrompts}
${feedbackBlock}
STRICT EXCLUSION — ZERO ACCOUNTING:
- NEVER create Accounting themes, Accounting prompts, or bookkeeping/audit/tax-form questions (no journal entries, ledgers, trial balances, balance sheet/income statement accounts, depreciation, FIFO/LIFO, PSAK/IFRS/GAAP, or petty cash).
- Allowed "domain" values ONLY: "microeconomics", "macroeconomics", "international", "financial_literacy", "mathematical_economics". NEVER output "accounting".

KRILLION-SCALE PROMPT DESIGN RULE (CRITICAL):
- AT LEAST 6 OF THE 7 ROUNDS MUST be rich, broad, open-ended Krillion-style categories ("isFiniteSet": false) that genuinely have 150 to 250+ real, distinct, indisputable valid answers in the real world.
  Great open-ended examples:
  * "Name a publicly traded company in the S&P 500"
  * "Name a national currency used in the world"
  * "Name a Nobel Prize in Economics laureate"
  * "Name a central bank worldwide"
  * "Name a country with a stock exchange or sovereign wealth fund"
  * "Name an economics concept, paradox, or theorem"
  * "Name a major commodity traded on global futures markets"
  * "Name an economic indicator or financial ratio"
  * "Name a sovereign economy, trade bloc, or major port city"
- Reserve "isFiniteSet": true strictly for AT MOST 1 naturally closed-set prompt (e.g., "Name a G7 economy", "Name an ASEAN member state", "Name an OPEC member country") where padding would fabricate answers.

STRICT JSON OUTPUT CONTRACT:
{
  "themeEn": "${pillar.themeEn}",
  "themeId": "${pillar.themeId}",
  "subtitleEn": "Crisp 1-sentence subtitle describing today's angle on ${pillar.themeEn} (10-140 chars)",
  "subtitleId": "Subjudul 1 kalimat Bahasa Indonesia (10-140 karakter)",
  "prompts": [
    {
      "index": 0,
      "promptEn": "Name a ... (rich, open-ended Krillion-style category inside ${pillar.themeEn})",
      "promptId": "Sebutkan ... (padanan alami Bahasa Indonesia)",
      "domain": "microeconomics | macroeconomics | international | financial_literacy | mathematical_economics",
      "hintEn": "Short clear scope hint",
      "hintId": "Petunjuk ruang lingkup singkat",
      "isFiniteSet": false,
      "estimatedTotalAnswers": 220
    }
    // EXACTLY 7 distinct prompts with index 0..6 exploring 7 diverse angles within ${pillar.themeEn}
  ]
}

Return pure JSON only.`;
}

// ---------------------------------------------------------------------------
// STEP B: Generate Krillion-Scale Deep Answer Bank (175-250+ per open round)
//         using compact pipe-delimited arrays (`"Canonical|Alias 1|Alias 2"`)
// ---------------------------------------------------------------------------
function buildStepBPrompt(params: {
  themeEn: string;
  prompt: DailyPromptPublic;
  existingCanonicals?: string[];
  neededRare?: number;
  neededDeepCut?: number;
  neededTotal?: number;
}): string {
  const { themeEn, prompt, existingCanonicals, neededRare, neededDeepCut, neededTotal } = params;
  const isFinite = Boolean(prompt.isFiniteSet);

  if (existingCanonicals && existingCanonicals.length > 0) {
    const rareTarget = Math.max(neededRare ?? 0, 25);
    const deepCutTarget = Math.max(neededDeepCut ?? 0, 25);
    const extraTotal = Math.max(neededTotal ?? 65, rareTarget + deepCutTarget + 15);
    return `You are running a targeted EXPANSION PASS to deepen ONE Peak Trillion economics trivia answer bank.
Theme: ${themeEn}
Prompt (EN): "${prompt.promptEn}"
Prompt (ID): "${prompt.promptId}"
Hint: "${prompt.hintEn}"

ALREADY COLLECTED (${existingCanonicals.length} answers — DO NOT REPEAT ANY OF THESE):
${existingCanonicals.join(', ')}

EXPANSION TASK:
Return at least ${extraTotal} MORE distinct, 100% real, factually verifiable valid answers NOT listed above, focusing strictly on:
- "rare" (+60): ${rareTarget}+ additional genuinely less-obvious real answers
- "deep_cut" (+85): ${deepCutTarget}+ additional niche, specialist, historical, regional, or ultra-obscure real answers
- "one_in_a_trillion" (+100): MUST remain [] (this round already has its single signature +100 answer; put all ultra-obscure additions in "deep_cut").
- Include any missing "uncommon" (+30), "too_clever" (+15), or "common" (+10) entries if helpful.

COMPACT PIPE-DELIMITED FORMAT (ZERO EXPLANATIONS OR NOTES):
- Every array item MUST be ONLY "Canonical Name" or "Canonical Name|Alias 1|Alias 2" separated by "|" (include English + Bahasa Indonesia aliases & standard acronyms/tickers where applicable).
- NEVER include explanations, descriptions, facts, blurbs, or notes — 100% of output tokens go strictly to verified answer strings.
- STRICT FACTUAL GUARD: NEVER hallucinate fake countries, fake economists, fake currencies, fake companies, or fake theorems. NEVER include accounting/bookkeeping/audit/tax-form items.

Return strict JSON ONLY:
{
  "common": [],
  "too_clever": [],
  "uncommon": [],
  "rare": ["Canonical Name|Indonesian Alias|Acronym"],
  "deep_cut": ["Canonical Name|Alias"],
  "one_in_a_trillion": []
}`;
  }

  const countRules = isFinite
    ? `FINITE-SET MODE (isFiniteSet = true, est. ~${prompt.estimatedTotalAnswers ?? 12} real members):
- List EVERY real, factually valid member of this closed set (minimum 5; NEVER pad with fake entries).
- Distribute thoughtfully across the 6 tiers:
  - "common" (+10): 2-4 most immediate members everyone names first.
  - "too_clever" (+15): 1-3 classic "try-hard" picks players guess to look clever.
  - "uncommon" (+30) & "rare" (+60): moderately known valid members.
  - "deep_cut" (+85): the rarest, least top-of-mind real members.
  - "one_in_a_trillion" (+100): STRICTLY ONE (1) single rarest, most satisfying valid member (with optional pipe aliases).`
    : `KRILLION-SCALE OPEN-SET QUOTAS (isFiniteSet = false — TARGET 175 TO 250+ UNIQUE VALID ANSWERS):
- "common" (+10): 10 to 15 most immediate household or textbook answers.
- "too_clever" (+15): 10 to 15 classic "try-hard" picks players think are obscure but guess frequently.
- "uncommon" (+30): 20 to 30 solid intermediate economics answers.
- "rare" (+60): 55 to 75 genuinely less obvious, verified real answers.
- "deep_cut" (+85): 75 to 105 niche, specialist, historical, regional, and ultra-obscure real answers.
- "one_in_a_trillion" (+100): STRICTLY ONE (1) signature answer — the single rarest, most satisfying indisputable real answer for this prompt (pipe aliases for that one answer are allowed). Put all other ultra-obscure gems into "deep_cut".
TOTAL TARGET: 175 to 250+ distinct answers, with 130 to 180+ answers in "rare" + "deep_cut" alone!`;

  return `You are the chief trivia editor for Peakconomics.
Generate the COMPLETE Krillion-scale tiered answer bank for ONE Peak Trillion prompt using ultra-compact pipe-delimited arrays.

Theme: ${themeEn}
Prompt (EN): "${prompt.promptEn}"
Prompt (ID): "${prompt.promptId}"
Hint (EN): "${prompt.hintEn}"
Hint (ID): "${prompt.hintId}"

${countRules}

COMPACT PIPE-DELIMITED FORMAT (ZERO EXPLANATIONS OR NOTES):
- Every array element is a single string: "Canonical Name" or "Canonical Name|Alias 1|Alias 2" separated by "|".
- Include Bahasa Indonesia equivalents, standard acronyms, ISO codes, or tickers as pipe aliases (e.g. "US Dollar|USD|Dollar|Dolar AS").
- NEVER include per-answer explanations, notes, blurbs, facts, or descriptions — 100% of tokens go strictly to verified answer strings.
- Zero duplicates across tiers (each real-world item appears in ONE tier only).
- STRICT FACTUAL RULE: NEVER invent fake countries, fake economists, fake currencies, fake companies, or fake theorems just to hit a count. Every entry must be 100% real and verifiable.
- STRICT ZERO-ACCOUNTING RULE: NEVER include bookkeeping, journal entries, balance sheets, depreciation, FIFO/LIFO, PSAK/IFRS/GAAP, audit, or tax-form items.

Return strict JSON ONLY:
{
  "common": ["US Dollar|USD|Dollar|Dolar AS", "..."],
  "too_clever": ["Zimbabwean Dollar|ZWL|Dolar Zimbabwe", "..."],
  "uncommon": ["...", "..."],
  "rare": ["...", "..."],
  "deep_cut": ["...", "..."],
  "one_in_a_trillion": ["Single Rarest Signature Answer|Alias"]
}`;
}

function deriveSampleTopAnswers(entries: DailyAnswerEntry[], provided?: string[]): string[] {
  const soleTrillion = entries.find((e) => e.tier === 100)?.canonical;
  const deepCuts = entries.filter((e) => e.tier === 85).slice(0, 2).map((e) => e.canonical);
  if (soleTrillion) {
    return [soleTrillion, ...deepCuts].slice(0, 3);
  }
  if (provided && provided.length >= 2) return provided.slice(0, 3);
  const top = [...entries]
    .sort((a, b) => b.tier - a.tier)
    .slice(0, 3)
    .map((e) => e.canonical);
  return top.length > 0 ? top : entries.slice(0, 2).map((e) => e.canonical);
}

async function generateSinglePromptBank(params: {
  themeEn: string;
  prompt: DailyPromptPublic;
  fetchFn?: typeof fetch;
}): Promise<{ ok: true; bank: DailyAnswerBankPrompt; modelUsed: string } | { ok: false; error: string }> {
  const { themeEn, prompt, fetchFn } = params;
  const isFinite = Boolean(prompt.isFiniteSet);
  let collected: DailyAnswerEntry[] = [];
  let sampleTop: string[] | undefined;
  let lastModel = DEFAULT_GEMINI_MODELS[0] as string;
  let lastError = `Failed to generate answer bank for prompt ${prompt.index}.`;

  // Primary Stage 2 call (plus 1 retry if JSON/parse failed or bank below validity floor)
  for (let attempt = 1; attempt <= 2; attempt++) {
    const callRes = await callGeminiJson(buildStepBPrompt({ themeEn, prompt }), {
      timeoutMs: 32_000,
      temperature: attempt === 1 ? 0.7 : 0.55,
      maxOutputTokens: GEMINI_TOKEN_BUDGETS.TRILLION_ROUND_BANK,
      fetchFn,
    });

    if (!callRes.ok || !callRes.data || !callRes.modelUsed) {
      lastError = callRes.error || lastError;
      continue;
    }

    lastModel = callRes.modelUsed;
    const parsed = parseStage2BankResponse(callRes.data, { enforceSingleTrillion: true });
    if (!parsed.ok) {
      lastError = `Prompt ${prompt.index} schema error: ${parsed.error}`;
      continue;
    }

    collected = enforceSingleOneInATrillion(parsed.answers);
    sampleTop = parsed.sampleTopAnswers;

    // Automatic Expansion Pass (Safety Net for open-ended rounds):
    // Trigger if open prompt has < 100 combined Rare + Deep Cut (or < 45 in either) or < 40 total.
    const expansionCheck = evaluateDeepBankExpansionNeed(collected, { isFiniteSet: isFinite });
    if (!isFinite && collected.length >= 15 && (expansionCheck.needsExpansion || collected.length < OPEN_PROMPT_MIN_ANSWERS)) {
      const neededRare = Math.max(
        expansionCheck.missingRare,
        Math.ceil(Math.max(0, DEEP_BANK_MIN_RARE_PLUS_DEEP_CUT - expansionCheck.rarePlusDeepCut) / 2)
      );
      const neededDeepCut = Math.max(
        expansionCheck.missingDeepCut,
        Math.ceil(Math.max(0, DEEP_BANK_MIN_RARE_PLUS_DEEP_CUT - expansionCheck.rarePlusDeepCut) / 2)
      );
      const neededTotal = Math.max(
        60,
        OPEN_PROMPT_MIN_ANSWERS - collected.length + 12,
        neededRare + neededDeepCut + 15
      );

      const expansionRes = await callGeminiJson(
        buildStepBPrompt({
          themeEn,
          prompt,
          existingCanonicals: collected.map((e) => e.canonical),
          neededRare: Math.max(neededRare, DEEP_BANK_MIN_PER_HIGH_TIER - expansionCheck.rareCount, 20),
          neededDeepCut: Math.max(neededDeepCut, DEEP_BANK_MIN_PER_HIGH_TIER - expansionCheck.deepCutCount, 20),
          neededTotal,
        }),
        {
          timeoutMs: 25_000,
          temperature: 0.75,
          maxOutputTokens: GEMINI_TOKEN_BUDGETS.TRILLION_EXPANSION,
          fetchFn,
        }
      );

      if (expansionRes.ok && expansionRes.data) {
        const parsedExp = parseStage2BankResponse(expansionRes.data, {
          enforceSingleTrillion: false,
        });
        if (parsedExp.ok) {
          // Keep the primary bank's sole +100 answer and demote any extra +100s into Deep Cut (+85)
          collected = enforceSingleOneInATrillion([...collected, ...parsedExp.answers]);
          lastModel = expansionRes.modelUsed || lastModel;
        }
      }
    }

    const candidateBank: DailyAnswerBankPrompt = {
      index: prompt.index,
      answers: collected,
      sampleTopAnswers: deriveSampleTopAnswers(collected, sampleTop),
    };
    const check = validatePromptAnswerBank(candidateBank, { isFiniteSet: isFinite });
    if (check.ok) {
      return { ok: true, bank: candidateBank, modelUsed: lastModel };
    }

    lastError = check.error;
  }

  return { ok: false, error: lastError };
}

/**
 * Generates a fresh broad-pillar bilingual (EN + ID) 7-prompt Peak Trillion puzzle via a
 * fast 2-Stage Parallel Gemini pipeline:
 * - Stage 1: 1 call to generate broad pillar theme + 7 non-accounting prompts (`>= 6` open Krillion categories).
 * - Stage 2: All 7 rounds generated concurrently (`Promise.all`, `maxOutputTokens: 8192` each) using
 *   compact pipe-delimited tier arrays (`175-250+` answers/open round, `110-150+` in Rare + Deep Cut)
 *   with an automatic 1-pass expansion safety net if `Rare + Deep Cut < 100`.
 */
export async function generateAiDailyPuzzle(params: {
  recentThemes: string[];
  recentPrompts?: string[];
  targetPillar?: BroadEconPillar;
  fetchFn?: typeof fetch;
}): Promise<GenerateAiPuzzleResult | GenerateAiPuzzleFailure> {
  if (!getGeminiApiKey()) {
    return {
      ok: false,
      code: 'AI_KEY_MISSING',
      error: 'GEMINI_API_KEY is not configured on the server.',
    };
  }

  const pillar = params.targetPillar ?? selectNextBroadPillar(params.recentThemes);

  // ── STAGE 1: Edition Blueprint (Theme + 7 Prompts) ──
  let stepAData: DailyThemeAndPrompts | null = null;
  let modelUsed = DEFAULT_GEMINI_MODELS[0] as string;
  let stepAError: string | undefined;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const stepAPrompt = buildStepAPrompt({
      pillar,
      recentThemes: params.recentThemes,
      recentPrompts: params.recentPrompts ?? [],
      validationFeedback: stepAError,
    });

    const callRes = await callGeminiJson(stepAPrompt, {
      timeoutMs: 18_000,
      temperature: attempt === 1 ? 0.8 : 0.55,
      maxOutputTokens: GEMINI_TOKEN_BUDGETS.TRILLION_BLUEPRINT,
      fetchFn: params.fetchFn,
    });

    if (!callRes.ok || !callRes.data || !callRes.modelUsed) {
      return {
        ok: false,
        code: 'AI_GENERATION_FAILED',
        error: callRes.error || 'Gemini Stage 1 failed across all configured models.',
      };
    }

    modelUsed = callRes.modelUsed;
    const parsedA = DailyThemeAndPromptsSchema.safeParse(callRes.data);
    if (parsedA.success) {
      stepAData = parsedA.data;
      break;
    }

    const firstIssue = parsedA.error.issues[0];
    stepAError = firstIssue
      ? `${firstIssue.path.join('.')}: ${firstIssue.message}`
      : 'Stage 1 prompt schema failed.';
    console.warn(`[PeakTrillion][Gemini] Stage 1 validation failed on attempt ${attempt}:`, stepAError);
  }

  if (!stepAData) {
    return {
      ok: false,
      code: 'AI_GENERATION_FAILED',
      error: `Stage 1 schema validation failed: ${stepAError ?? 'unknown error'}`,
    };
  }

  // ── STAGE 2: All 7 Deep Answer Banks in Parallel (`Promise.all`) ──
  const allBankResults = await Promise.all(
    stepAData.prompts.map((prompt) =>
      generateSinglePromptBank({
        themeEn: stepAData!.themeEn,
        prompt,
        fetchFn: params.fetchFn,
      })
    )
  );
  const answerBank: DailyAnswerBankPrompt[] = [];

  for (const res of allBankResults) {
    if (!res.ok) {
      return {
        ok: false,
        code: 'AI_GENERATION_FAILED',
        error: res.error,
      };
    }
    answerBank.push(res.bank);
    modelUsed = res.modelUsed;
  }

  answerBank.sort((a, b) => a.index - b.index);

  const combinedPayload = {
    themeEn: stepAData.themeEn,
    themeId: stepAData.themeId,
    subtitleEn: stepAData.subtitleEn,
    subtitleId: stepAData.subtitleId,
    prompts: stepAData.prompts,
    answerBank,
  };

  const validated = validateDailyPuzzlePayload(combinedPayload);
  if (!validated.ok) {
    return {
      ok: false,
      code: 'AI_GENERATION_FAILED',
      error: `Final puzzle validation failed: ${validated.error}`,
    };
  }

  return {
    ok: true,
    data: validated.data,
    modelUsed,
  };
}

export const generateDailyPuzzle = generateAiDailyPuzzle;

export interface EnsureDailyPuzzleResult {
  puzzle: DailyPuzzlePublic;
  answerBank: DailyAnswerBankPrompt[];
  generatedNow: boolean;
  modelUsed?: string;
  clearedStaleRuns?: number;
}

/**
 * Cleanly clears any existing puzzle, secret answer bank, player runs, and same-day
 * streak stamps for `puzzleDate` (YYYY-MM-DD) so a fresh AI run starts completely clean.
 */
export async function clearDailyPuzzleForDate(
  service: SupabaseClient,
  puzzleDate: string
): Promise<{ deletedPuzzleId: string | null; clearedRuns: number }> {
  const { data: existing } = await service
    .from('daily_puzzles')
    .select('id')
    .eq('puzzle_date', puzzleDate)
    .maybeSingle();

  let clearedRuns = 0;

  if (existing?.id) {
    const { data: deletedRuns } = await service
      .from('daily_runs')
      .delete()
      .eq('puzzle_id', existing.id)
      .select('id');
    clearedRuns = deletedRuns?.length ?? 0;

    await service
      .from('daily_puzzle_secrets')
      .delete()
      .eq('puzzle_id', existing.id);

    const { error: delPuzzleErr } = await service
      .from('daily_puzzles')
      .delete()
      .eq('id', existing.id);
    if (delPuzzleErr) {
      throw new Error(`Failed to clear stale daily puzzle: ${delPuzzleErr.message}`);
    }
  }

  const { data: stampedProfiles } = await service
    .from('profiles')
    .select('id, daily_streak')
    .eq('last_daily_date', puzzleDate);

  for (const prof of (stampedProfiles ?? []) as { id: string; daily_streak: number | null }[]) {
    const prevStreak = typeof prof.daily_streak === 'number' ? prof.daily_streak : 0;
    await service
      .from('profiles')
      .update({
        daily_streak: Math.max(0, prevStreak - 1),
        last_daily_date: null,
      })
      .eq('id', prof.id);
  }

  invalidateCompiledEdition({
    puzzleId: (existing?.id as string | undefined) ?? null,
    puzzleDate,
  });

  return {
    deletedPuzzleId: (existing?.id as string | undefined) ?? null,
    clearedRuns,
  };
}

async function loadExistingDailyPuzzle(
  service: SupabaseClient,
  puzzleDate: string
): Promise<{ puzzle: DailyPuzzlePublic; answerBank: DailyAnswerBankPrompt[] } | null> {
  const { data: existing } = await service
    .from('daily_puzzles')
    .select(DAILY_PUZZLE_COLUMNS)
    .eq('puzzle_date', puzzleDate)
    .maybeSingle();

  if (!existing) return null;

  const { data: sec } = await service
    .from('daily_puzzle_secrets')
    .select('answer_bank')
    .eq('puzzle_id', existing.id)
    .maybeSingle();

  if (!sec?.answer_bank) return null;

  const compiled = warmCompiledEdition(
    existing as DailyPuzzlePublic,
    sec.answer_bank as DailyAnswerBankPrompt[]
  );

  return {
    puzzle: compiled.puzzle,
    answerBank: compiled.answerBank,
  };
}

/**
 * Attempts to claim an atomic 90-second generation lock in `public.daily_generation_locks`
 * via migration 013's `claim_daily_generation_lock` RPC. Gracefully returns `{ supported: false, claimed: true }`
 * if migration 013 has not yet been applied.
 */
async function tryClaimGenerationLock(
  service: SupabaseClient,
  puzzleDate: string,
  ownerId: string
): Promise<{ supported: boolean; claimed: boolean }> {
  const { data, error } = await service.rpc('claim_daily_generation_lock', {
    p_edition_date: puzzleDate,
    p_ttl_seconds: 90,
    p_owner: ownerId,
  });

  if (error) {
    if (/claim_daily_generation_lock|daily_generation_locks|does not exist|schema cache/i.test(error.message)) {
      return { supported: false, claimed: true };
    }
    console.warn('[PeakTrillion][Lock] Claim RPC warning:', error.message);
    return { supported: false, claimed: true };
  }

  return { supported: true, claimed: data === true };
}

async function releaseGenerationLockSafe(
  service: SupabaseClient,
  puzzleDate: string,
  ownerId: string
): Promise<void> {
  try {
    await service.rpc('release_daily_generation_lock', {
      p_edition_date: puzzleDate,
      p_owner: ownerId,
    });
  } catch {
    // Ignore cleanup errors (90s TTL guarantees automatic expiry)
  }
}

/**
 * Ensures a freshly generated daily puzzle exists in Supabase for `puzzleDate` (YYYY-MM-DD).
 * Uses `public.daily_generation_locks` (90s stale-lock expiry) plus `ON CONFLICT (puzzle_date)`
 * so simultaneous midnight visitors trigger only ONE Gemini generation while peer requests
 * wait/poll cleanly and receive the saved edition.
 */
export async function ensureDailyPuzzle(
  service: SupabaseClient,
  puzzleDate: string,
  options?: { forceRegenerate?: boolean; clearRuns?: boolean }
): Promise<EnsureDailyPuzzleResult> {
  const force = Boolean(options?.forceRegenerate);
  const clearRuns = Boolean(options?.clearRuns);

  if (!force) {
    const existing = await loadExistingDailyPuzzle(service, puzzleDate);
    if (existing) {
      return {
        puzzle: existing.puzzle,
        answerBank: existing.answerBank,
        generatedNow: false,
      };
    }
  }

  const ownerId = `worker-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let holdsLock = false;

  if (!force) {
    const claim = await tryClaimGenerationLock(service, puzzleDate, ownerId);
    if (claim.supported) {
      if (claim.claimed) {
        holdsLock = true;
      } else {
        // Another worker is currently generating today's edition — poll cleanly until saved
        for (let poll = 0; poll < 24; poll++) {
          await new Promise((r) => setTimeout(r, 1_500));
          const ready = await loadExistingDailyPuzzle(service, puzzleDate);
          if (ready) {
            return {
              puzzle: ready.puzzle,
              answerBank: ready.answerBank,
              generatedNow: false,
            };
          }
        }
        // Self-healing fallback if the previous worker crashed before saving
        const retryClaim = await tryClaimGenerationLock(service, puzzleDate, ownerId);
        holdsLock = retryClaim.supported && retryClaim.claimed;
      }
    }
  }

  try {
    // Double-check after acquiring lock in case a peer finished right before our claim
    if (!force) {
      const existingAfterLock = await loadExistingDailyPuzzle(service, puzzleDate);
      if (existingAfterLock) {
        return {
          puzzle: existingAfterLock.puzzle,
          answerBank: existingAfterLock.answerBank,
          generatedNow: false,
        };
      }
    }

    const { data: recentRows } = await service
      .from('daily_puzzles')
      .select('puzzle_date, theme_en, prompts')
      .order('puzzle_date', { ascending: false })
      .limit(30);

    const recentThemes: string[] = [];
    const recentPrompts: string[] = [];
    for (const row of (recentRows ?? []) as {
      puzzle_date: string;
      theme_en: string;
      prompts: DailyPromptPublic[] | null;
    }[]) {
      if (row.theme_en) recentThemes.push(row.theme_en);
      if (Array.isArray(row.prompts)) {
        for (const pr of row.prompts) {
          if (pr?.promptEn) recentPrompts.push(pr.promptEn);
        }
      }
    }

    let targetPillar: BroadEconPillar = selectNextBroadPillar(recentThemes);
    if (force && recentRows && recentRows.length > 0) {
      const todayRow = (recentRows as { puzzle_date: string; theme_en: string }[]).find(
        (r) => r.puzzle_date === puzzleDate
      );
      if (todayRow && targetPillar.themeEn.toLowerCase() === todayRow.theme_en.toLowerCase()) {
        const idx = PEAK_TRILLION_PILLARS.findIndex(
          (p) => p.themeEn.toLowerCase() === todayRow.theme_en.toLowerCase()
        );
        targetPillar = PEAK_TRILLION_PILLARS[(idx + 1) % PEAK_TRILLION_PILLARS.length];
      }
    }

    const aiResult = await generateAiDailyPuzzle({
      recentThemes,
      recentPrompts,
      targetPillar,
    });

    if (!aiResult.ok) {
      throw new DailyAiGenerationError(aiResult.code, aiResult.error, aiResult.error);
    }

    const generated = aiResult.data;
    const source: 'ai' = 'ai';

    if (force) {
      if (clearRuns) {
        const cleared = await clearDailyPuzzleForDate(service, puzzleDate);

        const { data: freshPuzzle, error: insErr } = await service
          .from('daily_puzzles')
          .insert({
            puzzle_date: puzzleDate,
            theme_en: generated.themeEn,
            theme_id: generated.themeId,
            subtitle_en: generated.subtitleEn,
            subtitle_id: generated.subtitleId,
            prompts: generated.prompts,
            source,
          })
          .select(DAILY_PUZZLE_COLUMNS)
          .single();
        if (insErr || !freshPuzzle) {
          throw new Error(insErr?.message || 'Failed to insert regenerated daily puzzle.');
        }

        const { error: secErr } = await service
          .from('daily_puzzle_secrets')
          .insert({
            puzzle_id: freshPuzzle.id,
            answer_bank: generated.answerBank,
          });
        if (secErr) throw new Error(secErr.message);

        const compiled = warmCompiledEdition(
          freshPuzzle as DailyPuzzlePublic,
          generated.answerBank
        );

        return {
          puzzle: compiled.puzzle,
          answerBank: compiled.answerBank,
          generatedNow: true,
          modelUsed: aiResult.modelUsed,
          clearedStaleRuns: cleared.clearedRuns,
        };
      }

      const { data: existing } = await service
        .from('daily_puzzles')
        .select('id')
        .eq('puzzle_date', puzzleDate)
        .maybeSingle();

      if (existing) {
        invalidateCompiledEdition({ puzzleId: existing.id as string, puzzleDate });

        const { data: updated, error: updErr } = await service
          .from('daily_puzzles')
          .update({
            theme_en: generated.themeEn,
            theme_id: generated.themeId,
            subtitle_en: generated.subtitleEn,
            subtitle_id: generated.subtitleId,
            prompts: generated.prompts,
            source,
          })
          .eq('id', existing.id)
          .select(DAILY_PUZZLE_COLUMNS)
          .single();
        if (updErr || !updated) {
          throw new Error(updErr?.message || 'Failed to update daily puzzle.');
        }

        const { error: secErr } = await service
          .from('daily_puzzle_secrets')
          .upsert(
            { puzzle_id: updated.id, answer_bank: generated.answerBank },
            { onConflict: 'puzzle_id' }
          );
        if (secErr) throw new Error(secErr.message);

        const compiled = warmCompiledEdition(
          updated as DailyPuzzlePublic,
          generated.answerBank
        );

        return {
          puzzle: compiled.puzzle,
          answerBank: compiled.answerBank,
          generatedNow: true,
          modelUsed: aiResult.modelUsed,
          clearedStaleRuns: 0,
        };
      }
    }

    const { data: inserted } = await service
      .from('daily_puzzles')
      .upsert(
        {
          puzzle_date: puzzleDate,
          theme_en: generated.themeEn,
          theme_id: generated.themeId,
          subtitle_en: generated.subtitleEn,
          subtitle_id: generated.subtitleId,
          prompts: generated.prompts,
          source,
        },
        { onConflict: 'puzzle_date', ignoreDuplicates: true }
      )
      .select(DAILY_PUZZLE_COLUMNS)
      .maybeSingle();

    const puzzleRow = inserted as DailyPuzzlePublic | null;

    if (puzzleRow) {
      await service
        .from('daily_puzzle_secrets')
        .upsert(
          { puzzle_id: puzzleRow.id, answer_bank: generated.answerBank },
          { onConflict: 'puzzle_id', ignoreDuplicates: true }
        );
      const compiled = warmCompiledEdition(puzzleRow, generated.answerBank);
      return {
        puzzle: compiled.puzzle,
        answerBank: compiled.answerBank,
        generatedNow: true,
        modelUsed: aiResult.modelUsed,
      };
    }

    const { data: winner, error: winErr } = await service
      .from('daily_puzzles')
      .select(DAILY_PUZZLE_COLUMNS)
      .eq('puzzle_date', puzzleDate)
      .single();
    if (winErr || !winner) throw new Error(winErr?.message || 'Failed to load daily puzzle.');

    const { data: winnerSec } = await service
      .from('daily_puzzle_secrets')
      .select('answer_bank')
      .eq('puzzle_id', winner.id)
      .maybeSingle();

    if (!winnerSec?.answer_bank) {
      await service
        .from('daily_puzzle_secrets')
        .upsert({ puzzle_id: winner.id, answer_bank: generated.answerBank }, { onConflict: 'puzzle_id' });
      const compiled = warmCompiledEdition(winner as DailyPuzzlePublic, generated.answerBank);
      return {
        puzzle: compiled.puzzle,
        answerBank: compiled.answerBank,
        generatedNow: false,
        modelUsed: aiResult.modelUsed,
      };
    }

    const compiledWinner = warmCompiledEdition(
      winner as DailyPuzzlePublic,
      winnerSec.answer_bank as DailyAnswerBankPrompt[]
    );

    return {
      puzzle: compiledWinner.puzzle,
      answerBank: compiledWinner.answerBank,
      generatedNow: false,
    };
  } finally {
    if (holdsLock) {
      await releaseGenerationLockSafe(service, puzzleDate, ownerId);
    }
  }
}
