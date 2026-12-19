import type { NextRequest } from 'next/server';
import { handleDailyGuessPost } from '@/lib/daily-guess-handler';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  return handleDailyGuessPost(request);
}
