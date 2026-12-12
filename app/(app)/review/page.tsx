import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { loadUserReceiptsWithDetails } from '@/lib/supabase/receipts-loader';
import { ReviewQueueClient } from '@/components/review/review-queue-client';

export const dynamic = 'force-dynamic';

export default async function ReviewQueuePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { receipts, error } = await loadUserReceiptsWithDetails(supabase, user.id);
  const queueReceipts = receipts.filter((r) => r.status === 'needs_review');
  const syncKey = queueReceipts
    .map((r) => `${r.id}:${r.status}:${r.converted_amount ?? ''}:${r.updated_at}`)
    .join('|');

  return (
    <ReviewQueueClient
      key={syncKey}
      initialReceipts={queueReceipts}
      initialError={error}
    />
  );
}
