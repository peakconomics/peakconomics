import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  buildProblemMetaTitle,
  isPrivateOrUnreleasedProblem,
  stripMarkdownAndLatex,
} from '@/lib/metadata-utils';

// Mock Supabase helpers for API route unit tests
const mockGetUser = vi.fn();
const mockGetServiceClient = vi.fn();

vi.mock('@/lib/supabase/env', () => ({
  getSupabaseEnv: () => ({
    url: 'https://example.supabase.co',
    anonKey: 'anon-key',
    serviceKey: 'service-key',
    isConfigured: true,
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: mockGetUser,
    },
  }),
}));

vi.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => mockGetServiceClient(),
}));

import { POST as postReport } from '@/app/api/problems/[id]/report/route';
import { GET as getAdminReports } from '@/app/api/admin/reports/route';
import { PATCH as patchAdminReport } from '@/app/api/admin/reports/[id]/route';

const PROBLEM_UUID = '11111111-1111-4111-8111-111111111111';
const REPORT_UUID = '22222222-2222-4222-8222-222222222222';
const USER_UUID = '33333333-3333-4333-8333-333333333333';

function makeRequest(url: string, init?: { method?: string; body?: unknown }) {
  return new NextRequest(url, {
    method: init?.method ?? 'GET',
    headers: init?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

describe('OG Metadata Sanitizer & Privacy Guard', () => {
  it('strips LaTeX tables, unwraps nested fractions, preserves escaped currency, and removes math delimiters', () => {
    const raw = [
      '## Market Share Problem',
      '\\begin{table}[h]\\begin{tabular}{cc}Firm & Output\\\\A & 50\\end{tabular}\\end{table}',
      'Given demand $P = 100 - 2Q$, price rises by \\$0.80 and market share is $\\frac{Q_i}{Q_{total}}$.',
      'See \\textbf{Lerner Index} and [reference](https://example.com).',
    ].join('\n');

    const cleaned = stripMarkdownAndLatex(raw, 250);
    expect(cleaned).not.toContain('\\begin{table}');
    expect(cleaned).not.toContain('\\end{table}');
    expect(cleaned).not.toContain('Firm & Output');
    expect(cleaned).not.toContain('\\frac');
    expect(cleaned).not.toContain('\\textbf');
    expect(cleaned).toContain('P = 100 - 2Q');
    expect(cleaned).toContain('$0.80');
    expect(cleaned).toContain('Q_i/Q_total');
    expect(cleaned).toContain('Lerner Index');
    expect(cleaned).toContain('reference');
    expect(cleaned).not.toContain('https://example.com');
  });

  it('truncates cleanly on word boundaries to <= 110 characters', () => {
    const longStatement =
      'Suppose a monopolist faces inverse market demand P = 240 - 4Q with constant marginal cost MC = 40 and fixed cost FC = 200 in a regulated regional electricity market.';
    const snippet = stripMarkdownAndLatex(longStatement, 110);
    expect(snippet.length).toBeLessThanOrEqual(110);
    expect(snippet.endsWith('...')).toBe(true);
  });

  it('flags private contest_only, draft, removed, and unreleased CNT- problems as private', () => {
    expect(
      isPrivateOrUnreleasedProblem({ visibility: 'contest_only', status: 'published', code: 'CNT-001' })
    ).toBe(true);
    expect(
      isPrivateOrUnreleasedProblem({ visibility: 'public', status: 'draft', code: 'PKC-101' })
    ).toBe(true);
    expect(
      isPrivateOrUnreleasedProblem({ visibility: 'public', status: 'removed', code: 'PKC-102' })
    ).toBe(true);
    expect(
      isPrivateOrUnreleasedProblem({ visibility: null, status: 'published', code: 'CNT-009' })
    ).toBe(true);

    // Public published PKO- and PKC- problems are allowed
    expect(
      isPrivateOrUnreleasedProblem({ visibility: 'public', status: 'published', code: 'PKO-014' })
    ).toBe(false);
    expect(
      isPrivateOrUnreleasedProblem({ visibility: 'public', status: 'published', code: 'PKC-208' })
    ).toBe(false);
    expect(
      isPrivateOrUnreleasedProblem({ visibility: null, status: 'published', code: 'PKO-015' })
    ).toBe(false);
  });

  it('formats problem meta titles within 65 characters', () => {
    const shortTitle = buildProblemMetaTitle('PKO-001', 'Market Equilibrium');
    expect(shortTitle).toBe('PKO-001: Market Equilibrium | Peakconomics');
    expect(shortTitle.length).toBeLessThanOrEqual(65);

    const longTitle = buildProblemMetaTitle(
      'PKO-2026-042',
      'Cournot Duopoly with Asymmetric Marginal Costs and Capacity Constraints in Open Markets'
    );
    expect(longTitle.length).toBeLessThanOrEqual(65);
    expect(longTitle.endsWith(' | Peakconomics')).toBe(true);
    expect(longTitle.startsWith('PKO-2026-042: ')).toBe(true);
  });
});

describe('Problem Reporting & Admin Moderation API Routes', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('returns 401 when an unauthenticated guest submits a report', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null } });

    const req = makeRequest(`http://localhost/api/problems/${PROBLEM_UUID}/report`, {
      method: 'POST',
      body: { category: 'disputed_answer_key', details: 'The answer key should be option C.' },
    });
    const res = await postReport(req, { params: Promise.resolve({ id: PROBLEM_UUID }) });
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toBe('UNAUTHENTICATED');
  });

  it('returns 400 when report details are shorter than 10 characters or category is invalid', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_UUID } } });

    const reqShort = makeRequest(`http://localhost/api/problems/${PROBLEM_UUID}/report`, {
      method: 'POST',
      body: { category: 'typo_or_clarity', details: 'too short' },
    });
    const resShort = await postReport(reqShort, { params: Promise.resolve({ id: PROBLEM_UUID }) });
    expect(resShort.status).toBe(400);

    const reqBadCat = makeRequest(`http://localhost/api/problems/${PROBLEM_UUID}/report`, {
      method: 'POST',
      body: { category: 'not_a_category', details: 'Valid length report message here.' },
    });
    const resBadCat = await postReport(reqBadCat, { params: Promise.resolve({ id: PROBLEM_UUID }) });
    expect(resBadCat.status).toBe(400);
  });

  it('returns 409 REPORT_ALREADY_OPEN on duplicate open report (Postgres 23505)', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: USER_UUID } } });

    mockGetServiceClient.mockReturnValueOnce({
      from: (table: string) => {
        if (table === 'problems') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: PROBLEM_UUID, visibility: 'public', status: 'published', contest_id: null },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { role: 'user' }, error: null }),
              }),
            }),
          };
        }
        if (table === 'problem_reports') {
          return {
            select: () => ({
              eq: () => ({
                gte: () => ({
                  order: async () => ({ data: [], error: null }),
                }),
              }),
            }),
            insert: () => ({
              select: () => ({
                single: async () => ({
                  data: null,
                  error: {
                    code: '23505',
                    message: 'duplicate key value violates unique constraint "idx_problem_reports_one_open_per_user"',
                  },
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    const req = makeRequest(`http://localhost/api/problems/${PROBLEM_UUID}/report`, {
      method: 'POST',
      body: { category: 'disputed_answer_key', details: 'Marginal revenue calculation has a sign error.' },
    });
    const res = await postReport(req, { params: Promise.resolve({ id: PROBLEM_UUID }) });
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error).toBe('REPORT_ALREADY_OPEN');
  });

  it('returns 429 REPORT_RATE_LIMITED with Retry-After when 5 reports were sent in the last hour', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: USER_UUID } } });
    const recentIso = new Date(Date.now() - 10 * 60_000).toISOString();

    mockGetServiceClient.mockReturnValueOnce({
      from: (table: string) => {
        if (table === 'problems') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: PROBLEM_UUID, visibility: 'public', status: 'published', contest_id: null },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { role: 'user' }, error: null }),
              }),
            }),
          };
        }
        if (table === 'problem_reports') {
          return {
            select: () => ({
              eq: () => ({
                gte: () => ({
                  order: async () => ({
                    data: Array.from({ length: 5 }, () => ({ created_at: recentIso })),
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    const req = makeRequest(`http://localhost/api/problems/${PROBLEM_UUID}/report`, {
      method: 'POST',
      body: { category: 'typo_or_clarity', details: 'The prompt does not clarify whether costs are per unit.' },
    });
    const res = await postReport(req, { params: Promise.resolve({ id: PROBLEM_UUID }) });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
    const json = await res.json();
    expect(json.error).toBe('REPORT_RATE_LIMITED');
  });

  it('returns 201 on a valid problem report submission', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: USER_UUID } } });

    mockGetServiceClient.mockReturnValueOnce({
      from: (table: string) => {
        if (table === 'problems') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: PROBLEM_UUID, visibility: 'public', status: 'published', contest_id: null },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { role: 'user' }, error: null }),
              }),
            }),
          };
        }
        if (table === 'problem_reports') {
          return {
            select: () => ({
              eq: () => ({
                gte: () => ({
                  order: async () => ({ data: [], error: null }),
                }),
              }),
            }),
            insert: () => ({
              select: () => ({
                single: async () => ({
                  data: { id: REPORT_UUID, status: 'open' },
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    const req = makeRequest(`http://localhost/api/problems/${PROBLEM_UUID}/report`, {
      method: 'POST',
      body: { category: 'broken_latex_or_diagram', details: 'Supply curve label is missing on the equilibrium diagram.' },
    });
    const res = await postReport(req, { params: Promise.resolve({ id: PROBLEM_UUID }) });
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json).toEqual({ id: REPORT_UUID, status: 'open' });
  });

  it('returns 403 for non-admin users accessing /api/admin/reports GET and PATCH', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_UUID } } });
    mockGetServiceClient.mockReturnValue({
      from: (table: string) => {
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { role: 'setter' }, error: null }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    const resGet = await getAdminReports(makeRequest('http://localhost/api/admin/reports?status=open'));
    expect(resGet.status).toBe(403);

    const resPatch = await patchAdminReport(
      makeRequest(`http://localhost/api/admin/reports/${REPORT_UUID}`, {
        method: 'PATCH',
        body: { status: 'resolved', admin_note: 'Fixed equation.' },
      }),
      { params: Promise.resolve({ id: REPORT_UUID }) }
    );
    expect(resPatch.status).toBe(403);
  });

  it('allows admin users to update report status via PATCH /api/admin/reports/[id]', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: USER_UUID } } });
    mockGetServiceClient.mockReturnValueOnce({
      from: (table: string) => {
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { role: 'admin' }, error: null }),
              }),
            }),
          };
        }
        if (table === 'problem_reports') {
          return {
            update: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: REPORT_UUID,
                      status: 'resolved',
                      admin_note: 'Corrected answer key via audited edit.',
                      resolved_by: USER_UUID,
                      resolved_at: '2026-12-20T08:00:00.000Z',
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    const res = await patchAdminReport(
      makeRequest(`http://localhost/api/admin/reports/${REPORT_UUID}`, {
        method: 'PATCH',
        body: { status: 'resolved', admin_note: 'Corrected answer key via audited edit.' },
      }),
      { params: Promise.resolve({ id: REPORT_UUID }) }
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('resolved');
    expect(json.resolved_by).toBe(USER_UUID);
  });
});
