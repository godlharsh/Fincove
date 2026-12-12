import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { UploadClient } from '@/components/upload/upload-client';
import { listSampleFiles } from '@/lib/demo';

export const dynamic = 'force-dynamic';

export default async function UploadPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const [{ count }, samples] = await Promise.all([
    supabase
      .from('receipts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id),
    listSampleFiles(),
  ]);

  return (
    <UploadClient
      samples={samples}
      hasExistingReceipts={(count ?? 0) > 0}
    />
  );
}
