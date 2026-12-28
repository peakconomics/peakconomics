import { describe, expect, it } from 'vitest';
import { getHighResAvatarUrl, sanitizeEpigraphQuote } from '@/lib/avatar-utils';

describe('avatar-utils — getHighResAvatarUrl', () => {
  it('upgrades low-res Google OAuth =s64-c and =s96-c URLs to =s256-c', () => {
    expect(
      getHighResAvatarUrl('https://lh3.googleusercontent.com/a/ACg8ocKabc123=s64-c')
    ).toBe('https://lh3.googleusercontent.com/a/ACg8ocKabc123=s256-c');

    expect(
      getHighResAvatarUrl('https://lh3.googleusercontent.com/a/ACg8ocKxyz987=s96-c?foo=1')
    ).toBe('https://lh3.googleusercontent.com/a/ACg8ocKxyz987=s256-c?foo=1');
  });

  it('preserves >= 256px Google URLs and non-Google URLs unchanged', () => {
    const hiGoogle = 'https://lh3.googleusercontent.com/a/ACg8ocKxyz=s512-c';
    expect(getHighResAvatarUrl(hiGoogle)).toBe(hiGoogle);

    const supabaseImg = 'https://abc.supabase.co/storage/v1/object/public/avatars/u1=s64-c.png';
    expect(getHighResAvatarUrl(supabaseImg)).toBe(supabaseImg);

    expect(getHighResAvatarUrl(null)).toBeNull();
    expect(getHighResAvatarUrl('   ')).toBeNull();
  });
});

describe('avatar-utils — sanitizeEpigraphQuote', () => {
  it('strips redundant straight and curly outer quotes iteratively', () => {
    expect(sanitizeEpigraphQuote('"Math is stupid"')).toBe('Math is stupid');
    expect(sanitizeEpigraphQuote('“"Math is stupid"”')).toBe('Math is stupid');
    expect(sanitizeEpigraphQuote("  ''Incentives matter.''  ")).toBe('Incentives matter.');
    expect(sanitizeEpigraphQuote('‘“Supply creates its own demand”’')).toBe(
      'Supply creates its own demand'
    );
    expect(sanitizeEpigraphQuote('""')).toBeNull();
    expect(sanitizeEpigraphQuote(null)).toBeNull();
  });
});
