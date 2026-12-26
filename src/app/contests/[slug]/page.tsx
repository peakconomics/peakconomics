import type { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnv } from '@/lib/supabase/env';
import {
  canViewFullContestReview,
  deriveSessionFromParticipant,
  resolveContestLobbyStatus,
  type ContestLobbyState,
} from '@/lib/contest-state';
import { stripMarkdownAndLatex } from '@/lib/metadata-utils';
import { getCachedPublicContestMeta } from '@/lib/og-metadata-queries';
import type { Contest, ContestParticipant } from '@/lib/types';
import ContestDetailPage from './ContestDetailClient';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface PageProps {
  params: Promise<{ slug: string }>;
}

export interface InitialContestSsrHint {
  lobbyState: ContestLobbyState;
  reviewUnlocked: boolean;
  hasStandingsEntry: boolean;
}

function formatUtcStart(iso: string | null): string {
  if (!iso) return 'Scheduled';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Scheduled';
  const yyyy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  const hh = String(dt.getUTCHours()).padStart(2, '0');
  const min = String(dt.getUTCMinutes()).padStart(2, '0');
  return `Starts ${yyyy}-${mm}-${dd} ${hh}:${min} UTC`;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const decodedSlug = decodeURIComponent(slug);
  const row = await getCachedPublicContestMeta(decodedSlug);

  if (!row) {
    const fallbackTitle = 'Contest | Peakconomics Contests';
    const fallbackDesc = 'Timed economics competition on Peakconomics.';
    return {
      title: fallbackTitle,
      description: fallbackDesc,
      openGraph: {
        type: 'website',
        title: fallbackTitle,
        description: fallbackDesc,
        images: [
          {
            url: '/og-default.png',
            width: 1200,
            height: 630,
            alt: fallbackTitle,
          },
        ],
      },
      twitter: {
        card: 'summary_large_image',
        title: fallbackTitle,
        description: fallbackDesc,
        images: ['/og-default.png'],
      },
    };
  }

  const contestTitle = row.title_en.trim() || row.title_id.trim() || row.slug;
  const shortDesc = stripMarkdownAndLatex(row.description_en || row.description_id, 110);
  const ratedLabel = row.rated ? 'Rated' : 'Unrated';
  const scheduleLabel =
    row.schedule_mode === 'open_window' ? 'Open Window' : formatUtcStart(row.starts_at);
  const title = `${contestTitle} | Peakconomics Contests`;
  const metaLine = `${row.duration_minutes} min | ${ratedLabel} | ${scheduleLabel}`;
  const description = shortDesc ? `${shortDesc} | ${metaLine}` : metaLine;
  const ogImageUrl = `/api/og?type=contest&badge=CONTEST&title=${encodeURIComponent(
    contestTitle.slice(0, 80)
  )}&meta=${encodeURIComponent(metaLine.slice(0, 100))}`;

  return {
    title,
    description,
    openGraph: {
      type: 'website',
      title,
      description,
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [ogImageUrl],
    },
  };
}

export default async function Page({ params }: PageProps) {
  let initialHint: InitialContestSsrHint | null = null;

  if (getSupabaseEnv().isConfigured) {
    try {
      const { slug } = await params;
      const decodedSlug = decodeURIComponent(slug);
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (user) {
        const db = getServiceClient() ?? supabase;
        const { data: contestRow } = await db
          .from('contests')
          .select('id, starts_at, ends_at, duration_minutes, schedule_mode, show_results_after_finish, created_by')
          .eq('slug', decodedSlug)
          .maybeSingle();

        if (contestRow) {
          const contest = contestRow as Pick<
            Contest,
            | 'id'
            | 'starts_at'
            | 'ends_at'
            | 'duration_minutes'
            | 'schedule_mode'
            | 'show_results_after_finish'
            | 'created_by'
          >;
          const [partRes, solvesRes, profRes] = await Promise.all([
            db
              .from('contest_participants')
              .select('started_at, finished_at, finish_reason')
              .eq('contest_id', contest.id)
              .eq('user_id', user.id)
              .maybeSingle(),
            db
              .from('contest_solves')
              .select('contest_id')
              .eq('contest_id', contest.id)
              .eq('user_id', user.id)
              .limit(1),
            supabase.from('profiles').select('id, role').eq('id', user.id).maybeSingle(),
          ]);

          const part = (partRes.data ?? null) as ContestParticipant | null;
          const hasStandingsEntry = Boolean(
            (part && part.finished_at != null) ||
              (!solvesRes.error && Array.isArray(solvesRes.data) && solvesRes.data.length > 0)
          );
          const nowMs = Date.now();
          const res = resolveContestLobbyStatus({
            contest,
            attempt: deriveSessionFromParticipant(part),
            hasStandingsEntry,
            now: nowMs,
          });
          const isHostOrAdmin = Boolean(
            profRes.data?.role === 'admin' || contest.created_by === user.id
          );
          const reviewAccess = canViewFullContestReview({
            contest,
            lobbyState: res.state,
            now: nowMs,
            isHostOrAdmin,
          });
          initialHint = {
            lobbyState: res.state,
            reviewUnlocked: reviewAccess.allowed,
            hasStandingsEntry,
          };
        }
      }
    } catch {
      // Non-fatal; client still performs authoritative `no-store` fetch
    }
  }

  return <ContestDetailPage initialSsrHint={initialHint} />;
}
