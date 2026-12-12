import { subDays } from 'date-fns';
import type { Receipt } from '@/types/database';
import type { DashboardMetrics, DateRangeKey } from '@/types';

export function getDateRangeCutoff(
  range: DateRangeKey,
  now: Date = new Date()
): Date | null {
  switch (range) {
    case '7d':
      return subDays(now, 7);
    case '30d':
      return subDays(now, 30);
    case '90d':
      return subDays(now, 90);
    case 'all':
      return null;
  }
}

export function buildDashboardMetrics(
  receipts: Receipt[],
  defaultCurrency: string
): DashboardMetrics {
  const targetCurrency = (defaultCurrency || 'INR').trim().toUpperCase();

  const confirmedReceipts = receipts.filter((r) => r.status === 'confirmed');
  const awaitingReviewCount = receipts.filter(
    (r) => r.status === 'needs_review'
  ).length;

  let confirmedSpendSum = 0;
  let convertedConfirmedCount = 0;
  let unconvertedConfirmedCount = 0;

  for (const r of confirmedReceipts) {
    const matchesTarget =
      !r.target_currency ||
      r.target_currency.trim().toUpperCase() === targetCurrency;

    if (
      matchesTarget &&
      r.converted_amount !== null &&
      r.converted_amount !== undefined &&
      Number.isFinite(Number(r.converted_amount))
    ) {
      confirmedSpendSum += Number(r.converted_amount);
      convertedConfirmedCount += 1;
    } else {
      unconvertedConfirmedCount += 1;
    }
  }

  const confirmedSpend =
    convertedConfirmedCount > 0 ? Number(confirmedSpendSum.toFixed(2)) : null;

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

  // Charts remain honest empty states until Phase 4
  return {
    confirmedSpend,
    confirmedCount: confirmedReceipts.length,
    awaitingReviewCount,
    unconvertedConfirmedCount,
    currency: targetCurrency,
    receiptsCount: receipts.length,
    receiptsProcessedCount,
    needsReviewCount: awaitingReviewCount,
    possibleDuplicatesCount,
    policyAlertsCount: 0,
    spendingOverTime: [],
    spendingByCategory: [],
    recentReceipts: receipts.slice(0, 8),
  };
}
