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

  return <ReceiptsClient initialReceipts={receipts} initialError={error} />;
}
