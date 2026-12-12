import { subDays } from 'date-fns';
import type { Receipt } from '@/types/database';
import type {
  CurrencySpendTotal,
  DashboardMetrics,
  DateRangeKey,
} from '@/types';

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
  const byCurrency = new Map<string, { amount: number; count: number }>();

  for (const r of receipts) {
    if (r.total_amount === null || r.total_amount === undefined) continue;
    const numeric = Number(r.total_amount);
    if (!Number.isFinite(numeric)) continue;
    const code = r.original_currency?.trim().toUpperCase() || 'Unspecified';
    const current = byCurrency.get(code) ?? { amount: 0, count: 0 };
    current.amount += numeric;
    current.count += 1;
    byCurrency.set(code, current);
  }

  const spendByCurrency: CurrencySpendTotal[] = Array.from(byCurrency.entries())
    .sort(([, a], [, b]) => b.amount - a.amount)
    .map(([currency, info]) => ({
      currency,
      amount: Number(info.amount.toFixed(2)),
      count: info.count,
    }));

  const receiptsProcessedCount = receipts.filter(
    (r) => r.status === 'confirmed' || r.status === 'needs_review'
  ).length;

  const needsReviewCount = receipts.filter(
    (r) => r.status === 'needs_review'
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

  // Charts remain honest empty states until Phase 3 currency conversion & reporting
  return {
    spendByCurrency,
    currency: defaultCurrency || 'INR',
    receiptsCount: receipts.length,
    receiptsProcessedCount,
    needsReviewCount,
    possibleDuplicatesCount,
    policyAlertsCount: 0,
    spendingOverTime: [],
    spendingByCategory: [],
    recentReceipts: receipts.slice(0, 8),
  };
}
