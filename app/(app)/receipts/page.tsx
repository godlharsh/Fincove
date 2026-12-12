import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getAuthenticatedUserContext } from '@/lib/supabase/user-context';
import { ReceiptsClient } from '@/components/receipts/receipts-client';
import { loadUserReceiptsWithDetails } from '@/lib/supabase/receipts-loader';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import { loadUserSplitsWorkspace } from '@/lib/splits';

export const dynamic = 'force-dynamic';

export default async function ReceiptsPage() {
  const ctx = await getAuthenticatedUserContext();
  if (!ctx) {
    redirect('/login');
  }

  const supabase = await createClient();
  const targetCurrency = (
    ctx.settings.default_currency || 'INR'
  )
    .trim()
    .toUpperCase();

  const [receiptsRes, policiesRes, splitsRes] = await Promise.all([
    loadUserReceiptsWithDetails(supabase, ctx.user.id),
    loadUserPolicies(supabase, ctx.user.id),
    loadUserSplitsWorkspace(supabase, ctx.user.id, targetCurrency),
  ]);

  const evaluation = await evaluateUserPolicies(
    supabase,
    receiptsRes.receipts,
    policiesRes.policies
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
