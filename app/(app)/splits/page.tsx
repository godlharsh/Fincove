import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getAuthenticatedUserContext } from '@/lib/supabase/user-context';
import { loadUserSplitsWorkspace } from '@/lib/splits';
import { SplitsClient } from '@/components/splits/splits-client';

export const dynamic = 'force-dynamic';

export default async function SplitsPage() {
  const ctx = await getAuthenticatedUserContext();
  if (!ctx) {
    redirect('/login');
  }

  const supabase = await createClient();
  const targetCurrency = (
    ctx.settings.default_currency || 'INR'
  )
    .trim()
    .toUpperCase();

  const { data, error } = await loadUserSplitsWorkspace(
    supabase,
    ctx.user.id,
    targetCurrency,
    { autoEnsureSelfName: ctx.settings.display_name || 'Me' }
  );

  const fallbackData = data ?? {
    members: [],
    splits: [],
    receipts: [],
    targetCurrency,
    computation: {
      balances: [],
      transfers: [],
      activeSplitCount: 0,
      needsAttentionCount: 0,
      includedReceiptIds: [],
      targetCurrency,
    },
  };

  const syncKey = `${fallbackData.splits
    .map((s) => `${s.id}:${s.updated_at}:${s.needs_attention}`)
    .join('|')}#${fallbackData.members.length}#${targetCurrency}`;

  return (
    <SplitsClient
      key={syncKey}
      initialData={fallbackData}
      initialError={error}
    />
  );
}
