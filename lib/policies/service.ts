import type { SupabaseClient } from '@supabase/supabase-js';
import type { Policy, Receipt } from '@/types/database';
import { createSupabaseFxCache, getRate } from '@/lib/fx';
import {
  evaluatePolicies,
  type WorkspacePolicyEvaluation,
} from './evaluate';

export async function loadUserPolicies(
  supabase: SupabaseClient,
  userId: string
): Promise<{ policies: Policy[]; error: string | null }> {
  const { data, error } = await supabase
    .from('policies')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) {
    return { policies: [], error: error.message };
  }

  return { policies: (data ?? []) as Policy[], error: null };
}

export async function evaluateUserPolicies(
  supabase: SupabaseClient,
  receipts: Receipt[],
  policies: Policy[]
): Promise<WorkspacePolicyEvaluation> {
  const cache = createSupabaseFxCache(supabase);

  return evaluatePolicies(receipts, policies, {
    resolveRate: ({ from, to, date }) =>
      getRate({
        from,
        to,
        date,
        cache,
      }),
  });
}
