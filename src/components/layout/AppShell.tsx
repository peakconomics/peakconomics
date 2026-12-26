'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { ConfigNotice } from '@/components/ui/Primitives';

const ALWAYS_PUBLIC_PATHS = new Set(['/privacy', '/terms', '/about']);

/** Shows a configuration notice instead of app pages when Supabase env vars are missing, while keeping static legal pages always accessible. */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { configured } = useAuth();
  if (ALWAYS_PUBLIC_PATHS.has(pathname)) return <>{children}</>;
  if (!configured) return <ConfigNotice />;
  return <>{children}</>;
}
