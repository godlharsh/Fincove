import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { DashboardClient } from '@/components/dashboard/dashboard-client';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import { listSampleFiles } from '@/lib/demo';
import type { Receipt } from '@/types/database';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const [receiptsRes, policiesRes, samples] = await Promise.all([
    supabase
      .from('receipts')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
    loadUserPolicies(supabase, user.id),
    listSampleFiles(),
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
    <DashboardClient
      key={syncKey}
      initialReceipts={rows}
      initialPolicyEvaluation={evaluation}
      samples={samples}
      initialError={
        receiptsRes.error?.message || policiesRes.error || null
      }
    />
  );
}
