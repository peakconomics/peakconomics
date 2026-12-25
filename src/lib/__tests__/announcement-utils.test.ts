import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  announcementPayloadSchema,
  getAnnouncementInitials,
  getAnnouncementToneTokens,
  isAnnouncementEdited,
  isAnnouncementExpired,
  isExternalUrl,
  parseAnnouncementBody,
  validateAnnouncementUrl,
} from '@/lib/announcement-utils';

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

import { POST as postAnnouncement } from '@/app/api/announcements/route';
import {
  PATCH as patchAnnouncement,
  DELETE as deleteAnnouncement,
} from '@/app/api/announcements/[id]/route';

const ADMIN_UUID = '11111111-1111-4111-8111-111111111111';
const USER_UUID = '22222222-2222-4222-8222-222222222222';
const ANN_UUID = '33333333-3333-4333-8333-333333333333';

function makeRequest(url: string, init?: { method?: string; body?: unknown }) {
  return new NextRequest(url, {
    method: init?.method ?? 'GET',
    headers: init?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

describe('validateAnnouncementUrl', () => {
  it('accepts valid https:// URLs and single-leading-slash internal paths', () => {
    expect(validateAnnouncementUrl('https://chat.whatsapp.com/AbCdEf123')).toBe(
      'https://chat.whatsapp.com/AbCdEf123'
    );
    expect(validateAnnouncementUrl('/contests')).toBe('/contests');
    expect(validateAnnouncementUrl('/')).toBe('/');
    expect(validateAnnouncementUrl('  /problems?tab=official  ')).toBe('/problems?tab=official');
    expect(isExternalUrl('https://chat.whatsapp.com/AbCdEf123')).toBe(true);
    expect(isExternalUrl('/contests')).toBe(false);
  });

  it('rejects http://, protocol-relative //, javascript:, data:, spaces, and malformed strings', () => {
    expect(validateAnnouncementUrl('http://example.com')).toBeNull();
    expect(validateAnnouncementUrl('//evil.com')).toBeNull();
    expect(validateAnnouncementUrl('//evil.com/path')).toBeNull();
    expect(validateAnnouncementUrl('javascript:alert(1)')).toBeNull();
    expect(validateAnnouncementUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(validateAnnouncementUrl('https://example.com/has space')).toBeNull();
    expect(validateAnnouncementUrl('/path with space')).toBeNull();
    expect(validateAnnouncementUrl('https://localhost/test')).toBeNull();
    expect(validateAnnouncementUrl('')).toBeNull();
    expect(validateAnnouncementUrl('not-a-url')).toBeNull();
  });
});

describe('parseAnnouncementBody', () => {
  it('parses bold, italic, bullets, and valid internal/external links safely', () => {
    const body = [
      'Welcome to **Peakconomics** *beta*! Visit [WhatsApp](https://chat.whatsapp.com/abc) or [Contests](/contests).',
      '',
      '- **Round 1** starts Friday',
      '- Review *editorial* notes at [Archive](/problems)',
    ].join('\n');

    const blocks = parseAnnouncementBody(body);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].type).toBe('paragraph');
    if (blocks[0].type === 'paragraph') {
      expect(blocks[0].tokens).toEqual([
        { type: 'text', value: 'Welcome to ' },
        { type: 'bold', value: 'Peakconomics' },
        { type: 'text', value: ' ' },
        { type: 'italic', value: 'beta' },
        { type: 'text', value: '! Visit ' },
        {
          type: 'link',
          label: 'WhatsApp',
          href: 'https://chat.whatsapp.com/abc',
          external: true,
        },
        { type: 'text', value: ' or ' },
        {
          type: 'link',
          label: 'Contests',
          href: '/contests',
          external: false,
        },
        { type: 'text', value: '.' },
      ]);
    }

    expect(blocks[1].type).toBe('list');
    if (blocks[1].type === 'list') {
      expect(blocks[1].items).toHaveLength(2);
      expect(blocks[1].items[0][0]).toEqual({ type: 'bold', value: 'Round 1' });
      expect(blocks[1].items[1]).toContainEqual({
        type: 'link',
        label: 'Archive',
        href: '/problems',
        external: false,
      });
    }
  });

  it('renders invalid javascript: links and raw <script> tags strictly as inert plain text', () => {
    const hostile =
      'Click [bad](javascript:alert(1)) or [http](http://evil.com) <script>alert(1)</script>';
    const blocks = parseAnnouncementBody(hostile);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe('paragraph');
    if (blocks[0].type === 'paragraph') {
      expect(blocks[0].tokens.every((tok) => tok.type === 'text')).toBe(true);
      const joined = blocks[0].tokens.map((tok) => (tok.type === 'text' ? tok.value : '')).join('');
      expect(joined).toBe(hostile);
    }
  });
});

describe('getAnnouncementInitials & metadata helpers', () => {
  it('computes 1-2 uppercase initials for single words, multi-word names, and empty fallbacks', () => {
    expect(getAnnouncementInitials('Faiii')).toBe('F');
    expect(getAnnouncementInitials('@faiii')).toBe('F');
    expect(getAnnouncementInitials('Peakconomics Team')).toBe('PT');
    expect(getAnnouncementInitials('Adam Smith')).toBe('AS');
    expect(getAnnouncementInitials('')).toBe('P');
    expect(getAnnouncementInitials(null)).toBe('P');
    expect(getAnnouncementInitials(undefined)).toBe('P');
  });

  it('provides distinct light/dark tone tokens and edited/expired detection', () => {
    expect(getAnnouncementToneTokens('default').hasStripe).toBe(false);
    expect(getAnnouncementToneTokens('olive').light.stripe).toBe('#1F3B2C');
    expect(getAnnouncementToneTokens('olive').dark.stripe).toBe('#3D5A45');
    expect(getAnnouncementToneTokens('brass').dark.badgeText).toBe('#D4A843');
    expect(getAnnouncementToneTokens('oxblood').dark.stripe).toBe('#A6444D');

    expect(
      isAnnouncementEdited('2026-12-25T10:00:00.000Z', '2026-12-25T10:00:30.000Z')
    ).toBe(false);
    expect(
      isAnnouncementEdited('2026-12-25T10:00:00.000Z', '2026-12-25T10:05:00.000Z')
    ).toBe(true);

    const now = Date.parse('2026-12-25T12:00:00.000Z');
    expect(isAnnouncementExpired('2026-12-25T11:59:00.000Z', now)).toBe(true);
    expect(isAnnouncementExpired('2026-12-25T12:05:00.000Z', now)).toBe(false);
    expect(isAnnouncementExpired(null, now)).toBe(false);
  });

  it('validates minimal headline-only payloads and rejects unpaired CTA fields', () => {
    const ok = announcementPayloadSchema.safeParse({ title: 'Developmental Phase' });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.category).toBe('general');
      expect(ok.data.accent_tone).toBe('default');
      expect(ok.data.body).toBeNull();
    }

    const unpaired = announcementPayloadSchema.safeParse({
      title: 'Join community',
      cta_label: 'Join WhatsApp',
    });
    expect(unpaired.success).toBe(false);
  });
});

