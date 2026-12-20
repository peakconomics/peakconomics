import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  getProfileInkStyle,
  getProfileInkTokens,
  PROFILE_INK_MAP,
  PROFILE_INK_ORDER,
} from '@/lib/profile-ink';
import { getActivityGridWeeks } from '@/lib/profile-utils';
import {
  parseProfileCustomizationPayload,
  sanitizePinNote,
  validatePinnedItems,
  validateSocialLinks,
} from '@/lib/profile-validation';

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

import { PATCH as patchCustomization } from '@/app/api/profile/customization/route';

const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROB_1 = '11111111-1111-4111-8111-111111111111';
const PROB_2 = '22222222-2222-4222-8222-222222222222';
const PROB_3 = '33333333-3333-4333-8333-333333333333';
const PROB_4 = '44444444-4444-4444-8444-444444444444';
const CONTEST_1 = '55555555-5555-4555-8555-555555555555';
const CONTEST_2 = '66666666-6666-4666-8666-666666666666';

function makePatchReq(body: unknown) {
  return new NextRequest('http://localhost/api/profile/customization', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('profile-ink.ts — Centralized Ink Token Map', () => {
  it('resolves all 4 swatches (olive, ochre, oxblood, slate) for both light and dark modes with complete keys', () => {
    expect(PROFILE_INK_ORDER).toEqual(['olive', 'ochre', 'oxblood', 'slate']);

    for (const swatch of PROFILE_INK_ORDER) {
      expect(PROFILE_INK_MAP[swatch]).toBeDefined();
      for (const theme of ['light', 'dark'] as const) {
        const tokens = getProfileInkTokens(swatch, theme);
        expect(tokens.ring).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(tokens.underline).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(tokens.badgeBorder).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(tokens.badgeText).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(tokens.swatchDot).toMatch(/^#[0-9A-Fa-f]{6}$/);

        const style = getProfileInkStyle(swatch, theme) as Record<string, string>;
        expect(style['--profile-ink-ring']).toBe(tokens.ring);
        expect(style['--profile-ink-underline']).toBe(tokens.underline);
        expect(style['--profile-ink-badge-border']).toBe(tokens.badgeBorder);
        expect(style['--profile-ink-badge-text']).toBe(tokens.badgeText);
      }
    }
  });
});

describe('profile-utils.ts — Adaptive Activity Grid Weeks', () => {
  it('returns 12 weeks for accounts aged 29 days and 26 weeks for accounts aged 30 days', () => {
    const nowMs = Date.parse('2026-12-21T00:00:00Z');
    const age29Days = new Date(nowMs - 29 * 86_400_000).toISOString();
    const age30Days = new Date(nowMs - 30 * 86_400_000).toISOString();
    const age120Days = new Date(nowMs - 120 * 86_400_000).toISOString();

    expect(getActivityGridWeeks(age29Days, nowMs)).toBe(12);
    expect(getActivityGridWeeks(age30Days, nowMs)).toBe(26);
    expect(getActivityGridWeeks(age120Days, nowMs)).toBe(26);
  });
});

describe('profile-validation.ts — Social Links, Quotes & Pinned Items', () => {
  it('accepts valid https:// websites and plain handles (stripping @), and rejects unsafe URLs or 3rd link', () => {
    const good = validateSocialLinks([
      { platform: 'website', value: 'https://peakconomics.org/notes' },
      { platform: 'x', value: '@keynes_fan' },
    ]);
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.data).toEqual([
        { platform: 'website', value: 'https://peakconomics.org/notes' },
        { platform: 'x', value: 'keynes_fan' },
      ]);
    }

    const goodDiscordGithub = validateSocialLinks([
      { platform: 'discord', value: '@econ.student_01' },
      { platform: 'github', value: 'macro-solver' },
    ]);
    expect(goodDiscordGithub.ok).toBe(true);

    // Rejects http://, javascript:, data:, malformed URLs
    expect(validateSocialLinks([{ platform: 'website', value: 'http://insecure.com' }]).ok).toBe(false);
    expect(validateSocialLinks([{ platform: 'website', value: 'javascript:alert(1)' }]).ok).toBe(false);
    expect(validateSocialLinks([{ platform: 'website', value: 'data:text/html,<h1>x</h1>' }]).ok).toBe(false);
    expect(validateSocialLinks([{ platform: 'website', value: 'https://localhost' }]).ok).toBe(false);
    expect(validateSocialLinks([{ platform: 'github', value: 'https://github.com/user' }]).ok).toBe(false);

    // Rejects 3rd link
    expect(
      validateSocialLinks([
        { platform: 'discord', value: 'alpha' },
        { platform: 'x', value: 'beta' },
        { platform: 'github', value: 'gamma' },
      ]).ok
    ).toBe(false);
  });

  it('clears quote_author when favorite_quote is empty and enforces 140 / 60 character caps', () => {
    const cleared = parseProfileCustomizationPayload({
      favorite_quote: '   ',
      quote_author: 'J.M. Keynes',
      accent_ink: 'ochre',
      show_activity_grid: true,
    });
    expect(cleared.ok).toBe(true);
    if (cleared.ok) {
      expect(cleared.data.favorite_quote).toBeNull();
      expect(cleared.data.quote_author).toBeNull();
    }

    const quoteTooLong = parseProfileCustomizationPayload({
      favorite_quote: 'a'.repeat(141),
      quote_author: 'Keynes',
      accent_ink: 'olive',
      show_activity_grid: true,
    });
    expect(quoteTooLong.ok).toBe(false);

    const authorTooLong = parseProfileCustomizationPayload({
      favorite_quote: 'In the long run we are all dead.',
      quote_author: 'b'.repeat(61),
      accent_ink: 'olive',
      show_activity_grid: true,
    });
    expect(authorTooLong.ok).toBe(false);

    const exactCaps = parseProfileCustomizationPayload({
      favorite_quote: 'a'.repeat(140),
      quote_author: 'b'.repeat(60),
      accent_ink: 'slate',
      show_activity_grid: false,
    });
    expect(exactCaps.ok).toBe(true);
  });

  it('validates pinned_items limits, strips HTML/Markdown from notes, and rejects duplicates or 2nd contest', () => {
    expect(sanitizePinNote('<b>Bold</b> **IS-LM** `shift`\n[link] #1')).toBe('Bold IS-LM shift link 1');

    const valid3 = validatePinnedItems([
      { type: 'problem', id: PROB_1, note: '<em>Clean</em> **elasticity** derivation\n#1' },
      { type: 'problem', id: PROB_2, note: 'Good equilibrium trick' },
      { type: 'contest_result', contest_id: CONTEST_1, note: 'First regional mock' },
    ]);
    expect(valid3.ok).toBe(true);
    if (valid3.ok) {
      expect(valid3.data).toHaveLength(3);
      expect(valid3.data[0].note).toBe('Clean elasticity derivation 1');
    }

    // Rejects 4th item
    expect(
      validatePinnedItems([
        { type: 'problem', id: PROB_1, note: '' },
        { type: 'problem', id: PROB_2, note: '' },
        { type: 'problem', id: PROB_3, note: '' },
        { type: 'problem', id: PROB_4, note: '' },
      ]).ok
    ).toBe(false);

    // Rejects 2nd contest_result
    expect(
      validatePinnedItems([
        { type: 'contest_result', contest_id: CONTEST_1, note: '' },
        { type: 'contest_result', contest_id: CONTEST_2, note: '' },
      ]).ok
    ).toBe(false);

    // Rejects duplicate problem IDs
    expect(
      validatePinnedItems([
        { type: 'problem', id: PROB_1, note: 'a' },
        { type: 'problem', id: PROB_1, note: 'b' },
      ]).ok
    ).toBe(false);

    // Rejects note > 100 chars after sanitization
    expect(
      validatePinnedItems([{ type: 'problem', id: PROB_1, note: 'x'.repeat(101) }]).ok
    ).toBe(false);
  });
});

describe('PATCH /api/profile/customization — Ownership, Anti-Leak & Cooldown Isolation', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('returns 401 for unauthenticated requests', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null } });
    const res = await patchCustomization(makePatchReq({ accent_ink: 'ochre', show_activity_grid: true }));
    expect(res.status).toBe(401);
  });

  it('returns 403 PIN_FORBIDDEN when attempting to pin a private CNT- contest problem', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: USER_ID } } });
    mockGetServiceClient.mockReturnValueOnce({
      from: (table: string) => {
        if (table === 'problems') {
          return {
            select: () => ({
              in: async () => ({
                data: [
                  {
                    id: PROB_1,
                    code: 'CNT-004',
                    author_id: USER_ID,
                    visibility: 'contest_only',
                    status: 'published',
                  },
                ],
                error: null,
              }),
            }),
          };
        }
        if (table === 'submissions') {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({ data: [{ problem_id: PROB_1 }], error: null }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    const res = await patchCustomization(
      makePatchReq({
        accent_ink: 'olive',
        show_activity_grid: true,
        pinned_items: [{ type: 'problem', id: PROB_1, note: 'secret' }],
      })
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe('PIN_FORBIDDEN');
  });

  it('returns 403 PIN_FORBIDDEN when attempting to pin an unowned/unattempted public problem', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: USER_ID } } });
    mockGetServiceClient.mockReturnValueOnce({
      from: (table: string) => {
        if (table === 'problems') {
          return {
            select: () => ({
              in: async () => ({
                data: [
                  {
                    id: PROB_1,
                    code: 'PKO-101',
                    author_id: '99999999-9999-4999-8999-999999999999',
                    visibility: 'public',
                    status: 'published',
                  },
                ],
                error: null,
              }),
            }),
          };
        }
        if (table === 'submissions') {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({ data: [], error: null }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    const res = await patchCustomization(
      makePatchReq({
        accent_ink: 'olive',
        show_activity_grid: true,
        pinned_items: [{ type: 'problem', id: PROB_1, note: 'not mine' }],
      })
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe('PIN_FORBIDDEN');
  });

  it('updates ONLY the 9 dossier customization columns without touching school or province cooldown fields', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: USER_ID } } });

    let capturedUpdate: Record<string, unknown> | null = null;
    mockGetServiceClient.mockReturnValueOnce({
      from: (table: string) => {
        if (table === 'problems') {
          return {
            select: () => ({
              in: async () => ({
                data: [
                  {
                    id: PROB_1,
                    code: 'PKC-202',
                    author_id: USER_ID,
                    visibility: 'public',
                    status: 'published',
                  },
                ],
                error: null,
              }),
            }),
          };
        }
        if (table === 'submissions') {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({ data: [], error: null }),
              }),
            }),
          };
        }
        if (table === 'profiles') {
          return {
            update: (payload: Record<string, unknown>) => {
              capturedUpdate = payload;
              return {
                eq: () => ({
                  select: () => ({
                    single: async () => ({
                      data: { id: USER_ID, ...payload },
                      error: null,
                    }),
                  }),
                }),
              };
            },
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    const res = await patchCustomization(
      makePatchReq({
        track: 'OSN-N',
        track_goal: 'Medalist 2027',
        school_of_thought: 'New Keynesian',
        favorite_quote: 'In the long run we are all dead.',
        quote_author: 'J.M. Keynes',
        accent_ink: 'oxblood',
        social_links: [{ platform: 'github', value: '@econ-dev' }],
        pinned_items: [{ type: 'problem', id: PROB_1, note: 'Favorite IS-LM question' }],
        show_activity_grid: false,
      })
    );

    expect(res.status).toBe(200);
    expect(capturedUpdate).not.toBeNull();
    expect(Object.keys(capturedUpdate!).sort()).toEqual([
      'accent_ink',
      'favorite_quote',
      'pinned_items',
      'quote_author',
      'school_of_thought',
      'show_activity_grid',
      'social_links',
      'track',
      'track_goal',
    ]);
    expect(capturedUpdate).not.toHaveProperty('school');
    expect(capturedUpdate).not.toHaveProperty('school_name');
    expect(capturedUpdate).not.toHaveProperty('province');
    expect(capturedUpdate).not.toHaveProperty('region_updated_at');
  });
});
