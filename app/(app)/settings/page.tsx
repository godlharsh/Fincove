import { redirect } from 'next/navigation';
import { getAuthenticatedUserContext } from '@/lib/supabase/user-context';
import { SettingsClient } from '@/components/settings/settings-client';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const ctx = await getAuthenticatedUserContext();
  if (!ctx) {
    redirect('/login');
  }

  return (
    <SettingsClient
      key={ctx.settings.default_currency}
      initialCurrency={ctx.settings.default_currency || 'INR'}
    />
  );
}
