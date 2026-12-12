import * as React from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getSessionUser } from '@/lib/supabase/user-context';
import {
  RECEIPT_LIST_COLUMNS,
  normalizeReceiptListRows,
} from '@/lib/supabase/receipts-loader';
import { DashboardClient } from '@/components/dashboard/dashboard-client';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import { listSampleFiles } from '@/lib/demo';
import { withPerfLog } from '@/lib/perf';
import { Skeleton } from '@/components/ui/skeleton';
import type { Receipt } from '@/types/database';

export const dynamic = 'force-dynamic';

function DashboardLoadingSkeleton() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-7 w-56" />
          <Skeleton className="h-4 w-72" />
        </div>
        <Skeleton className="h-10 w-36" />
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

async function DashboardDataSection({ userId }: { userId: string }) {
  const { rows, evaluation, samples, initialError } = await withPerfLog(
    'dashboard.total',
    async () => {
      const supabase = await createClient();

      const [receiptsRes, policiesRes, loadedSamples] = await Promise.all([
        withPerfLog('dashboard.receipts', async () =>
          supabase
            .from('receipts')
            .select(RECEIPT_LIST_COLUMNS)
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
        ),
        withPerfLog('dashboard.policies', () =>
          loadUserPolicies(supabase, userId)
        ),
        withPerfLog('dashboard.samples', () => listSampleFiles()),
      ]);

      const normalizedRows = normalizeReceiptListRows(
        receiptsRes.data as Array<Omit<Receipt, 'raw_extraction'>> | null
      );
      const policyEval = await withPerfLog('dashboard.evaluatePolicies', () =>
        evaluateUserPolicies(supabase, normalizedRows, policiesRes.policies)
      );

      return {
        rows: normalizedRows,
        evaluation: policyEval,
        samples: loadedSamples,
        initialError: receiptsRes.error?.message || policiesRes.error || null,
        policies: policiesRes.policies,
      };
    }
  );

  const syncKey = `${rows
    .map((r) => `${r.id}:${r.status}:${r.converted_amount ?? ''}:${r.updated_at}`)
    .join('|')}#${evaluation.totalPolicies}:${evaluation.activePolicies}`;

  return (
    <DashboardClient
      key={syncKey}
      initialReceipts={rows}
      initialPolicyEvaluation={evaluation}
      samples={samples}
      initialError={initialError}
    />
  );
}

export default async function DashboardPage() {
  const user = await withPerfLog('dashboard.getSessionUser', () =>
    getSessionUser()
  );

  if (!user) {
    redirect('/login');
  }

  return (
    <React.Suspense fallback={<DashboardLoadingSkeleton />}>
      <DashboardDataSection userId={user.id} />
    </React.Suspense>
  );
}
