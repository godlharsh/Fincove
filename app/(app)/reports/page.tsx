import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getAuthenticatedUserContext } from '@/lib/supabase/user-context';
import { ReportsClient } from '@/components/reports/reports-client';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import { loadUserSplitsWorkspace } from '@/lib/splits';
import type { Receipt } from '@/types/database';

export const dynamic = 'force-dynamic';

export default async function ReportsPage() {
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
    supabase
      .from('receipts')
      .select('*')
      .eq('user_id', ctx.user.id)
      .order('receipt_date', { ascending: false, nullsFirst: false }),
    loadUserPolicies(supabase, ctx.user.id),
    loadUserSplitsWorkspace(supabase, ctx.user.id, targetCurrency),
  ]);

  const rows = (receiptsRes.data ?? []) as Receipt[];
  const evaluation = await evaluateUserPolicies(
    supabase,
    rows,
    policiesRes.policies
  );

  const hasSplits = (splitsRes.data?.computation.activeSplitCount ?? 0) > 0;
  const syncKey = `${rows
    .map((r) => `${r.id}:${r.status}:${r.converted_amount ?? ''}:${r.updated_at}`)
    .join('|')}#${policiesRes.policies.map((p) => `${p.id}:${p.is_active}:${p.updated_at}`).join('|')}#${splitsRes.data?.computation.activeSplitCount ?? 0}`;

  return (
    <ReportsClient
      key={syncKey}
      initialReceipts={rows}
      initialPolicyByReceiptId={evaluation.byReceiptId}
      hasSplits={hasSplits}
      initialError={
        receiptsRes.error?.message || policiesRes.error || splitsRes.error || null
      }
    />
  );
}
