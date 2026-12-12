import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { AnalyticsClient } from '@/components/analytics/analytics-client';
import type { Receipt } from '@/types/database';

export const dynamic = 'force-dynamic';

export default async function AnalyticsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { data, error } = await supabase
    .from('receipts')
    .select('*')
    .eq('user_id', user.id)
    .order('receipt_date', { ascending: false, nullsFirst: false });

  const rows = (data ?? []) as Receipt[];
  const syncKey = rows
    .map((r) => `${r.id}:${r.status}:${r.converted_amount ?? ''}:${r.updated_at}`)
    .join('|');

  return (
    <AnalyticsClient
      key={syncKey}
      initialReceipts={rows}
      initialError={error ? error.message : null}
    />
  );
}
