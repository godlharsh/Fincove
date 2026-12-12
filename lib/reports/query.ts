import type { SupabaseClient } from '@supabase/supabase-js';
import type { Receipt } from '@/types/database';
import type { AnalyticsFilters, DateRangeKey } from '@/types';
import { dateRangeSchema, isoDateSchema } from '@/lib/validation';
import {
  evaluateUserPolicies,
  loadUserPolicies,
  type PolicyViolation,
  type ReceiptPolicySummary,
} from '@/lib/policies';
import {
  loadUserSplitsWorkspace,
  type BalancesComputation,
} from '@/lib/splits';
import {
  RECEIPT_LIST_COLUMNS,
  normalizeReceiptListRows,
} from '@/lib/supabase/receipts-loader';

export async function loadReportContext(
  supabase: SupabaseClient,
  userId: string,
  url: URL
): Promise<{
  receipts: Receipt[];
  filters: AnalyticsFilters;
  policyByReceiptId: Record<string, ReceiptPolicySummary>;
  policyViolations: PolicyViolation[];
  splitComputation: BalancesComputation | null;
  error: string | null;
}> {
  const rawRange = url.searchParams.get('range');
  const parsedRange = dateRangeSchema.safeParse(rawRange);
  const rangeKey: DateRangeKey = parsedRange.success ? parsedRange.data : 'all';

  const rawFrom = url.searchParams.get('from');
  const rawTo = url.searchParams.get('to');
  const parsedFrom = isoDateSchema.safeParse(rawFrom);
  const parsedTo = isoDateSchema.safeParse(rawTo);
  const category = url.searchParams.get('category')?.trim() || null;

  const [settingsResult, receiptsResult, policiesResult] = await Promise.all([
    supabase
      .from('user_settings')
      .select('default_currency')
      .eq('user_id', userId)
      .maybeSingle(),
    supabase
      .from('receipts')
      .select(RECEIPT_LIST_COLUMNS)
      .eq('user_id', userId)
      .order('receipt_date', { ascending: false, nullsFirst: false }),
    loadUserPolicies(supabase, userId),
  ]);

  if (receiptsResult.error || policiesResult.error) {
    return {
      receipts: [],
      filters: { dateRange: { key: rangeKey }, targetCurrency: 'INR', category },
      policyByReceiptId: {},
      policyViolations: [],
      splitComputation: null,
      error:
        receiptsResult.error?.message ||
        policiesResult.error ||
        'Failed to load report data.',
    };
  }

  const targetCurrency = (
    settingsResult.data?.default_currency || 'INR'
  )
    .trim()
    .toUpperCase();

  const filters: AnalyticsFilters = {
    dateRange: {
      key: rangeKey,
      from: rangeKey === 'custom' && parsedFrom.success ? parsedFrom.data : null,
      to: rangeKey === 'custom' && parsedTo.success ? parsedTo.data : null,
    },
    targetCurrency,
    category,
  };

  const receipts = normalizeReceiptListRows(
    receiptsResult.data as Array<Omit<Receipt, 'raw_extraction'>> | null
  );
  const [policyEval, splitsRes] = await Promise.all([
    evaluateUserPolicies(supabase, receipts, policiesResult.policies),
    loadUserSplitsWorkspace(supabase, userId, targetCurrency, {
      preloadedReceipts: receipts,
    }),
  ]);

  return {
    receipts,
    filters,
    policyByReceiptId: policyEval.byReceiptId,
    policyViolations: policyEval.violations,
    splitComputation: splitsRes.data?.computation ?? null,
    error: null,
  };
}
