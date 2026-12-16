import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AiArbiterVerdict,
  AiArbiterVerdictSchema,
  BroadEconPillar,
  DailyThemeAndPrompts,
  DailyThemeAndPromptsSchema,
  deduplicateAnswerEntries,
  GeneratedDailyPuzzle,
  OPEN_PROMPT_MIN_ANSWERS,
  PEAK_TRILLION_PILLARS,
  selectNextBroadPillar,
  SinglePromptAnswersResponseSchema,
  validateDailyPuzzlePayload,
  validatePromptAnswerBank,
} from '@/lib/daily-ai-schema';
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

  const models = options.models && options.models.length > 0 ? options.models : getGeminiModelChain();
  const fetchFn = options.fetchFn ?? fetch;
  const attemptedModels: string[] = [];
  let lastError = 'Gemini request failed.';

  for (const model of models) {
    const cleanModel = normalizeGeminiModelSlug(model);
    if (!cleanModel) continue;

    attemptedModels.push(cleanModel);
    const url = buildGeminiGenerateContentUrl(cleanModel);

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
      ? recentPrompts.slice(0, 56).map((p) => `- ${p}`).join('\n')
      : '- (none yet)';
  const feedbackBlock = validationFeedback
    ? `\nPREVIOUS ATTEMPT FAILED VALIDATION — FIX THIS EXACT ISSUE:\n${validationFeedback}\n`
    : '';

  return `You are the chief puzzle editor for Peakconomics, an Indonesian OSN Economics & IEO trivia platform.
Design STEP 1 of today's bilingual (English + Bahasa Indonesia) "Peak Trillion" daily trivia run inspired by Krillion.

REQUIRED BROAD PILLAR (use these EXACT theme strings):
- themeEn: "${pillar.themeEn}"
- themeId: "${pillar.themeId}"
- Pillar Scope: ${pillar.focusEn}

RECENT THEMES:
${avoidThemes}

RECENT PROMPTS FROM THE LAST 14 DAYS — DO NOT REPEAT OR PARAPHRASE ANY OF THESE:
${avoidPrompts}
${feedbackBlock}
STRICT EXCLUSION — ZERO ACCOUNTING:
- NEVER create Accounting themes, Accounting prompts, or bookkeeping questions (no journal entries, ledgers, trial balances, balance sheet/income statement accounts, depreciation, FIFO/LIFO, PSAK/IFRS/GAAP, or petty cash).
- Allowed "domain" values ONLY: "microeconomics", "macroeconomics", "international", "financial_literacy", "mathematical_economics". NEVER output "accounting".

FINITE-SET CLASSIFICATION RULE:
- Set "isFiniteSet": true ONLY when the real-world set of valid answers has fewer than 40–50 items (e.g., "Name an OPEC member country", "Name a G7 economy", "Name an ASEAN member state", "Name one of the major market structures").
- Set "isFiniteSet": false for broad/open categories with 45+ valid answers (e.g., "Name a macroeconomic indicator", "Name a famous economist", "Name a sovereign currency", "Name a financial market instrument").
- Prefer at least 5 open sets (isFiniteSet: false) and at most 2 finite sets (isFiniteSet: true) for rich Krillion gameplay.

STRICT JSON OUTPUT CONTRACT:
{
  "themeEn": "${pillar.themeEn}",
  "themeId": "${pillar.themeId}",
  "subtitleEn": "Crisp 1-sentence subtitle describing today's angle on ${pillar.themeEn} (10-140 chars)",
  "subtitleId": "Subjudul 1 kalimat Bahasa Indonesia (10-140 karakter)",
  "prompts": [
    {
      "index": 0,
      "promptEn": "Name a ... (fun, crisp, open-ended category inside ${pillar.themeEn})",
      "promptId": "Sebutkan ... (padanan alami Bahasa Indonesia)",
      "domain": "microeconomics | macroeconomics | international | financial_literacy | mathematical_economics",
      "hintEn": "Short clear scope hint",
      "hintId": "Petunjuk ruang lingkup singkat",
      "isFiniteSet": false,
      "estimatedTotalAnswers": 80
    }
    // EXACTLY 7 distinct prompts with index 0..6 exploring 7 diverse angles within ${pillar.themeEn}
  ]
}

Return pure JSON only.`;
}

