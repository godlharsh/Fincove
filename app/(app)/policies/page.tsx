import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { PoliciesClient } from '@/components/policies/policies-client';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import type { Receipt } from '@/types/database';

export const dynamic = 'force-dynamic';

export default async function PoliciesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const [policiesRes, receiptsRes] = await Promise.all([
    loadUserPolicies(supabase, user.id),
    supabase
      .from('receipts')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
  ]);

  const receipts = (receiptsRes.data ?? []) as Receipt[];
  const evaluation = await evaluateUserPolicies(
    supabase,
    receipts,
    policiesRes.policies
  );

  const errorMessage = policiesRes.error || receiptsRes.error?.message || null;
  const syncKey = `${policiesRes.policies
    .map((p) => `${p.id}:${p.is_active}:${p.updated_at}`)
    .join('|')}#${receipts.length}`;

  return (
    <PoliciesClient
      key={syncKey}
      initialPolicies={policiesRes.policies}
      initialReceipts={receipts}
      initialEvaluation={evaluation}
      initialError={errorMessage}
    />
  );
}
