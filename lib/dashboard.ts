import { subDays, format, parseISO, isValid } from 'date-fns';
import type { Receipt } from '@/types/database';
import type { DashboardMetrics, DateRangeKey } from '@/types';

export function getDateRangeCutoff(range: DateRangeKey, now: Date = new Date()): Date | null {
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
  const extractedAmounts = receipts
    .map((r) => ({
      receipt: r,
      amount: r.converted_amount ?? r.total_amount,
    }))
    .filter(
      (item): item is { receipt: Receipt; amount: number } =>
        item.amount !== null && item.amount !== undefined && !Number.isNaN(Number(item.amount))
    );

  const hasExtractedSpend = extractedAmounts.length > 0;
  const totalSpend = hasExtractedSpend
    ? extractedAmounts.reduce((sum, item) => sum + Number(item.amount), 0)
    : null;

  const receiptsProcessedCount = receipts.filter(
    (r) => r.status === 'confirmed' || r.status === 'needs_review'
  ).length;

  const needsReviewCount = receipts.filter((r) => r.status === 'needs_review').length;

  const hashCounts = new Map<string, number>();
  for (const r of receipts) {
    hashCounts.set(r.file_hash, (hashCounts.get(r.file_hash) ?? 0) + 1);
  }
  const possibleDuplicatesCount = receipts.filter(
    (r) => r.duplicate_of !== null || (hashCounts.get(r.file_hash) ?? 0) > 1
  ).length;

  // Spending over time (only from receipts with extracted amounts and dates)
  const dailyTotals = new Map<string, number>();
  for (const { receipt, amount } of extractedAmounts) {
    const rawDate = receipt.receipt_date ?? receipt.created_at;
    const parsed = parseISO(rawDate);
    if (!isValid(parsed)) continue;
    const dayKey = format(parsed, 'yyyy-MM-dd');
    dailyTotals.set(dayKey, (dailyTotals.get(dayKey) ?? 0) + Number(amount));
  }

  const spendingOverTime = Array.from(dailyTotals.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dayKey, amount]) => ({
      date: format(parseISO(dayKey), 'dd MMM'),
      amount: Number(amount.toFixed(2)),
    }));

  // Spending by category (only from receipts with extracted amounts)
  const categoryTotals = new Map<string, number>();
  for (const { receipt, amount } of extractedAmounts) {
    const cat = receipt.category?.trim() || 'Uncategorized';
    categoryTotals.set(cat, (categoryTotals.get(cat) ?? 0) + Number(amount));
  }

  const spendDenominator = totalSpend && totalSpend > 0 ? totalSpend : 1;
  const spendingByCategory = Array.from(categoryTotals.entries())
    .sort(([, a], [, b]) => b - a)
    .map(([category, amount]) => ({
      category,
      amount: Number(amount.toFixed(2)),
      percentage: Math.round((amount / spendDenominator) * 100),
    }));

  return {
    totalSpend,
    currency: defaultCurrency || 'INR',
    receiptsCount: receipts.length,
    receiptsProcessedCount,
    needsReviewCount,
    possibleDuplicatesCount,
    policyAlertsCount: 0,
    spendingOverTime,
    spendingByCategory,
    recentReceipts: receipts.slice(0, 8),
  };
}