// ---------------------------------------------------------------------------
// STEP B: Generate 45–55+ Valid Answers for ONE Prompt (or Full Finite Set)
// ---------------------------------------------------------------------------
function buildStepBPrompt(params: {
  themeEn: string;
  prompt: DailyPromptPublic;
  existingCanonicals?: string[];
  neededCount?: number;
}): string {
  const { themeEn, prompt, existingCanonicals, neededCount } = params;
  const isFinite = Boolean(prompt.isFiniteSet);

  if (existingCanonicals && existingCanonicals.length > 0 && neededCount && neededCount > 0) {
    return `You are expanding the valid answer bank for ONE Peak Trillion economics trivia prompt.
Theme: ${themeEn}
Prompt (EN): "${prompt.promptEn}"
Prompt (ID): "${prompt.promptId}"
Hint: "${prompt.hintEn}"

ALREADY COLLECTED (${existingCanonicals.length} answers — DO NOT REPEAT ANY OF THESE):
${existingCanonicals.join(', ')}

TASK:
Return ${neededCount + 6} MORE distinct, 100% factually valid real-world answers to this prompt that are NOT in the list above, focusing especially on uncommon (60 Blue Chip), niche (85 Deep Cut), and ultra-rare (100 One in a Trillion) gems plus any missing obvious (10/15/30) entries.
- Include bilingual EN + ID aliases and standard acronyms on each entry.
- Keep noteEn and noteId VERY concise (max 10-12 words each).
- Never invent fake items and never include accounting bookkeeping terms.

Return strict JSON:
{
  "answers": [
    {
      "canonical": "Standard Name",
      "aliases": ["Indonesian name", "Acronym"],
      "tier": 10 | 15 | 30 | 60 | 85 | 100,
      "noteEn": "Short factual note (<= 12 words)",
      "noteId": "Catatan fakta singkat (<= 12 kata)"
    }
  ]
}`;
  }

  const countRules = isFinite
    ? `FINITE-SET MODE (isFiniteSet = true, est. ~${prompt.estimatedTotalAnswers ?? 12} real members):
- List EVERY real, factually valid member of this finite set (minimum 5, typically all 7–30 members).
- Distribute them thoughtfully across rarity tiers:
  - 10 (Pocket Change): the 2–4 most obvious members everyone names immediately.
  - 15 (Too Clever): 1–3 classic "try-hard" picks.
  - 30 / 60: moderately known members.
  - 85 / 100: the rarest, least top-of-mind valid members of the set.`
    : `OPEN-SET MODE (isFiniteSet = false):
- Generate **45 to 55 distinct, factually valid real-world answers** (STRICT MINIMUM: 42 unique entries!) spanning ALL 6 positive rarity tiers:
  - 10 (Pocket Change): 6–8 most obvious top-of-mind picks everyone types first.
  - 15 (Too Clever): 5–7 classic "try-hard obscure" trap picks smart students reach for first.
  - 30 (Textbook): 8–10 solid OSN-K / OSN-P textbook answers.
  - 60 (Blue Chip): 9–11 uncommon, strong OSN-P / OSN-N answers.
  - 85 (Deep Cut): 9–11 genuinely niche OSN-N / IEO answers.
  - 100 (One in a Trillion): 8–10 ultra-rare, 100% valid specialist gems.`;

  return `You are the chief trivia editor for Peakconomics (OSN Economics & IEO).
Generate the COMPLETE tiered valid answer bank for ONE Peak Trillion prompt.

Theme: ${themeEn}
Prompt (EN): "${prompt.promptEn}"
Prompt (ID): "${prompt.promptId}"
Hint (EN): "${prompt.hintEn}"
Hint (ID): "${prompt.hintId}"

${countRules}

MANDATORY RULES:
1. Include bilingual English + Bahasa Indonesia aliases and common acronyms/tickers in "aliases" so players typing in either ID or EN match cleanly.
2. Keep "noteEn" and "noteId" crisp and concise (max 10–12 words each) so the JSON stays fast and never truncates.
3. Every single answer must be 100% factually indisputable and unmistakably valid for the prompt. Zero fake items, zero accounting bookkeeping items.
4. Provide 2–4 standout 100-pt picks in "sampleTopAnswers".

Return strict JSON ONLY:
{
  "sampleTopAnswers": ["Best rare pick 1", "Best rare pick 2", "Best rare pick 3"],
  "answers": [
    {
      "canonical": "Standard display name",
      "aliases": ["Indonesian translation", "Abbreviation", "Alternate spelling"],
      "tier": 10 | 15 | 30 | 60 | 85 | 100,
      "noteEn": "Short 1-line factual note (<= 12 words)",
      "noteId": "Catatan fakta singkat 1 baris (<= 12 kata)"
    }
  ]
}`;
}

