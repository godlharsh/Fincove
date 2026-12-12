import * as React from 'react';
import { redirect } from 'next/navigation';
import { AppShell } from '@/components/layout/app-shell';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { getAppLayoutContext } from '@/lib/supabase/user-context';
import { Skeleton } from '@/components/ui/skeleton';
import { withPerfLog } from '@/lib/perf';

export const dynamic = 'force-dynamic';

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!isSupabaseConfigured()) {
    redirect('/login?error=config');
  }

  const ctx = await withPerfLog('layout.total', () => getAppLayoutContext());
  if (!ctx) {
    redirect('/login');
  }

  return (
    <React.Suspense
      fallback={
        <div className="min-h-screen bg-[var(--color-bg)] p-6">
          <Skeleton className="h-12 w-full mb-6" />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </div>
        </div>
      }
    >
      <AppShell
        displayName={ctx.settings.display_name || 'User'}
        email={ctx.user.email || ''}
        defaultCurrency={ctx.settings.default_currency || 'INR'}
        needsReviewCount={ctx.needsReviewCount}
      >
        {children}
      </AppShell>
    </React.Suspense>
  );
}
