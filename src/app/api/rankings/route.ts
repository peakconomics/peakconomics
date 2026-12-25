import { NextResponse, type NextRequest } from 'next/server';
import { getPublicSupabaseClient } from '@/lib/supabase/public';
import { LEADERBOARD_MIN_COMPETITIVE_RATED } from '@/lib/elo';
import type { ProvinceLeaderboardRow, PublicProfile, SchoolLeaderboardRow } from '@/lib/types';

const RANKINGS_PAGE_SIZE = 25;

const RANKING_PROFILE_COLUMNS =
  'id, handle, display_name, avatar_url, school, school_name, province, rating, max_rating, casual_elo, competitive_rated_count, casual_rated_count, role';

const VALID_TABS = new Set(['competitive', 'casual', 'schools', 'provinces']);

const CACHE_HEADERS = {
  'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=3600',
};

function isQualifiedCompetitive(p: PublicProfile): boolean {
  if (typeof p.competitive_rated_count === 'number') {
    return p.competitive_rated_count >= LEADERBOARD_MIN_COMPETITIVE_RATED;
  }
  return p.rating > 0;
}

function computeFallbackSchoolsAndProvinces(profiles: PublicProfile[], filterProvince: string) {
  const qualified = profiles.filter(isQualifiedCompetitive);

  const byProv = new Map<string, PublicProfile[]>();
  for (const p of qualified) {
    const prov = p.province?.trim();
    if (!prov) continue;
    const arr = byProv.get(prov) ?? [];
    arr.push(p);
    byProv.set(prov, arr);
  }

  const provinces: ProvinceLeaderboardRow[] = [...byProv.entries()]
    .map(([province, members]) => {
      const sorted = [...members].sort(
        (a, b) => b.rating - a.rating || a.handle.localeCompare(b.handle)
      );
      const top5 = sorted.slice(0, 5);
      const top5Sum = top5.reduce((s, m) => s + m.rating, 0);
      const top5Avg = Math.round(top5Sum / top5.length);
      const composite = Math.round((top5Sum + Math.max(0, 5 - sorted.length) * 1000) / 5);
      const schools = new Set(
        sorted
          .map((m) => (m.school_name ?? m.school ?? '').trim().replace(/\s+/g, ' ').toLowerCase())
          .filter(Boolean)
      );
      return {
        province,
        active_members: sorted.length,
        school_count: schools.size,
        top5_avg_rating: top5Avg,
        composite_score: composite,
        top_member_handle: sorted[0]?.handle ?? null,
        top_member_rating: sorted[0]?.rating ?? null,
      };
    })
    .sort(
      (a, b) =>
        b.composite_score - a.composite_score ||
        b.top5_avg_rating - a.top5_avg_rating ||
        b.active_members - a.active_members
    );

  const bySchool = new Map<string, PublicProfile[]>();
  for (const p of qualified) {
    if (filterProvince && p.province !== filterProvince) continue;
    const raw = (p.school_name ?? p.school ?? '').trim().replace(/\s+/g, ' ');
    if (!raw) continue;
    const norm = raw.toLowerCase();
    const arr = bySchool.get(norm) ?? [];
    arr.push(p);
    bySchool.set(norm, arr);
  }

  const schools: SchoolLeaderboardRow[] = [...bySchool.entries()]
    .map(([norm, members]) => {
      const sorted = [...members].sort(
        (a, b) => b.rating - a.rating || a.handle.localeCompare(b.handle)
      );
      const top5 = sorted.slice(0, 5);
      const top5Sum = top5.reduce((s, m) => s + m.rating, 0);
      const top5Avg = Math.round(top5Sum / top5.length);
      const composite = Math.round((top5Sum + Math.max(0, 5 - sorted.length) * 1000) / 5);
      const displaySchool = (sorted[0]?.school_name ?? sorted[0]?.school ?? norm).trim();
      return {
        school_name: displaySchool,
        school_name_normalized: norm,
        province: sorted.find((m) => m.province)?.province ?? null,
        active_members: sorted.length,
        top5_avg_rating: top5Avg,
        composite_score: composite,
        top_member_handle: sorted[0]?.handle ?? null,
        top_member_rating: sorted[0]?.rating ?? null,
      };
    })
    .sort(
      (a, b) =>
        b.composite_score - a.composite_score ||
        b.top5_avg_rating - a.top5_avg_rating ||
        b.active_members - a.active_members
    );

  return { schools, provinces };
}

/**
 * Cookie-free, Vercel Edge-cached paginated Public Rankings endpoint.
 * Query params:
 *   - `tab`: `competitive` | `casual` | `schools` | `provinces` (default `competitive`)
 *   - `province`: optional province filter string
 *   - `page`: zero-based page index (capped to 25 rows per page)
 */
