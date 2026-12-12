import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getAuthenticatedUserContext } from '@/lib/supabase/user-context';
import { SettingsClient } from '@/components/settings/settings-client';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const ctx = await getAuthenticatedUserContext();
  if (!ctx) {
    redirect('/login');
  }

  const supabase = await createClient();
  const [totalRes, demoRes] = await Promise.all([
    supabase
      .from('receipts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', ctx.user.id),
    supabase
      .from('receipts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', ctx.user.id)
      .eq('is_demo', true),
  ]);

  const totalCount = totalRes.count ?? 0;
  const demoCount = demoRes.count ?? 0;

  return (
    <SettingsClient
      key={`${ctx.settings.default_currency}:${totalCount}:${demoCount}`}
      initialCurrency={ctx.settings.default_currency || 'INR'}
      initialTotalReceiptCount={totalCount}
      initialDemoCount={demoCount}
    />
  );
}