describe('Announcements API Authorization & Validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns 401 when unauthenticated on POST, PATCH, and DELETE', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });

    const postRes = await postAnnouncement(
      makeRequest('http://localhost/api/announcements', {
        method: 'POST',
        body: { title: 'Hello' },
      })
    );
    expect(postRes.status).toBe(401);

    const patchRes = await patchAnnouncement(
      makeRequest(`http://localhost/api/announcements/${ANN_UUID}`, {
        method: 'PATCH',
        body: { is_pinned: true },
      }),
      { params: Promise.resolve({ id: ANN_UUID }) }
    );
    expect(patchRes.status).toBe(401);

    const deleteRes = await deleteAnnouncement(
      makeRequest(`http://localhost/api/announcements/${ANN_UUID}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: ANN_UUID }) }
    );
    expect(deleteRes.status).toBe(401);
  });

  it('returns 403 when authenticated user is not an admin on POST, PATCH, and DELETE', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_UUID } } });
    mockGetServiceClient.mockReturnValue({
      from: (table: string) => {
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { role: 'student' }, error: null }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    });

    const postRes = await postAnnouncement(
      makeRequest('http://localhost/api/announcements', {
        method: 'POST',
        body: { title: 'Sneaky post' },
      })
    );
    expect(postRes.status).toBe(403);

    const patchRes = await patchAnnouncement(
      makeRequest(`http://localhost/api/announcements/${ANN_UUID}`, {
        method: 'PATCH',
        body: { is_pinned: true },
      }),
      { params: Promise.resolve({ id: ANN_UUID }) }
    );
    expect(patchRes.status).toBe(403);

    const deleteRes = await deleteAnnouncement(
      makeRequest(`http://localhost/api/announcements/${ANN_UUID}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: ANN_UUID }) }
    );
    expect(deleteRes.status).toBe(403);
  });

  it('returns 400 when admin sends unpaired cta_label/cta_url or invalid URL on POST and PATCH', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: ADMIN_UUID } } });
    mockGetServiceClient.mockReturnValue({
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
        if (table === 'announcements') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: ANN_UUID,
                    author_id: ADMIN_UUID,
                    title: 'Existing',
                    body: null,
                    cta_label: null,
                    cta_url: null,
                    created_at: '2026-12-25T10:00:00.000Z',
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    });

    const postUnpaired = await postAnnouncement(
      makeRequest('http://localhost/api/announcements', {
        method: 'POST',
        body: { title: 'Test', cta_label: 'Join' },
      })
    );
    expect(postUnpaired.status).toBe(400);
    const unpairedJson = (await postUnpaired.json()) as { error: string };
    expect(unpairedJson.error).toBe('CTA_PAIR_REQUIRED');

    const postBadUrl = await postAnnouncement(
      makeRequest('http://localhost/api/announcements', {
        method: 'POST',
        body: { title: 'Test', cta_label: 'Join', cta_url: 'javascript:alert(1)' },
      })
    );
    expect(postBadUrl.status).toBe(400);
    const badUrlJson = (await postBadUrl.json()) as { error: string };
    expect(badUrlJson.error).toBe('CTA_URL_INVALID');

    const patchUnpaired = await patchAnnouncement(
      makeRequest(`http://localhost/api/announcements/${ANN_UUID}`, {
        method: 'PATCH',
        body: { cta_url: '/contests' },
      }),
      { params: Promise.resolve({ id: ANN_UUID }) }
    );
    expect(patchUnpaired.status).toBe(400);
    const patchUnpairedJson = (await patchUnpaired.json()) as { error: string };
    expect(patchUnpairedJson.error).toBe('CTA_PAIR_REQUIRED');
  });

  it('forces server-side author_id on admin POST and returns 201 with author summary', async () => {
    const captured: { insert: Record<string, unknown> | null } = { insert: null };
    mockGetUser.mockResolvedValue({ data: { user: { id: ADMIN_UUID } } });
    mockGetServiceClient.mockReturnValue({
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
        if (table === 'announcements') {
          return {
            insert: (payload: Record<string, unknown>) => {
              captured.insert = payload;
              return {
                select: () => ({
                  single: async () => ({
                    data: {
                      id: ANN_UUID,
                      ...payload,
                      created_at: '2026-12-25T10:00:00.000Z',
                    },
                    error: null,
                  }),
                }),
              };
            },
          };
        }
        if (table === 'public_profiles') {
          return {
            select: () => ({
              in: async () => ({
                data: [
                  {
                    id: ADMIN_UUID,
                    handle: 'faiii',
                    display_name: 'Faiii',
                    avatar_url: 'https://example.supabase.co/storage/v1/object/public/avatars/a.png',
                    accent_ink: 'olive',
                  },
                ],
                error: null,
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    });

    const res = await postAnnouncement(
      makeRequest('http://localhost/api/announcements', {
        method: 'POST',
        body: {
          title: 'OSN-P Round 1 Open',
          author_id: USER_UUID, // spoofed — must be ignored server-side
          category: 'contest',
          accent_tone: 'brass',
          is_pinned: true,
          cta_label: 'Enter Contest',
          cta_url: '/contests',
        },
      })
    );

    expect(res.status).toBe(201);
    expect(captured.insert).not.toBeNull();
    expect(captured.insert?.author_id).toBe(ADMIN_UUID);
    const json = (await res.json()) as {
      item: { author_id: string; author: { handle: string; avatar_url: string } };
    };
    expect(json.item.author_id).toBe(ADMIN_UUID);
    expect(json.item.author.handle).toBe('faiii');
    expect(json.item.author.avatar_url).toContain('avatars/a.png');
  });
});
