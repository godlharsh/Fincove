import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { loadUserReceiptsWithDetails } from '@/lib/supabase/receipts-loader';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import { ReviewQueueClient } from '@/components/review/review-queue-client';

export const dynamic = 'force-dynamic';

export default async function ReviewQueuePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const [receiptsRes, policiesRes] = await Promise.all([
    loadUserReceiptsWithDetails(supabase, user.id),
    loadUserPolicies(supabase, user.id),
  ]);

  const queueReceipts = receiptsRes.receipts.filter(
    (r) => r.status === 'needs_review'
  );
  const evaluation = await evaluateUserPolicies(
    supabase,
    queueReceipts,
    policiesRes.policies
  );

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
