import * as React from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getAppLayoutContext } from '@/lib/supabase/user-context';
import { ReceiptsClient } from '@/components/receipts/receipts-client';
import { loadUserReceiptsWithDetails } from '@/lib/supabase/receipts-loader';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import { loadUserSplitsWorkspace } from '@/lib/splits';
import { withPerfLog } from '@/lib/perf';
import { Skeleton } from '@/components/ui/skeleton';

export const dynamic = 'force-dynamic';

function ReceiptsLoadingSkeleton() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-4 w-64" />
        </div>
        <Skeleton className="h-10 w-36" />
      </div>
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-80 w-full" />
    </div>
  );
}

async function ReceiptsDataSection({
  userId,
  targetCurrency,
}: {
  userId: string;
  targetCurrency: string;
}) {
  const { receiptsRes, policiesRes, evaluation, splitsRes } = await withPerfLog(
    'receipts.total',
    async () => {
      const supabase = await createClient();

      const [loadedReceipts, loadedPolicies] = await Promise.all([
        withPerfLog('receipts.loadDetails', () =>
          loadUserReceiptsWithDetails(supabase, userId)
        ),
        withPerfLog('receipts.loadPolicies', () =>
          loadUserPolicies(supabase, userId)
        ),
      ]);

      const [policyEval, loadedSplits] = await Promise.all([
        withPerfLog('receipts.evaluatePolicies', () =>
          evaluateUserPolicies(
            supabase,
            loadedReceipts.receipts,
            loadedPolicies.policies
          )
        ),
        withPerfLog('receipts.loadSplits', () =>
          loadUserSplitsWorkspace(supabase, userId, targetCurrency, {
            preloadedReceipts: loadedReceipts.receipts,
          })
        ),
      ]);

      return {
        receiptsRes: loadedReceipts,
        policiesRes: loadedPolicies,
        evaluation: policyEval,
        splitsRes: loadedSplits,
      };
    }
  );

  const syncKey = `${receiptsRes.receipts
    .map((r) => `${r.id}:${r.status}:${r.converted_amount ?? ''}:${r.updated_at}`)
    .join('|')}#${policiesRes.policies.map((p) => `${p.id}:${p.is_active}:${p.updated_at}`).join('|')}#${splitsRes.data?.splits.map((s) => `${s.id}:${s.updated_at}:${s.needs_attention}`).join('|') ?? ''}`;

  return (
    <ReceiptsClient
      key={syncKey}
      initialReceipts={receiptsRes.receipts}
      initialPolicyByReceiptId={evaluation.byReceiptId}
      initialMembers={splitsRes.data?.members ?? []}
      initialSplits={splitsRes.data?.splits ?? []}
      initialError={receiptsRes.error || policiesRes.error || splitsRes.error}
    />
  );
}

export default async function ReceiptsPage() {
  const ctx = await withPerfLog('receipts.getAppLayoutContext', () =>
    getAppLayoutContext()
  );
  if (!ctx) {
    redirect('/login');
  }

  const targetCurrency = (
    ctx.settings.default_currency || 'INR'
  )
    .trim()
    .toUpperCase();

  return (
    <React.Suspense fallback={<ReceiptsLoadingSkeleton />}>
      <ReceiptsDataSection userId={ctx.user.id} targetCurrency={targetCurrency} />
    </React.Suspense>
  );
}
