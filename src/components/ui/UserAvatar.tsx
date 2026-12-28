'use client';

import React, { useEffect, useState } from 'react';
import { getHighResAvatarUrl } from '@/lib/avatar-utils';

interface UserAvatarProps {
  src?: string | null;
  name?: string | null;
  handle?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  onDarkNav?: boolean;
  /** Optional profile editorial ink ring color (strictly scoped to profile avatar ring). */
  ringColor?: string;
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'h-6 w-6 text-[11px]',
  sm: 'h-7 w-7 text-xs',
  md: 'h-9 w-9 text-sm',
  lg: 'h-14 w-14 text-lg',
  xl: 'h-24 w-24 text-2xl',
};

export function getInitials(name?: string | null, handle?: string | null): string {
  const raw = (name && name.trim()) || (handle && handle.trim()) || '?';
  const parts = raw.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return raw.slice(0, 2).toUpperCase();
}

export function UserAvatar({
  src,
  name,
  handle,
  size = 'sm',
  className = '',
  onDarkNav = false,
  ringColor,
}: UserAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const resolvedSrc = getHighResAvatarUrl(src);

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedSrc]);

  const sizeClass = SIZE_CLASSES[size];
  const borderClass = onDarkNav ? 'border-white/25' : 'border-line-strong';
  const ringStyle = ringColor ? { borderColor: ringColor, borderWidth: '2px' } : undefined;

  if (resolvedSrc && !imgFailed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={resolvedSrc}
        alt={name || handle || 'User avatar'}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        style={ringStyle}
        className={`${sizeClass} shrink-0 rounded-full border ${borderClass} object-cover ${className}`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      style={ringStyle}
      className={`${sizeClass} inline-flex shrink-0 select-none items-center justify-center rounded-full border font-serif font-bold ${
        onDarkNav
          ? 'border-gold/40 bg-black/25 text-[#F3F1EA]'
          : 'border-line-strong bg-panel-alt text-gold'
      } ${className}`}
    >
      {getInitials(name, handle)}
    </span>
  );
}
