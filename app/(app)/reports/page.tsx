import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getAppLayoutContext } from '@/lib/supabase/user-context';
import {
  RECEIPT_LIST_COLUMNS,
  normalizeReceiptListRows,
} from '@/lib/supabase/receipts-loader';
import { ReportsClient } from '@/components/reports/reports-client';
import { evaluateUserPolicies, loadUserPolicies } from '@/lib/policies';
import { loadUserSplitsWorkspace } from '@/lib/splits';
import type { Receipt } from '@/types/database';

export const dynamic = 'force-dynamic';

export default async function ReportsPage() {
  const ctx = await getAppLayoutContext();
  if (!ctx) {
    redirect('/login');
  }

  const supabase = await createClient();
  const targetCurrency = (
    ctx.settings.default_currency || 'INR'
  )
    .trim()
    .toUpperCase();

  const [receiptsRes, policiesRes] = await Promise.all([
    supabase
      .from('receipts')
      .select(RECEIPT_LIST_COLUMNS)
      .eq('user_id', ctx.user.id)
      .order('receipt_date', { ascending: false, nullsFirst: false }),
    loadUserPolicies(supabase, ctx.user.id),
  ]);

  const rows = normalizeReceiptListRows(
    receiptsRes.data as Array<Omit<Receipt, 'raw_extraction'>> | null
  );
  const [evaluation, splitsRes] = await Promise.all([
    evaluateUserPolicies(supabase, rows, policiesRes.policies),
    loadUserSplitsWorkspace(supabase, ctx.user.id, targetCurrency, {
      preloadedReceipts: rows,
    }),
  ]);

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
