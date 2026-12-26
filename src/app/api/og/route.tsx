import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';
import { getSiteHostname } from '@/lib/site-config';

const ALLOWED_TYPES = new Set(['problem', 'contest', 'daily', 'journal', 'default']);

function sanitizeParam(
  raw: string | null,
  fallback: string,
  maxLen: number
): string {
  if (!raw) return fallback;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 3)).trimEnd()}...`;
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const rawType = (searchParams.get('type') ?? 'default').trim().toLowerCase();
  const type = ALLOWED_TYPES.has(rawType) ? rawType : 'default';

  const defaultBadge =
    type === 'contest'
      ? 'CONTEST'
      : type === 'daily'
        ? 'PEAK TRILLION'
        : type === 'problem'
          ? 'PROBLEM'
          : type === 'journal'
            ? 'JOURNAL'
            : 'PEAKCONOMICS';

  const badge = sanitizeParam(searchParams.get('badge'), defaultBadge, 32).toUpperCase();
  const title = sanitizeParam(
    searchParams.get('title'),
    'Economics Problem Solving',
    85
  );
  const meta = sanitizeParam(
    searchParams.get('meta'),
    'Archive · Timed Contests · Peak Trillion',
    110
  );

  return new ImageResponse(
    (
      <div
        style={{
          width: '1200px',
          height: '630px',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: '#f7f4ec',
          color: '#1b3022',
          fontFamily: 'sans-serif',
        }}
      >
        {/* Top solid dark-green masthead bar */}
        <div
          style={{
            width: '1200px',
            height: '18px',
            backgroundColor: '#1b3022',
            display: 'flex',
          }}
        />

        {/* Outer inset padding */}
        <div
          style={{
            flex: 1,
            display: 'flex',
            padding: '32px 36px',
          }}
        >
          {/* Inner hairline-bordered editorial frame */}
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              border: '1px solid #d5d0c3',
              padding: '56px 64px',
              backgroundColor: '#f7f4ec',
            }}
          >
            {/* Top badge */}
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  border: '1px solid #6b8572',
                  color: '#3d5a45',
                  fontSize: 22,
                  fontWeight: 600,
                  letterSpacing: 2,
                  padding: '6px 14px',
                }}
              >
                {badge}
              </div>
            </div>

            {/* Headline & Metadata */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '20px',
              }}
            >
              <div
                style={{
                  fontFamily: 'Georgia, serif',
                  color: '#1b3022',
                  fontSize: 52,
                  fontWeight: 700,
                  lineHeight: 1.2,
                  display: 'flex',
                  flexWrap: 'wrap',
                  maxHeight: '190px',
                  overflow: 'hidden',
                }}
              >
                {title}
              </div>

              <div
                style={{
                  color: '#3d5a45',
                  fontSize: 26,
                  fontWeight: 500,
                  lineHeight: 1.35,
                  display: 'flex',
                }}
              >
                {meta}
              </div>
            </div>

            {/* Footer bar */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                borderTop: '1px solid #d5d0c3',
                paddingTop: '20px',
                fontSize: 22,
              }}
            >
              <div
                style={{
                  fontFamily: 'Georgia, serif',
                  fontWeight: 700,
                  color: '#1b3022',
                  display: 'flex',
                }}
              >
                Peakconomics
              </div>
              <div
                style={{
                  color: '#6b8572',
                  fontWeight: 500,
                  display: 'flex',
                }}
              >
                {getSiteHostname()}
              </div>
            </div>
          </div>
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control':
          'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
      },
    }
  );
}