export async function GET(request: NextRequest) {
  const search = request.nextUrl.searchParams;
  const rawTab = (search.get('tab') ?? 'competitive').trim().toLowerCase();
  const tab = VALID_TABS.has(rawTab) ? rawTab : 'competitive';
  const province = (search.get('province') ?? '').trim().slice(0, 80);
  const rawPage = Number(search.get('page') ?? '0');
  const page = Number.isInteger(rawPage) && rawPage >= 0 && rawPage <= 200 ? rawPage : 0;
  const rawSize = Number(search.get('pageSize') ?? String(RANKINGS_PAGE_SIZE));
  const pageSize =
    Number.isInteger(rawSize) && rawSize >= 1 ? Math.min(50, rawSize) : RANKINGS_PAGE_SIZE;

  const supabase = getPublicSupabaseClient();
  if (!supabase) {
    return NextResponse.json(
      { tab, province, page, pageSize, totalCount: 0, hasMore: false, items: [] },
      { status: 200, headers: CACHE_HEADERS }
    );
  }

  const from = page * pageSize;
  const to = from + pageSize - 1;

  if (tab === 'competitive') {
    let q = supabase
      .from('public_profiles')
      .select(RANKING_PROFILE_COLUMNS, { count: 'exact' })
      .gt('competitive_rated_count', 0)
      .order('rating', { ascending: false })
      .order('max_rating', { ascending: false })
      .range(from, to);

    if (province) q = q.eq('province', province);

    const { data, count, error } = await q;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const rows = (data ?? []) as PublicProfile[];
    const totalCount = typeof count === 'number' ? count : from + rows.length;
    const hasMore = from + rows.length < totalCount;
    return NextResponse.json(
      {
        tab,
        province,
        page,
        pageSize,
        totalCount,
        hasMore,
        items: rows,
      },
      { status: 200, headers: CACHE_HEADERS }
    );
  }

  if (tab === 'casual') {
    let q = supabase
      .from('public_profiles')
      .select(RANKING_PROFILE_COLUMNS, { count: 'exact' })
      .gt('casual_rated_count', 0)
      .order('casual_elo', { ascending: false })
      .order('casual_rated_count', { ascending: false })
      .range(from, to);

    if (province) q = q.eq('province', province);

    const { data, count, error } = await q;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const rows = (data ?? []) as PublicProfile[];
    const totalCount = typeof count === 'number' ? count : from + rows.length;
    const hasMore = from + rows.length < totalCount;
    return NextResponse.json(
      {
        tab,
        province,
        page,
        pageSize,
        totalCount,
        hasMore,
        items: rows,
      },
      { status: 200, headers: CACHE_HEADERS }
    );
  }

  if (tab === 'schools') {
    const rpcRes = await supabase.rpc('get_school_leaderboard', {
      filter_province: province || null,
    });

    let allSchools: SchoolLeaderboardRow[];
    if (!rpcRes.error && Array.isArray(rpcRes.data)) {
      allSchools = rpcRes.data as SchoolLeaderboardRow[];
    } else {
      const { data: fallbackProfs } = await supabase
        .from('public_profiles')
        .select(RANKING_PROFILE_COLUMNS)
        .gt('competitive_rated_count', 0)
        .limit(500);
      allSchools = computeFallbackSchoolsAndProvinces(
        (fallbackProfs ?? []) as PublicProfile[],
        province
      ).schools;
    }

    const slice = allSchools.slice(from, from + pageSize);
    const totalCount = allSchools.length;
    const hasMore = from + pageSize < totalCount;

    return NextResponse.json(
      {
        tab,
        province,
        page,
        pageSize,
        totalCount,
        hasMore,
        items: slice,
      },
      { status: 200, headers: CACHE_HEADERS }
    );
  }

  // tab === 'provinces'
  const rpcRes = await supabase.rpc('get_province_leaderboard');
  let allProvinces: ProvinceLeaderboardRow[];
  if (!rpcRes.error && Array.isArray(rpcRes.data)) {
    allProvinces = rpcRes.data as ProvinceLeaderboardRow[];
  } else {
    const { data: fallbackProfs } = await supabase
      .from('public_profiles')
      .select(RANKING_PROFILE_COLUMNS)
      .gt('competitive_rated_count', 0)
      .limit(500);
    allProvinces = computeFallbackSchoolsAndProvinces(
      (fallbackProfs ?? []) as PublicProfile[],
      ''
    ).provinces;
  }

  const slice = allProvinces.slice(from, from + pageSize);
  const totalCount = allProvinces.length;
  const hasMore = from + pageSize < totalCount;

  return NextResponse.json(
    {
      tab,
      province: '',
      page,
      pageSize,
      totalCount,
      hasMore,
      items: slice,
    },
    { status: 200, headers: CACHE_HEADERS }
  );
}
