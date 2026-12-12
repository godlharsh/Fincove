import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ReceiptsClient } from '@/components/receipts/receipts-client';
import { loadUserReceiptsWithDetails } from '@/lib/supabase/receipts-loader';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';

export const dynamic = 'force-dynamic';

export default async function ReceiptsPage() {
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

  const evaluation = await evaluateUserPolicies(
    supabase,
    receiptsRes.receipts,
    policiesRes.policies
  );

  const syncKey = `${receiptsRes.receipts
    .map((r) => `${r.id}:${r.status}:${r.converted_amount ?? ''}:${r.updated_at}`)
    .join('|')}#${policiesRes.policies.map((p) => `${p.id}:${p.is_active}:${p.updated_at}`).join('|')}`;

  return (
    <ReceiptsClient
      key={syncKey}
      initialReceipts={receiptsRes.receipts}
      initialPolicyByReceiptId={evaluation.byReceiptId}
      initialError={receiptsRes.error || policiesRes.error}
    />
  );
}
