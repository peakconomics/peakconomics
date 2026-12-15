'use client';

import React from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { ConfigNotice } from '@/components/ui/Primitives';

/** Shows a configuration notice instead of any page when Supabase env vars are missing. */
export function AppShell({ children }: { children: React.ReactNode }) {
  const { configured } = useAuth();
  if (!configured) return <ConfigNotice />;
  return <>{children}</>;
}
