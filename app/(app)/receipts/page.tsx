import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ReceiptsClient } from '@/components/receipts/receipts-client';
import type { Receipt } from '@/types/database';
import type { ReceiptWithUrl } from '@/types';

export const dynamic = 'force-dynamic';

export default async function ReceiptsPage() {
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
    .order('created_at', { ascending: false });

  if (error) {
    return <ReceiptsClient initialReceipts={[]} initialError={error.message} />;
  }

  const rows = (data ?? []) as Receipt[];
  let receipts: ReceiptWithUrl[] = [];

  if (rows.length > 0) {
    const { data: signedData } = await supabase.storage
      .from('receipts')
      .createSignedUrls(
        rows.map((r) => r.file_path),
        3600
      );

    const signedByPath = new Map<string, string | null>();
    if (signedData) {
      for (const entry of signedData) {
        if (entry.path) {
          signedByPath.set(entry.path, entry.signedUrl ?? null);
        }
      }
    }

    receipts = rows.map((row) => ({
      ...row,
      signedUrl: signedByPath.get(row.file_path) ?? null,
    }));
  }

  return <ReceiptsClient initialReceipts={receipts} initialError={null} />;
}
