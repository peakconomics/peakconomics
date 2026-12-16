import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AiArbiterVerdict,
  AiArbiterVerdictSchema,
  GeneratedDailyPuzzle,
  validateDailyPuzzlePayload,
} from '@/lib/daily-ai-schema';
import { selectCuratedFallbackPack } from '@/lib/daily-fallback-puzzles';
import type {
  DailyAnswerBankPrompt,
  DailyPromptPublic,
  DailyPuzzlePublic,
} from '@/lib/types';

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

function getGeminiConfig(): { apiKey: string; model: string } | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  return { apiKey, model };
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }
  return trimmed;
}

async function callGeminiJson(promptText: string, timeoutMs: number): Promise<unknown | null> {
  const cfg = getGeminiConfig();
  if (!cfg) return null;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.85,
      },
    }),
  });

  if (!res.ok) return null;
  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) return null;
  return JSON.parse(stripJsonCodeFences(text));
}

/**
 * Generates a fresh bilingual (EN + ID) 7-prompt Peak Trillion daily economics puzzle
 * via Google Gemini, avoiding the last 14 days' themes. Returns `null` if unavailable
 * or invalid so callers can smoothly fall back to the curated bank.
 */
export async function generateAiDailyPuzzle(
  recentThemes: string[]
): Promise<GeneratedDailyPuzzle | null> {
  const avoidList =
    recentThemes.length > 0
      ? recentThemes.map((t) => `- ${t}`).join('\n')
      : '- (none yet)';

  const instruction = `You are the chief puzzle editor for Peakconomics, a competitive Indonesian OSN Economics & IEO trivia platform.
Create ONE brand-new bilingual (English + Bahasa Indonesia) "Peak Trillion" daily trivia puzzle inspired by Krillion (players hunt for RARE valid answers in open-ended economics categories).

AVOID repeating these recent themes:
${avoidList}

STRICT JSON OUTPUT CONTRACT:
{
  "themeEn": "Short memorable theme title (4-60 chars)",
  "themeId": "Padanan tema dalam Bahasa Indonesia",
  "subtitleEn": "Crisp 1-sentence theme description in English",
  "subtitleId": "Deskripsi tema 1 kalimat dalam Bahasa Indonesia",
  "prompts": [
    {
      "index": 0,
      "promptEn": "Name a ... (clear open-ended economics category)",
      "promptId": "Sebutkan ... (padanan Bahasa Indonesia)",
      "domain": "microeconomics | macroeconomics | accounting | international | financial_literacy | mathematical_economics",
      "hintEn": "Short scope hint (e.g., Global or Indonesian context)",
      "hintId": "Petunjuk ruang lingkup singkat"
    }
    // EXACTLY 7 prompts with index 0..6
  ],
  "answerBank": [
    {
      "index": 0,
      "sampleTopAnswers": ["Best rare 100-pt answer 1", "Best rare 100-pt answer 2"],
      "answers": [
        {
          "canonical": "Standard display name",
          "aliases": ["Indonesian translation", "Abbreviation", "Alternative spelling"],
          "tier": 10 | 15 | 30 | 60 | 85 | 100,
          "noteEn": "Concise 1-line economic fact",
          "noteId": "Fakta ekonomi 1 kalimat dalam Bahasa Indonesia"
        }
      ]
    }
    // EXACTLY 7 entries matching index 0..6
  ]
}

QUALITY RULES (MANDATORY):
1. Every prompt MUST have 22–38 valid real-world economics/accounting answers spanning ALL 6 positive tiers:
   - 10 (Pocket Change): 4–5 most obvious top-of-mind answers everyone types first.
   - 15 (Too Clever): 3–4 classic "try-hard obscure" trap picks people think are clever (e.g., Keynes, Stagflation, Bitcoin, Gini Ratio, Laffer Curve).
   - 30 (Textbook): 4–6 standard OSN-K/OSN-P textbook terms.
   - 60 (Blue Chip): 4–6 uncommon, strong OSN-P/OSN-N answers.
   - 85 (Deep Cut): 4–5 genuinely niche OSN-N/IEO answers.
   - 100 (One in a Trillion): 4–6 ultra-rare, 100% factually valid specialist picks.
2. Include both English and Indonesian aliases/acronyms on EVERY entry so players in either language match seamlessly.
3. Never invent fake economists, fake currencies, or fake ratios. Every answer must be factually indisputable.
4. Return pure JSON only.`;

  try {
    const raw = await callGeminiJson(instruction, 22_000);
    if (!raw) return null;
    const validated = validateDailyPuzzlePayload(raw);
    if (!validated.ok) return null;
    return validated.data;
  } catch {
    return null;
  }
}

/**
 * Fast server-side AI Arbiter fallback when a player's answer isn't in the pre-generated bank.
 * Times out safely after 2.5s so gameplay never stalls.
 */
export async function verifyAnswerWithAiArbiter(params: {
  prompt: DailyPromptPublic;
  answerText: string;
}): Promise<AiArbiterVerdict | null> {
  if (!getGeminiConfig()) return null;

  const instruction = `You are a strict OSN Economics & IEO trivia arbiter for Peak Trillion.
Category (EN): "${params.prompt.promptEn}"
Category (ID): "${params.prompt.promptId}"
Hint: "${params.prompt.hintEn}"
Player submitted: "${params.answerText}"

Task:
1. Decide if the player's submission is a genuinely VALID, factually accurate, specific answer to the category (in English or Bahasa Indonesia). Reject vague words, jokes, gibberish, or unrelated concepts.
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

  try {
    const raw = await callGeminiJson(instruction, 2_500);
    if (!raw) return null;
    const parsed = AiArbiterVerdictSchema.safeParse(raw);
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
  } catch {
    return null;
  }
}

export interface EnsureDailyPuzzleResult {
  puzzle: DailyPuzzlePublic;
  answerBank: DailyAnswerBankPrompt[];
  generatedNow: boolean;
}

/**
 * Ensures a daily puzzle exists in Supabase for `puzzleDate` (YYYY-MM-DD).
 * Uses `ON CONFLICT (puzzle_date)` semantics so concurrent first visitors never create duplicates.
 * Falls back cleanly to our 5-pack curated bank if `GEMINI_API_KEY` is missing or fails.
 */
export async function ensureDailyPuzzle(
  service: SupabaseClient,
  puzzleDate: string,
  options?: { forceRegenerate?: boolean; sourceOverride?: 'ai' | 'admin' }
): Promise<EnsureDailyPuzzleResult> {
  const force = Boolean(options?.forceRegenerate);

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

  // Gather last 14 themes to guarantee variety
  const { data: recentRows } = await service
    .from('daily_puzzles')
    .select('theme_en')
    .order('puzzle_date', { ascending: false })
    .limit(14);
  const recentThemes = (recentRows ?? []).map((r: { theme_en: string }) => r.theme_en);

  let generated = await generateAiDailyPuzzle(recentThemes);
  let source: 'ai' | 'curated' | 'admin' = generated
    ? options?.sourceOverride ?? 'ai'
    : 'curated';

  if (!generated) {
    generated = selectCuratedFallbackPack(puzzleDate, recentThemes);
    source = options?.sourceOverride === 'admin' ? 'admin' : 'curated';
  }

  if (force) {
    // Admin regenerate: update existing row or insert fresh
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

  let puzzleRow = inserted as DailyPuzzlePublic | null;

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
    };
  }

  return {
    puzzle: winner as DailyPuzzlePublic,
    answerBank: winnerSec.answer_bank as DailyAnswerBankPrompt[],
    generatedNow: false,
  };
}
