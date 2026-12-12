import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getSessionUser } from '@/lib/supabase/user-context';
import { UploadClient } from '@/components/upload/upload-client';
import { listSampleFiles } from '@/lib/demo';

export const dynamic = 'force-dynamic';

export default async function UploadPage() {
  const user = await getSessionUser();

  if (!user) {
    redirect('/login');
  }

  const supabase = await createClient();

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
