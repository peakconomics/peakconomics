import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';

/**
 * Handles Arena match abandon / rage-quit forfeits (including `navigator.sendBeacon` on tab close).
 * Enforces server-side Casual Elo forfeit deduction via `public.forfeit_arena_match()`.
 */
export async function POST(request: NextRequest) {
  if (!getSupabaseEnv().isConfigured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const service = getServiceClient();
  if (!service) {
    return NextResponse.json({ error: 'Service client unavailable.' }, { status: 503 });
  }

  let roomId = '';
  try {
    const raw = await request.text();
    const parsed = JSON.parse(raw) as { roomId?: string };
    roomId = parsed.roomId?.trim() ?? '';
  } catch {
    return NextResponse.json({ error: 'Invalid payload.' }, { status: 400 });
  }

  if (!roomId) {
    return NextResponse.json({ error: 'Missing roomId.' }, { status: 400 });
  }

  const { data, error } = await service.rpc('forfeit_arena_match', {
    p_room_id: roomId,
    p_forfeiter_id: user.id,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ summary: data }, { status: 200 });
}
