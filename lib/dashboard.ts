import type { Receipt } from '@/types/database';
import type {
  CategoryBreakdown,
  DashboardMetrics,
  DateRangeFilter,
  TimeGranularity,
  TimeSeriesBucket,
} from '@/types';
import {
  getSpendingSummary,
  spendingByCategory,
  spendingOverTime,
} from '@/lib/analytics';

export interface DashboardComputedMetrics extends Omit<
  DashboardMetrics,
  'spendingOverTime' | 'spendingByCategory'
> {
  spendingOverTime: TimeSeriesBucket[];
  spendingByCategory: CategoryBreakdown[];
  granularity: TimeGranularity;
  excludedTotalCount: number;
}

export function buildDashboardMetrics(
  receipts: Receipt[],
  defaultCurrency: string,
  dateRange: DateRangeFilter = { key: 'all' }
): DashboardComputedMetrics {
  const targetCurrency = (defaultCurrency || 'INR').trim().toUpperCase();
  const filters = { dateRange, targetCurrency };

  const summary = getSpendingSummary(receipts, filters);
  const timeSeries = spendingOverTime(receipts, filters);
  const categories = spendingByCategory(receipts, filters);

  const awaitingReviewCount = receipts.filter(
    (r) => r.status === 'needs_review'
  ).length;

  const receiptsProcessedCount = receipts.filter(
    (r) => r.status === 'confirmed' || r.status === 'needs_review'
  ).length;

  const hashCounts = new Map<string, number>();
  for (const r of receipts) {
    hashCounts.set(r.file_hash, (hashCounts.get(r.file_hash) ?? 0) + 1);
  }

  const possibleDuplicatesCount = receipts.filter(
    (r) =>
      r.duplicate_of !== null ||
      (hashCounts.get(r.file_hash) ?? 0) > 1 ||
      (Array.isArray(r.validation_flags) &&
        r.validation_flags.some((flag) => flag.code === 'POSSIBLE_DUPLICATE'))
  ).length;

  return {
    confirmedSpend: summary.receiptCount > 0 ? summary.totalConverted : null,
    confirmedCount: summary.receiptCount,
    awaitingReviewCount: summary.excluded.awaitingReviewCount,
    unconvertedConfirmedCount: summary.excluded.conversionFailedCount,
    excludedTotalCount: summary.excluded.totalExcluded,
    currency: targetCurrency,
    receiptsCount: receipts.length,
    receiptsProcessedCount,
    needsReviewCount: awaitingReviewCount,
    possibleDuplicatesCount,
    policyAlertsCount: 0,
    spendingOverTime: timeSeries.buckets,
    spendingByCategory: categories,
    granularity: timeSeries.granularity,
    recentReceipts: receipts.slice(0, 6),
  };
}
