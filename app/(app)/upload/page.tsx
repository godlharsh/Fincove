import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getSessionUser } from '@/lib/supabase/user-context';
import {
  RECEIPT_LIST_COLUMNS,
  normalizeReceiptListRows,
} from '@/lib/supabase/receipts-loader';
import { UploadClient } from '@/components/upload/upload-client';
import { listSampleFiles } from '@/lib/demo';
import type { Receipt } from '@/types/database';

export const dynamic = 'force-dynamic';

export default async function UploadPage() {
  const user = await getSessionUser();

  if (!user) {
    redirect('/login');
  }

  const supabase = await createClient();

  const [{ count }, { data: pendingRows }, samples] = await Promise.all([
    supabase
      .from('receipts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id),
    supabase
      .from('receipts')
      .select(RECEIPT_LIST_COLUMNS)
      .eq('user_id', user.id)
      .in('status', ['uploaded', 'processing'])
      .order('created_at', { ascending: false })
      .limit(25),
    listSampleFiles(),
  ]);

  const initialPendingReceipts = normalizeReceiptListRows(
    pendingRows as Array<Omit<Receipt, 'raw_extraction'>> | null
  );

  return (
    <UploadClient
      samples={samples}
      hasExistingReceipts={(count ?? 0) > 0}
      initialPendingReceipts={initialPendingReceipts}
    />
  );
}
