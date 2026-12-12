import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ReportsClient } from '@/components/reports/reports-client';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import type { Receipt } from '@/types/database';

export const dynamic = 'force-dynamic';

export default async function ReportsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const [receiptsRes, policiesRes] = await Promise.all([
    supabase
      .from('receipts')
      .select('*')
      .eq('user_id', user.id)
      .order('receipt_date', { ascending: false, nullsFirst: false }),
    loadUserPolicies(supabase, user.id),
  ]);

  const rows = (receiptsRes.data ?? []) as Receipt[];
  const evaluation = await evaluateUserPolicies(
    supabase,
    rows,
    policiesRes.policies
  );

  const syncKey = `${rows
    .map((r) => `${r.id}:${r.status}:${r.converted_amount ?? ''}:${r.updated_at}`)
    .join('|')}#${policiesRes.policies.map((p) => `${p.id}:${p.is_active}:${p.updated_at}`).join('|')}`;

  return (
    <ReportsClient
      key={syncKey}
      initialReceipts={rows}
      initialPolicyByReceiptId={evaluation.byReceiptId}
      initialError={receiptsRes.error?.message || policiesRes.error || null}
    />
  );
}
