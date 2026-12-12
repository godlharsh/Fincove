import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getSessionUser } from '@/lib/supabase/user-context';
import { loadUserReceiptsWithDetails } from '@/lib/supabase/receipts-loader';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import { ReviewQueueClient } from '@/components/review/review-queue-client';
import { withPerfLog } from '@/lib/perf';

export const dynamic = 'force-dynamic';

export default async function ReviewQueuePage() {
  const user = await withPerfLog('reviewQueue.getSessionUser', () =>
    getSessionUser()
  );

  if (!user) {
    redirect('/login');
  }

  const { receiptsRes, policiesRes, evaluation } = await withPerfLog(
    'reviewQueue.total',
    async () => {
      const supabase = await createClient();
      const [loadedReceipts, loadedPolicies] = await Promise.all([
        withPerfLog('reviewQueue.loadDetails', () =>
          loadUserReceiptsWithDetails(supabase, user.id, {
            statusFilter: 'needs_review',
          })
        ),
        withPerfLog('reviewQueue.loadPolicies', () =>
          loadUserPolicies(supabase, user.id)
        ),
      ]);

      const policyEval = await withPerfLog('reviewQueue.evaluatePolicies', () =>
        evaluateUserPolicies(
          supabase,
          loadedReceipts.receipts,
          loadedPolicies.policies
        )
      );

      return {
        receiptsRes: loadedReceipts,
        policiesRes: loadedPolicies,
        evaluation: policyEval,
      };
    }
  );

  const queueReceipts = receiptsRes.receipts;

  const syncKey = `${queueReceipts
    .map((r) => `${r.id}:${r.status}:${r.converted_amount ?? ''}:${r.updated_at}`)
    .join('|')}#${policiesRes.policies.map((p) => `${p.id}:${p.is_active}:${p.updated_at}`).join('|')}`;

  return (
    <ReviewQueueClient
      key={syncKey}
      initialReceipts={queueReceipts}
      initialPolicyByReceiptId={evaluation.byReceiptId}
      initialError={receiptsRes.error || policiesRes.error}
    />
  );
}
