import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AiArbiterVerdict,
  AiArbiterVerdictSchema,
  BroadEconPillar,
  GeneratedDailyPuzzle,
  PEAK_TRILLION_PILLARS,
  selectNextBroadPillar,
  validateDailyPuzzlePayload,
} from '@/lib/daily-ai-schema';
import type {
  DailyAnswerBankPrompt,
  DailyPromptPublic,
  DailyPuzzlePublic,
} from '@/lib/types';

export const DEFAULT_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-2.5-flash',
] as const;

const DEPRECATED_GEMINI_SLUG_RE =
  /^(?:gemini-1\.0|gemini-1\.5|gemini-2\.5-flash-lite$|gemini-pro(?:-vision)?$)/i;

/**
 * Strips whitespace and any accidental `models/` or `/v1beta/models/` prefixes from a model slug.
 * Rejects deprecated v1beta slugs (`gemini-1.5-*`, `gemini-2.5-flash-lite`, `gemini-pro`, etc.)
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
 * `['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash']`.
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
  disableThinking?: boolean;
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

    const buildBody = (withThinkingBudgetZero: boolean) => {
      const generationConfig: Record<string, unknown> = {
        responseMimeType: 'application/json',
        temperature: options.temperature ?? 0.75,
      };
      if (options.maxOutputTokens) {
        generationConfig.maxOutputTokens = options.maxOutputTokens;
      }
      if (withThinkingBudgetZero && /^gemini-2\.5-flash/i.test(cleanModel)) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      }
      return JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        generationConfig,
      });
    };

    const attemptRequest = async (withThinkingBudgetZero: boolean) =>
      fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        signal: AbortSignal.timeout(options.timeoutMs),
        body: buildBody(withThinkingBudgetZero),
      });

    try {
      const sentThinkingConfig =
        Boolean(options.disableThinking) && /^gemini-2\.5-flash/i.test(cleanModel);
      let res = await attemptRequest(sentThinkingConfig);

      // If a model rejects thinkingConfig with 400, immediately retry cleanly without it
      if (res.status === 400 && sentThinkingConfig) {
        const errText = await res.text().catch(() => '');
        if (/thinkingConfig|thinkingBudget/i.test(errText)) {
          res = await attemptRequest(false);
        } else {
          lastError = `Gemini ${cleanModel} HTTP 400: ${errText.slice(0, 300)}`;
          console.error('[PeakTrillion][Gemini] Request rejected (400)', {
            model: cleanModel,
            url,
            body: errText.slice(0, 500),
          });
          if (MODEL_UNAVAILABLE_BODY_RE.test(errText)) {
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
      }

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

function buildDailyPuzzlePrompt(params: {
  pillar: BroadEconPillar;
  recentThemes: string[];
  recentPrompts: string[];
  validationFeedback?: string;
}): string {
  const { pillar, recentThemes, recentPrompts, validationFeedback } = params;

  const avoidThemes =
    recentThemes.length > 0
      ? recentThemes.map((t) => `- ${t}`).join('\n')
      : '- (none yet)';

  const avoidPrompts =
    recentPrompts.length > 0
      ? recentPrompts.slice(0, 56).map((p) => `- ${p}`).join('\n')
      : '- (none yet)';

  const feedbackBlock = validationFeedback
    ? `\nPREVIOUS ATTEMPT FAILED VALIDATION — FIX THIS EXACT ISSUE:\n${validationFeedback}\n`
    : '';

  return `You are the chief puzzle editor for Peakconomics, an Indonesian OSN Economics & IEO competitive trivia platform.
Create ONE brand-new bilingual (English + Bahasa Indonesia) "Peak Trillion" daily trivia run inspired by Krillion (players hunt for RARE valid answers in broad, fun, open-ended economics categories).

TODAY'S REQUIRED BROAD PILLAR (use these EXACT theme strings):
- themeEn: "${pillar.themeEn}"
- themeId: "${pillar.themeId}"
- Pillar Scope: ${pillar.focusEn}

RECENT THEMES (for context):
${avoidThemes}

RECENT PROMPTS FROM THE LAST 14 DAYS — DO NOT REPEAT OR PARAPHRASE ANY OF THESE:
${avoidPrompts}
${feedbackBlock}
STRICT EXCLUSION — ZERO ACCOUNTING:
- NEVER create Accounting themes, Accounting prompts, or bookkeeping questions.
- FORBIDDEN topics: journal entries, general ledgers, trial balances, balance sheet/income statement accounts, depreciation methods, FIFO/LIFO, PSAK/IFRS/GAAP, accrual vs. cash basis, bank reconciliation, petty cash, or debit/credit mechanics.
- Allowed prompt "domain" values ONLY: "microeconomics", "macroeconomics", "international", "financial_literacy", "mathematical_economics". NEVER output "accounting".

STRICT JSON OUTPUT CONTRACT:
{
  "themeEn": "${pillar.themeEn}",
  "themeId": "${pillar.themeId}",
  "subtitleEn": "Crisp 1-sentence subtitle describing today's angle on ${pillar.themeEn} (10-140 chars)",
  "subtitleId": "Subjudul 1 kalimat dalam Bahasa Indonesia (10-140 karakter)",
  "prompts": [
    {
      "index": 0,
      "promptEn": "Name a ... (fun, crisp, open-ended category inside ${pillar.themeEn})",
      "promptId": "Sebutkan ... (padanan alami Bahasa Indonesia)",
      "domain": "microeconomics | macroeconomics | international | financial_literacy | mathematical_economics",
      "hintEn": "Short clear scope hint (e.g., Global or ASEAN/Indonesia accepted)",
      "hintId": "Petunjuk ruang lingkup singkat"
    }
    // EXACTLY 7 distinct prompts with index 0..6 exploring 7 diverse angles within ${pillar.themeEn}
  ],
  "answerBank": [
    {
      "index": 0,
      "sampleTopAnswers": ["Ultra-rare 100-pt pick 1", "Ultra-rare 100-pt pick 2", "Ultra-rare 100-pt pick 3"],
      "answers": [
        {
          "canonical": "Standard concise display name",
          "aliases": ["Indonesian name", "Common acronym/ticker", "Alternate spelling"],
          "tier": 10 | 15 | 30 | 60 | 85 | 100,
          "noteEn": "Concise 1-sentence factual note",
          "noteId": "Catatan fakta 1 kalimat Bahasa Indonesia"
        }
      ]
    }
    // EXACTLY 7 answerBank entries matching index 0..6
  ]
}

MANDATORY QUALITY & DEPTH RULES:
1. Each of the 7 prompts MUST contain a DEEP, COMPREHENSIVE bank of **45 to 65 valid real-world answers** (minimum 35 per prompt) spanning ALL 6 positive rarity tiers:
   - 10 (Pocket Change): 6–8 obvious top-of-mind picks everyone types immediately.
   - 15 (Too Clever): 4–6 classic "try-hard obscure" trap picks that smart students immediately reach for (e.g., Keynes, Stagflation, Giffen Good, Bitcoin, Gini Coefficient, Laffer Curve, Bank of Japan, Nash Equilibrium).
   - 30 (Textbook): 8–12 solid OSN-K / OSN-P syllabus concepts or well-known examples.
   - 60 (Blue Chip): 9–14 uncommon, strong OSN-P / OSN-N answers.
   - 85 (Deep Cut): 9–14 genuinely niche OSN-N / IEO specialist picks.
   - 100 (One in a Trillion): 8–12 ultra-rare, 100% factually valid specialist gems.
2. Include bilingual English + Bahasa Indonesia aliases and common acronyms on entries so players typing in either ID or EN match reliably.
3. Keep notes crisp (under 110 characters each) so all 7 prompts and 45–65 answers fit cleanly in valid JSON without truncation.
4. Every single entry must be factually accurate and unmistakably valid for its prompt. Never invent fake entities.
5. Return ONLY valid JSON (no markdown fences or commentary).`;
}

/**
 * Generates a fresh broad-pillar bilingual (EN + ID) 7-prompt Peak Trillion puzzle via Gemini.
 * Retries automatically across the Gemini model chain on 404/503 and retries once with
 * validation feedback if schema validation rejects the first payload.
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
  let lastValidationError: string | undefined;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const promptText = buildDailyPuzzlePrompt({
      pillar,
      recentThemes: params.recentThemes,
      recentPrompts: params.recentPrompts ?? [],
      validationFeedback: lastValidationError,
    });

    const callRes = await callGeminiJson(promptText, {
      timeoutMs: 45_000,
      temperature: attempt === 1 ? 0.8 : 0.6,
      maxOutputTokens: 32_768,
      disableThinking: true,
      fetchFn: params.fetchFn,
    });

    if (!callRes.ok || !callRes.data || !callRes.modelUsed) {
      return {
        ok: false,
        code: 'AI_GENERATION_FAILED',
        error: callRes.error || 'Gemini generation failed across all configured models.',
      };
    }

    const validated = validateDailyPuzzlePayload(callRes.data);
    if (validated.ok) {
      return {
        ok: true,
        data: validated.data,
        modelUsed: callRes.modelUsed,
      };
    }

    lastValidationError = validated.error;
    console.warn(`[PeakTrillion][Gemini] Validation failed on attempt ${attempt}:`, validated.error);
  }

  return {
    ok: false,
    code: 'AI_GENERATION_FAILED',
    error: `AI response failed schema validation: ${lastValidationError ?? 'unknown error'}`,
  };
}

export const generateDailyPuzzle = generateAiDailyPuzzle;

/**
 * Fast server-side AI Arbiter fallback when a player's answer isn't in the pre-generated bank.
 * Uses the same clean v1beta endpoint & fallback model chain with a tight timeout so gameplay stays snappy.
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
3. Provide the clean canonical name and a concise 1-sentence note in both EN and ID.

Return strict JSON:
{"valid": boolean, "canonical": string, "tier": 10|15|30|60|85|100, "noteEn": string, "noteId": string}`;

  const callRes = await callGeminiJson(instruction, {
    timeoutMs: 3_500,
    temperature: 0.2,
    maxOutputTokens: 512,
    disableThinking: true,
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

  // Roll back same-day streak stamps so players can cleanly play & record today's fresh run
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
 * When `forceRegenerate` and `clearRuns` are set, generates the fresh AI puzzle FIRST and then
 * cleanly removes the stale puzzle, secrets, runs, and same-day streak stamps before inserting.
 * Throws `DailyAiGenerationError` if Gemini is unconfigured or fails after retries.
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

  // Gather last 14 days' themes AND prompts so broad pillars rotate cleanly without repeating prompts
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

  // When regenerating today's puzzle, rotate to a DIFFERENT pillar than today's current theme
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
      // Wipe stale puzzle, secrets, player runs & same-day streak stamps only AFTER Gemini succeeds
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

  // Concurrent-safe insert: ignore conflict if another visitor won the race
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

  // Another concurrent request created it first — load canonical winner row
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
