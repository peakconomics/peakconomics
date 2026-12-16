import { describe, expect, it } from 'vitest';
import {
  computeCenterSquareCrop,
  extractAvatarStoragePath,
  MAX_AVATAR_BYTES,
  validateAvatarFile,
} from '@/lib/avatar-upload';
import { OSN_PILLARS } from '@/lib/mastery';

describe('avatar-upload helpers', () => {
  it('accepts valid PNG/JPG/WEBP files under 2 MB and rejects invalid types or oversized files', () => {
    expect(validateAvatarFile({ type: 'image/png', size: 120_000 })).toBeNull();
    expect(validateAvatarFile({ type: 'image/jpeg', size: MAX_AVATAR_BYTES })).toBeNull();
    expect(validateAvatarFile({ type: 'image/webp', size: 512 })).toBeNull();

    expect(validateAvatarFile({ type: 'image/gif', size: 1024 })).toBe('invalid_type');
    expect(validateAvatarFile({ type: 'image/svg+xml', size: 1024 })).toBe('invalid_type');
    expect(validateAvatarFile({ type: 'image/png', size: MAX_AVATAR_BYTES + 1 })).toBe('too_large');
  });

  it('computes centered square crops for landscape, portrait, and square images', () => {
    expect(computeCenterSquareCrop(800, 400)).toEqual({ sx: 200, sy: 0, size: 400 });
    expect(computeCenterSquareCrop(400, 800)).toEqual({ sx: 0, sy: 200, size: 400 });
    expect(computeCenterSquareCrop(512, 512)).toEqual({ sx: 0, sy: 0, size: 512 });
  });

  it('extracts storage path strictly for current user folder', () => {
    const uid = '11111111-2222-3333-4444-555555555555';
    const ownUrl = `https://demo.supabase.co/storage/v1/object/public/avatars/${uid}/avatar-170000.webp`;
    const otherUrl = 'https://demo.supabase.co/storage/v1/object/public/avatars/other-user/avatar-1.webp';
    const externalUrl = 'https://lh3.googleusercontent.com/a/some-photo';

    expect(extractAvatarStoragePath(ownUrl, uid)).toBe(`${uid}/avatar-170000.webp`);
    expect(extractAvatarStoragePath(otherUrl, uid)).toBeNull();
    expect(extractAvatarStoragePath(externalUrl, uid)).toBeNull();
    expect(extractAvatarStoragePath(null, uid)).toBeNull();
  });
});

describe('OSN_PILLARS radar label integrity', () => {
  it('uses complete unclipped labels for Internasional / International', () => {
    const intl = OSN_PILLARS.find((p) => p.id === 'international');
    expect(intl).toBeDefined();
    expect(intl?.shortId).toBe('Internasional');
    expect(intl?.shortEn).toBe('International');
  });
});
