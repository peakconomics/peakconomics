import { NextResponse, type NextRequest } from 'next/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import { getOrLoadCompiledEditionByDate } from '@/lib/daily-edition-cache';
import { getJakartaDateString } from '@/lib/daily-matcher';
import type { DailyAnswerBankPrompt, DailyPositiveTier } from '@/lib/types';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface CompactRoundAnswerBank {
  index: number;
  totalAnswers: number;
  sampleTopAnswers: string[];
  tiers: Record<DailyPositiveTier, string[]>;
}

function packCompactAnswerBank(bank: DailyAnswerBankPrompt[]): CompactRoundAnswerBank[] {
  return bank.map((round) => {
    const tiers: Record<DailyPositiveTier, string[]> = {
      100: [],
      85: [],
      60: [],
      30: [],
      15: [],
      10: [],
    };
    for (const entry of round.answers) {
      const packed =
        entry.aliases.length > 0
          ? `${entry.canonical}|${entry.aliases.join('|')}`
          : entry.canonical;
      tiers[entry.tier].push(packed);
    }
    return {
      index: round.index,
      totalAnswers: round.answers.length,
      sampleTopAnswers: round.sampleTopAnswers,
      tiers,
    };
  });
}

/**
 * Cookie-free, Vercel Edge-cached lazy answer bank endpoint for the post-run
 * Full Answer Explorer. Called ONLY after Round 7 completes and the player clicks
 * "View all N answers". Strictly rejects future dates with HTTP 404.
 */
export async function GET(request: NextRequest) {
  const today = getJakartaDateString();
  const dateParam = request.nextUrl.searchParams.get('date')?.trim() ?? '';

  if (!DATE_RE.test(dateParam)) {
    return NextResponse.json(
      { error: 'Valid ?date=YYYY-MM-DD parameter is required.' },
      { status: 400 }
    );
  }

  if (dateParam > today) {
    return NextResponse.json(
      { error: 'Edition answer bank is not available yet.' },
      { status: 404 }
    );
  }

  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const service = getServiceClient();
  if (!service) {
    return NextResponse.json(
      { error: 'Daily puzzle service is unavailable.' },
      { status: 503 }
    );
  }

  const compiled = await getOrLoadCompiledEditionByDate(service, dateParam);
  if (!compiled) {
    return NextResponse.json({ error: 'Edition not found.' }, { status: 404 });
  }

  const compactBank = packCompactAnswerBank(compiled.answerBank);

  return NextResponse.json(
    {
      editionDate: compiled.puzzle.puzzle_date,
      puzzleId: compiled.puzzle.id,
      rounds: compactBank,
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      },
    }
  );
}
