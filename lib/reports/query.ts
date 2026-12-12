import type { SupabaseClient } from '@supabase/supabase-js';
import type { Receipt } from '@/types/database';
import type { AnalyticsFilters, DateRangeKey } from '@/types';
import { dateRangeSchema, isoDateSchema } from '@/lib/validation';

export async function loadReportContext(
  supabase: SupabaseClient,
  userId: string,
  url: URL
): Promise<{
  receipts: Receipt[];
  filters: AnalyticsFilters;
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

  const [settingsResult, receiptsResult] = await Promise.all([
    supabase
      .from('user_settings')
      .select('default_currency')
      .eq('user_id', userId)
      .maybeSingle(),
    supabase
      .from('receipts')
      .select('*')
      .eq('user_id', userId)
      .order('receipt_date', { ascending: false, nullsFirst: false }),
  ]);

  if (receiptsResult.error) {
    return {
      receipts: [],
      filters: { dateRange: { key: rangeKey }, targetCurrency: 'INR', category },
      error: receiptsResult.error.message,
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

  return {
    receipts: (receiptsResult.data ?? []) as Receipt[],
    filters,
    error: null,
  };
}
