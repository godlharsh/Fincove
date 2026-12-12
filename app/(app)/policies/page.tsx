import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getSessionUser } from '@/lib/supabase/user-context';
import {
  RECEIPT_LIST_COLUMNS,
  normalizeReceiptListRows,
} from '@/lib/supabase/receipts-loader';
import { PoliciesClient } from '@/components/policies/policies-client';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import type { Receipt } from '@/types/database';

export const dynamic = 'force-dynamic';

export default async function PoliciesPage() {
  const user = await getSessionUser();

  if (!user) {
    redirect('/login');
  }

  const supabase = await createClient();
  const [policiesRes, receiptsRes] = await Promise.all([
    loadUserPolicies(supabase, user.id),
    supabase
      .from('receipts')
      .select(RECEIPT_LIST_COLUMNS)
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
  ]);

  const receipts = normalizeReceiptListRows(
    receiptsRes.data as Array<Omit<Receipt, 'raw_extraction'>> | null
  );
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
