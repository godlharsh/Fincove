import * as React from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getSessionUser } from '@/lib/supabase/user-context';
import {
  RECEIPT_LIST_COLUMNS,
  normalizeReceiptListRows,
} from '@/lib/supabase/receipts-loader';
import { AnalyticsClient } from '@/components/analytics/analytics-client';
import { withPerfLog } from '@/lib/perf';
import { Skeleton } from '@/components/ui/skeleton';
import type { Receipt } from '@/types/database';

export const dynamic = 'force-dynamic';

function AnalyticsLoadingSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-72" />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Skeleton className="h-32" />
        <Skeleton className="h-32" />
        <Skeleton className="h-32" />
        <Skeleton className="h-32" />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Skeleton className="h-72 lg:col-span-7" />
        <Skeleton className="h-72 lg:col-span-5" />
      </div>
    </div>
  );
}

async function AnalyticsDataSection({ userId }: { userId: string }) {
  const { data, error } = await withPerfLog('analytics.total', async () => {
    const supabase = await createClient();
    return withPerfLog('analytics.receipts', async () =>
      supabase
        .from('receipts')
        .select(RECEIPT_LIST_COLUMNS)
        .eq('user_id', userId)
        .order('receipt_date', { ascending: false, nullsFirst: false })
    );
  });

  const rows = normalizeReceiptListRows(
    data as Array<Omit<Receipt, 'raw_extraction'>> | null
  );
  const syncKey = rows
    .map((r) => `${r.id}:${r.status}:${r.converted_amount ?? ''}:${r.updated_at}`)
    .join('|');

  return (
    <AnalyticsClient
      key={syncKey}
      initialReceipts={rows}
      initialError={error ? error.message : null}
    />
  );
}

export default async function AnalyticsPage() {
  const user = await withPerfLog('analytics.getSessionUser', () =>
    getSessionUser()
  );

  if (!user) {
    redirect('/login');
  }

  return (
    <React.Suspense fallback={<AnalyticsLoadingSkeleton />}>
      <AnalyticsDataSection userId={user.id} />
    </React.Suspense>
  );
}
