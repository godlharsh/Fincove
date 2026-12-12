import * as React from 'react';
import { redirect } from 'next/navigation';
import { AppShell } from '@/components/layout/app-shell';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { getAuthenticatedUserContext } from '@/lib/supabase/user-context';
import { createClient } from '@/lib/supabase/server';
import { Skeleton } from '@/components/ui/skeleton';

export const dynamic = 'force-dynamic';

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!isSupabaseConfigured()) {
    redirect('/login?error=config');
  }

  const ctx = await getAuthenticatedUserContext();
  if (!ctx) {
    redirect('/login');
  }

  const supabase = await createClient();
  const { count } = await supabase
    .from('receipts')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', ctx.user.id)
    .eq('status', 'needs_review');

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
        needsReviewCount={count ?? 0}
      >
        {children}
      </AppShell>
    </React.Suspense>
  );
}