function deriveSampleTopAnswers(entries: DailyAnswerEntry[], provided?: string[]): string[] {
  if (provided && provided.length >= 2) return provided.slice(0, 4);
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

  // Primary call (plus 1 full retry if JSON/parse failed or < 20 entries on open set)
  for (let attempt = 1; attempt <= 2; attempt++) {
    const callRes = await callGeminiJson(buildStepBPrompt({ themeEn, prompt }), {
      timeoutMs: 28_000,
      temperature: attempt === 1 ? 0.75 : 0.6,
      maxOutputTokens: 8192,
      fetchFn,
    });

    if (!callRes.ok || !callRes.data || !callRes.modelUsed) {
      lastError = callRes.error || lastError;
      continue;
    }

    lastModel = callRes.modelUsed;
    const parsed = SinglePromptAnswersResponseSchema.safeParse(callRes.data);
    if (!parsed.success) {
      lastError = `Prompt ${prompt.index} schema error: ${parsed.error.issues[0]?.message ?? 'invalid JSON'}`;
      continue;
    }

    collected = deduplicateAnswerEntries(parsed.data.answers);
    sampleTop = parsed.data.sampleTopAnswers;

    const candidateBank: DailyAnswerBankPrompt = {
      index: prompt.index,
      answers: collected,
      sampleTopAnswers: deriveSampleTopAnswers(collected, sampleTop),
    };
    const check = validatePromptAnswerBank(candidateBank, { isFiniteSet: isFinite });
    if (check.ok) {
      return { ok: true, bank: candidateBank, modelUsed: lastModel };
    }

    // Automatic top-up call if open prompt returned 20..39 valid entries
    if (!isFinite && collected.length >= 20 && collected.length < OPEN_PROMPT_MIN_ANSWERS) {
      const needed = Math.max(OPEN_PROMPT_MIN_ANSWERS - collected.length, 12);
      const topUpRes = await callGeminiJson(
        buildStepBPrompt({
          themeEn,
          prompt,
          existingCanonicals: collected.map((e) => e.canonical),
          neededCount: needed,
        }),
        {
          timeoutMs: 22_000,
          temperature: 0.8,
          maxOutputTokens: 8192,
          fetchFn,
        }
      );

      if (topUpRes.ok && topUpRes.data) {
        const parsedTopUp = SinglePromptAnswersResponseSchema.safeParse(topUpRes.data);
        if (parsedTopUp.success) {
          collected = deduplicateAnswerEntries([...collected, ...parsedTopUp.data.answers]);
          const mergedBank: DailyAnswerBankPrompt = {
            index: prompt.index,
            answers: collected,
            sampleTopAnswers: deriveSampleTopAnswers(collected, sampleTop),
          };
          const mergedCheck = validatePromptAnswerBank(mergedBank, { isFiniteSet: false });
          if (mergedCheck.ok) {
            return { ok: true, bank: mergedBank, modelUsed: topUpRes.modelUsed || lastModel };
          }
          lastError = mergedCheck.error;
          continue;
        }
      }
    }

    lastError = check.error;
  }

  return { ok: false, error: lastError };
}

