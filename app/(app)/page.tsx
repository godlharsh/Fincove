import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { DashboardClient } from '@/components/dashboard/dashboard-client';
import { dateRangeSchema } from '@/lib/validation';
import { getDateRangeCutoff } from '@/lib/dashboard';
import type { Receipt } from '@/types/database';

export const dynamic = 'force-dynamic';

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const params = await searchParams;
  const parsedRange = dateRangeSchema.safeParse(params?.range);
  const range = parsedRange.success ? parsedRange.data : '30d';
  const cutoff = getDateRangeCutoff(range);

  let query = supabase
    .from('receipts')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false });

  if (cutoff) {
    query = query.gte('created_at', cutoff.toISOString());
  }

  const { data, error } = await query;
  const rows = (data ?? []) as Receipt[];
  const syncKey = rows
    .map((r) => `${r.id}:${r.status}:${r.converted_amount ?? ''}:${r.updated_at}`)
    .join('|');

  return (
    <DashboardClient
      key={syncKey}
      initialReceipts={rows}
      initialError={error ? error.message : null}
    />
  );
}
