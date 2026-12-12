import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ReceiptsClient } from '@/components/receipts/receipts-client';
import { loadUserReceiptsWithDetails } from '@/lib/supabase/receipts-loader';

export const dynamic = 'force-dynamic';

export default async function ReceiptsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { receipts, error } = await loadUserReceiptsWithDetails(supabase, user.id);
  const syncKey = receipts
    .map((r) => `${r.id}:${r.status}:${r.converted_amount ?? ''}:${r.updated_at}`)
    .join('|');

  return (
    <ReceiptsClient
      key={syncKey}
      initialReceipts={receipts}
      initialError={error}
    />
  );
}