/**
 * Generates a fresh broad-pillar bilingual (EN + ID) 7-prompt Peak Trillion puzzle via a
 * fast 2-step parallel Gemini pipeline:
 * - Step A: 1 call to generate broad pillar theme + 7 non-accounting prompts (`isFiniteSet` classified).
 * - Step B: Parallel per-prompt calls (4 + 3 batches, `maxOutputTokens: 8192` each) generating
 *   45–55+ valid answers per open prompt (with automatic top-up if 20–39) or complete finite sets.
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

  // ── STEP A: Theme + 7 Prompts ──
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
      maxOutputTokens: 2048,
      fetchFn: params.fetchFn,
    });

    if (!callRes.ok || !callRes.data || !callRes.modelUsed) {
      return {
        ok: false,
        code: 'AI_GENERATION_FAILED',
        error: callRes.error || 'Gemini Step A failed across all configured models.',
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
      : 'Step A prompt schema failed.';
    console.warn(`[PeakTrillion][Gemini] Step A validation failed on attempt ${attempt}:`, stepAError);
  }

  if (!stepAData) {
    return {
      ok: false,
      code: 'AI_GENERATION_FAILED',
      error: `Step A schema validation failed: ${stepAError ?? 'unknown error'}`,
    };
  }

  // ── STEP B: Generate 7 Answer Banks in 2 gentle parallel waves (4 + 3) ──
  const wave1 = stepAData.prompts.slice(0, 4);
  const wave2 = stepAData.prompts.slice(4, 7);

  const wave1Results = await Promise.all(
    wave1.map((prompt) =>
      generateSinglePromptBank({
        themeEn: stepAData!.themeEn,
        prompt,
        fetchFn: params.fetchFn,
      })
    )
  );

  const failedWave1 = wave1Results.find((r) => !r.ok);
  if (failedWave1 && !failedWave1.ok) {
    return {
      ok: false,
      code: 'AI_GENERATION_FAILED',
      error: failedWave1.error,
    };
  }

  const wave2Results = await Promise.all(
    wave2.map((prompt) =>
      generateSinglePromptBank({
        themeEn: stepAData!.themeEn,
        prompt,
        fetchFn: params.fetchFn,
      })
    )
  );

  const allBankResults = [...wave1Results, ...wave2Results];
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

/**
 * Fast server-side AI Arbiter fallback when a player's answer isn't in the 40–50+ bank.
 * Enforces a tight 2,000ms AbortController timeout so the player's 25-second clock never stalls.
 */
