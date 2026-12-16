import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { generateAiDailyPuzzle } from '@/lib/daily-ai-generator';
import { PEAK_TRILLION_PILLARS } from '@/lib/daily-ai-schema';
import { getJakartaDateString } from '@/lib/daily-matcher';
import { sealPracticePayload } from '@/lib/daily-practice-token';
import type { DailyPromptPublic, DailyPuzzlePublic } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Generates a fresh on-demand broad-pillar AI Practice Set via Gemini.
 * Secrets are sealed in an AES-256-GCM server token (`practiceToken`) so answer keys are
 * NEVER exposed to the browser before round 7 completion.
 */
export async function POST(request: NextRequest) {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    return NextResponse.json(
      { error: 'GEMINI_API_KEY is not configured on the server.' },
      { status: 503 }
    );
  }

  // Require authentication to prevent anonymous abuse of live Gemini quota
  if (getSupabaseEnv().isConfigured) {
    const supabase = await createClient();
    const { data: authData } = await supabase.auth.getUser();
    if (!authData.user) {
      return NextResponse.json(
        { error: 'Please sign in to generate a fresh AI practice set.' },
        { status: 401 }
      );
    }
  }

  let requestedPillarName: string | null = null;
  try {
    const body = (await request.json()) as { pillar?: string };
    if (typeof body.pillar === 'string' && body.pillar.trim()) {
      requestedPillarName = body.pillar.trim();
    }
  } catch {
    // optional body
  }

  const targetPillar =
    (requestedPillarName
      ? PEAK_TRILLION_PILLARS.find(
          (p) => p.themeEn.toLowerCase() === requestedPillarName.toLowerCase()
        )
      : null) ??
    PEAK_TRILLION_PILLARS[Math.floor(Math.random() * PEAK_TRILLION_PILLARS.length)];

  // Collect recent daily prompts so practice sets stay fresh
  const recentThemes: string[] = [];
  const recentPrompts: string[] = [];
  const service = getServiceClient();
  if (service) {
    const { data: recentRows } = await service
      .from('daily_puzzles')
      .select('theme_en, prompts')
      .order('puzzle_date', { ascending: false })
      .limit(10);

    for (const row of (recentRows ?? []) as {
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
  }

  const aiRes = await generateAiDailyPuzzle({
    recentThemes,
    recentPrompts,
    targetPillar,
  });

  if (!aiRes.ok) {
    return NextResponse.json({ error: aiRes.error }, { status: 503 });
  }

  const practiceToken = sealPracticePayload({
    prompts: aiRes.data.prompts,
    answerBank: aiRes.data.answerBank,
    createdAt: Date.now(),
  });

  const practicePuzzle: DailyPuzzlePublic = {
    id: `practice-ai:${Date.now()}`,
    puzzle_date: getJakartaDateString(),
    puzzle_number: 0,
    theme_en: aiRes.data.themeEn,
    theme_id: aiRes.data.themeId,
    subtitle_en: aiRes.data.subtitleEn,
    subtitle_id: aiRes.data.subtitleId,
    prompts: aiRes.data.prompts,
    source: 'ai',
  };

  return NextResponse.json({
    ok: true,
    puzzle: practicePuzzle,
    practiceToken,
    modelUsed: aiRes.modelUsed,
  });
}