export async function verifyAnswerWithAiArbiter(params: {
  prompt: DailyPromptPublic;
  answerText: string;
  fetchFn?: typeof fetch;
}): Promise<AiArbiterVerdict | null> {
  if (!getGeminiApiKey()) return null;

  const instruction = `You are a strict OSN Economics & IEO trivia arbiter for Peak Trillion.
Category (EN): "${params.prompt.promptEn}"
Category (ID): "${params.prompt.promptId}"
Hint: "${params.prompt.hintEn}"
Player submitted: "${params.answerText}"

Task:
1. Decide if the player's submission is a genuinely VALID, factually accurate, specific answer to the category (in English or Bahasa Indonesia). Reject vague words, jokes, gibberish, accounting bookkeeping entries, or unrelated concepts.
2. If valid, assign its Krillion rarity tier:
   - 10 = obvious/common
   - 15 = "Too Clever" try-hard trap
   - 30 = standard textbook
   - 60 = uncommon blue-chip
   - 85 = niche deep-cut
   - 100 = ultra-rare brilliant valid answer
3. Provide the clean canonical name and a concise 1-sentence note (<= 12 words) in both EN and ID.

Return strict JSON:
{"valid": boolean, "canonical": string, "tier": 10|15|30|60|85|100, "noteEn": string, "noteId": string}`;

  const callRes = await callGeminiJson(instruction, {
    timeoutMs: 2_000,
    temperature: 0.2,
    maxOutputTokens: 384,
    fetchFn: params.fetchFn,
  });

  if (!callRes.ok || !callRes.data) return null;

  const parsed = AiArbiterVerdictSchema.safeParse(callRes.data);
  if (!parsed.success) return null;
  if (!parsed.data.valid || !parsed.data.tier) {
    return { valid: false, canonical: '', noteEn: '', noteId: '' };
  }
  return {
    valid: true,
    canonical: parsed.data.canonical || params.answerText.trim(),
    tier: parsed.data.tier,
    noteEn: parsed.data.noteEn || 'Verified valid economics answer.',
    noteId: parsed.data.noteId || 'Jawaban ekonomi valid terverifikasi.',
  };
}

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

  return {
    deletedPuzzleId: (existing?.id as string | undefined) ?? null,
    clearedRuns,
  };
}

/**
 * Ensures a real AI-generated daily puzzle exists in Supabase for `puzzleDate` (YYYY-MM-DD).
 * Uses `ON CONFLICT (puzzle_date)` semantics so concurrent first visitors never create duplicates.
 * Always saves Gemini-generated puzzles with `source = 'ai'`.
 */
export async function ensureDailyPuzzle(
  service: SupabaseClient,
  puzzleDate: string,
  options?: { forceRegenerate?: boolean; clearRuns?: boolean }
): Promise<EnsureDailyPuzzleResult> {
  const force = Boolean(options?.forceRegenerate);
  const clearRuns = Boolean(options?.clearRuns);

  if (!force) {
    const { data: existing } = await service
      .from('daily_puzzles')
      .select('*')
      .eq('puzzle_date', puzzleDate)
      .maybeSingle();

    if (existing) {
      const { data: sec } = await service
        .from('daily_puzzle_secrets')
        .select('answer_bank')
        .eq('puzzle_id', existing.id)
        .maybeSingle();

      if (sec?.answer_bank) {
        return {
          puzzle: existing as DailyPuzzlePublic,
          answerBank: sec.answer_bank as DailyAnswerBankPrompt[],
          generatedNow: false,
        };
      }
    }
  }

  const { data: recentRows } = await service
    .from('daily_puzzles')
    .select('puzzle_date, theme_en, prompts')
    .order('puzzle_date', { ascending: false })
    .limit(14);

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
        .select('*')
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

      return {
        puzzle: freshPuzzle as DailyPuzzlePublic,
        answerBank: generated.answerBank,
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
        .select('*')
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

      return {
        puzzle: updated as DailyPuzzlePublic,
        answerBank: generated.answerBank,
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
    .select('*')
    .maybeSingle();

  const puzzleRow = inserted as DailyPuzzlePublic | null;

  if (puzzleRow) {
    await service
      .from('daily_puzzle_secrets')
      .upsert(
        { puzzle_id: puzzleRow.id, answer_bank: generated.answerBank },
        { onConflict: 'puzzle_id', ignoreDuplicates: true }
      );
    return {
      puzzle: puzzleRow,
      answerBank: generated.answerBank,
      generatedNow: true,
      modelUsed: aiResult.modelUsed,
    };
  }

  const { data: winner, error: winErr } = await service
    .from('daily_puzzles')
    .select('*')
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
    return {
      puzzle: winner as DailyPuzzlePublic,
      answerBank: generated.answerBank,
      generatedNow: false,
      modelUsed: aiResult.modelUsed,
    };
  }

  return {
    puzzle: winner as DailyPuzzlePublic,
    answerBank: winnerSec.answer_bank as DailyAnswerBankPrompt[],
    generatedNow: false,
  };
}
