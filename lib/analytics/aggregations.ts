import type { Receipt } from '@/types/database';
import type {
  AnalyticsFilters,
  CategoryBreakdown,
  CurrencyBreakdown,
  ExcludedReceiptsSummary,
  MerchantBreakdown,
  SpendingSummary,
  TimeGranularity,
  TimeSeriesBucket,
} from '@/types';
import { getCurrencyDecimalPlaces } from '@/lib/fx/convert';
import {
  addDaysIso,
  addMonthsIsoStart,
  chooseTimeGranularity,
  formatPlainIsoShort,
  formatPlainMonthShort,
  getIsoWeekStartMonday,
  getLocalTodayIsoDate,
  getMonthEndIso,
  getMonthStartIso,
  isIsoDateInBounds,
  isValidIsoDate,
  resolveDateRangeBounds,
  type ResolvedDateBounds,
} from './date-range';

const INTERNAL_SCALE = 8;
const SCALE_FACTOR = BigInt(10) ** BigInt(INTERNAL_SCALE);

function toScaledBigInt(value: number): bigint {
  if (!Number.isFinite(value)) return BigInt(0);
  const fixed = value.toFixed(INTERNAL_SCALE);
  const negative = fixed.startsWith('-');
  const unsigned = negative ? fixed.slice(1) : fixed;
  const [intPart = '0', fracPart = ''] = unsigned.split('.');
  const digits = BigInt(`${intPart}${fracPart.padEnd(INTERNAL_SCALE, '0')}`);
  return negative ? -digits : digits;
}

function roundScaledToNumber(scaled: bigint, decimals: number): number {
  const sign = scaled < BigInt(0) ? -1 : 1;
  const abs = scaled < BigInt(0) ? -scaled : scaled;

  if (decimals >= INTERNAL_SCALE) {
    return (
      sign *
      Number(abs) /
      Math.pow(10, INTERNAL_SCALE)
    );
  }

  const dropDigits = INTERNAL_SCALE - decimals;
  const divisor = BigInt(10) ** BigInt(dropDigits);
  const quotient = abs / divisor;
  const remainder = abs % divisor;
  const half = divisor / BigInt(2);
  const rounded = remainder >= half ? quotient + BigInt(1) : quotient;
  const result = Number(rounded) / Math.pow(10, decimals);
  return sign < 0 && result !== 0 ? -result : result;
}

function normalizeMerchantLabel(merchant: string | null | undefined): string {
  const trimmed = merchant?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : 'Unknown merchant';
}

function normalizeCategoryLabel(category: string | null | undefined): string {
  const trimmed = category?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : 'Uncategorized';
}

export interface PartitionedReceipts {
  included: Receipt[];
  awaitingReview: Receipt[];
  conversionFailed: Receipt[];
  missingDateConfirmed: Receipt[];
  outOfRangeConfirmed: Receipt[];
  excludedSummary: ExcludedReceiptsSummary;
  bounds: ResolvedDateBounds;
  targetCurrency: string;
}

/**
 * Single source of truth partitioning receipts into:
 * - included: status === 'confirmed', valid converted_amount matching targetCurrency,
 *   valid receipt_date within date range, and matching optional category/merchant/currency filters.
 * - awaitingReview: status !== 'confirmed' (range-independent so unconfirmed items are never hidden).
 * - conversionFailed: status === 'confirmed' with missing converted_amount or mismatched target_currency.
 */
export function partitionReceipts(
  receipts: Receipt[],
  filters: AnalyticsFilters,
  referenceDate?: string
): PartitionedReceipts {
  const targetCurrency = (filters.targetCurrency || 'INR').trim().toUpperCase();
  const bounds = resolveDateRangeBounds(filters.dateRange, referenceDate);

  const categoryFilter = filters.category?.trim() || null;
  const merchantFilter = filters.merchant?.trim() || null;
  const originalCurrencyFilter =
    filters.originalCurrency?.trim().toUpperCase() || null;

  const included: Receipt[] = [];
  const awaitingReview: Receipt[] = [];
  const conversionFailed: Receipt[] = [];
  const missingDateConfirmed: Receipt[] = [];
  const outOfRangeConfirmed: Receipt[] = [];

  for (const r of receipts) {
    if (r.status !== 'confirmed') {
      awaitingReview.push(r);
      continue;
    }

    const receiptTarget = r.target_currency?.trim().toUpperCase() || null;
    const hasValidConverted =
      r.converted_amount !== null &&
      r.converted_amount !== undefined &&
      Number.isFinite(Number(r.converted_amount)) &&
      (!receiptTarget || receiptTarget === targetCurrency);

    if (!hasValidConverted) {
      conversionFailed.push(r);
      continue;
    }

    if (!isValidIsoDate(r.receipt_date)) {
      missingDateConfirmed.push(r);
      continue;
    }

    if (!isIsoDateInBounds(r.receipt_date, bounds)) {
      outOfRangeConfirmed.push(r);
      continue;
    }

    if (categoryFilter && normalizeCategoryLabel(r.category) !== categoryFilter) {
      continue;
    }

    if (merchantFilter && normalizeMerchantLabel(r.merchant) !== merchantFilter) {
      continue;
    }

    if (
      originalCurrencyFilter &&
      (r.original_currency?.trim().toUpperCase() || 'UNKNOWN') !==
        originalCurrencyFilter
    ) {
      continue;
    }

    included.push(r);
  }

  const excludedSummary: ExcludedReceiptsSummary = {
    totalExcluded:
      awaitingReview.length +
      conversionFailed.length +
      missingDateConfirmed.length,
    awaitingReviewCount: awaitingReview.length,
    conversionFailedCount: conversionFailed.length,
    missingDateCount: missingDateConfirmed.length,
    otherExcludedCount: 0,
  };

  return {
    included,
    awaitingReview,
    conversionFailed,
    missingDateConfirmed,
    outOfRangeConfirmed,
    excludedSummary,
    bounds,
    targetCurrency,
  };
}

export function getSpendingSummary(
  receipts: Receipt[],
  filters: AnalyticsFilters,
  referenceDate?: string
): SpendingSummary {
  const partitioned = partitionReceipts(receipts, filters, referenceDate);
  const decimals = getCurrencyDecimalPlaces(partitioned.targetCurrency);

  let totalScaled = BigInt(0);
  for (const r of partitioned.included) {
    totalScaled += toScaledBigInt(Number(r.converted_amount));
  }

  const receiptCount = partitioned.included.length;
  const totalConverted = roundScaledToNumber(totalScaled, decimals);
  const averageScaled =
    receiptCount > 0 ? totalScaled / BigInt(receiptCount) : BigInt(0);
  const averagePerReceipt = roundScaledToNumber(averageScaled, decimals);

  const categories = spendingByCategory(receipts, filters, referenceDate);
  const topCat = categories[0] ?? null;

  return {
    totalConverted,
    receiptCount,
    averagePerReceipt,
    topCategory: topCat
      ? {
          category: topCat.category,
          amount: topCat.amount,
          percent: topCat.percent,
        }
      : null,
    targetCurrency: partitioned.targetCurrency,
    excluded: partitioned.excludedSummary,
  };
}

export function spendingByCategory(
  receipts: Receipt[],
  filters: AnalyticsFilters,
  referenceDate?: string
): CategoryBreakdown[] {
  const partitioned = partitionReceipts(receipts, filters, referenceDate);
  const decimals = getCurrencyDecimalPlaces(partitioned.targetCurrency);

  const map = new Map<string, { scaled: bigint; count: number }>();
  let grandTotalScaled = BigInt(0);

  for (const r of partitioned.included) {
    const label = normalizeCategoryLabel(r.category);
    const val = toScaledBigInt(Number(r.converted_amount));
    grandTotalScaled += val;
    const prev = map.get(label) ?? { scaled: BigInt(0), count: 0 };
    map.set(label, { scaled: prev.scaled + val, count: prev.count + 1 });
  }

  const rows: CategoryBreakdown[] = [];
  for (const [category, entry] of map.entries()) {
    const amount = roundScaledToNumber(entry.scaled, decimals);
    const percent =
      grandTotalScaled > BigInt(0)
        ? Number(
            (entry.scaled * BigInt(1000) + grandTotalScaled / BigInt(2)) /
              grandTotalScaled
          ) / 10
        : 0;
    rows.push({
      category,
      amount,
      percent,
      count: entry.count,
    });
  }

  rows.sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category));
  return rows;
}

export function spendingByMerchant(
  receipts: Receipt[],
  filters: AnalyticsFilters,
  limit = 10,
  referenceDate?: string
): MerchantBreakdown[] {
  const partitioned = partitionReceipts(receipts, filters, referenceDate);
  const decimals = getCurrencyDecimalPlaces(partitioned.targetCurrency);

  const map = new Map<string, { scaled: bigint; count: number }>();

  for (const r of partitioned.included) {
    const label = normalizeMerchantLabel(r.merchant);
    const val = toScaledBigInt(Number(r.converted_amount));
    const prev = map.get(label) ?? { scaled: BigInt(0), count: 0 };
    map.set(label, { scaled: prev.scaled + val, count: prev.count + 1 });
  }

  const rows: MerchantBreakdown[] = [];
  for (const [merchant, entry] of map.entries()) {
    rows.push({
      merchant,
      amount: roundScaledToNumber(entry.scaled, decimals),
      count: entry.count,
    });
  }

  rows.sort((a, b) => b.amount - a.amount || a.merchant.localeCompare(b.merchant));
  return limit > 0 ? rows.slice(0, limit) : rows;
}

export function spendingByOriginalCurrency(
  receipts: Receipt[],
  filters: AnalyticsFilters,
  referenceDate?: string
): CurrencyBreakdown[] {
  const partitioned = partitionReceipts(receipts, filters, referenceDate);
  const targetDecimals = getCurrencyDecimalPlaces(partitioned.targetCurrency);

  const map = new Map<
    string,
    { originalScaled: bigint; convertedScaled: bigint; count: number }
  >();

  for (const r of partitioned.included) {
    const origCode = r.original_currency?.trim().toUpperCase() || 'UNKNOWN';
    const origAmount =
      r.total_amount !== null && r.total_amount !== undefined
        ? toScaledBigInt(Number(r.total_amount))
        : BigInt(0);
    const convAmount = toScaledBigInt(Number(r.converted_amount));

    const prev = map.get(origCode) ?? {
      originalScaled: BigInt(0),
      convertedScaled: BigInt(0),
      count: 0,
    };

    map.set(origCode, {
      originalScaled: prev.originalScaled + origAmount,
      convertedScaled: prev.convertedScaled + convAmount,
      count: prev.count + 1,
    });
  }

  const rows: CurrencyBreakdown[] = [];
  for (const [originalCurrency, entry] of map.entries()) {
    const origDecimals = getCurrencyDecimalPlaces(originalCurrency);
    rows.push({
      originalCurrency,
      originalTotal: roundScaledToNumber(entry.originalScaled, origDecimals),
      convertedTotal: roundScaledToNumber(entry.convertedScaled, targetDecimals),
      targetCurrency: partitioned.targetCurrency,
      count: entry.count,
    });
  }

  rows.sort(
    (a, b) =>
      b.convertedTotal - a.convertedTotal ||
      a.originalCurrency.localeCompare(b.originalCurrency)
  );
  return rows;
}

export function spendingOverTime(
  receipts: Receipt[],
  filters: AnalyticsFilters,
  requestedGranularity: TimeGranularity | 'auto' = 'auto',
  referenceDate?: string
): { granularity: TimeGranularity; buckets: TimeSeriesBucket[] } {
  const partitioned = partitionReceipts(receipts, filters, referenceDate);
  const decimals = getCurrencyDecimalPlaces(partitioned.targetCurrency);

  if (partitioned.included.length === 0) {
    const today =
      referenceDate && isValidIsoDate(referenceDate)
        ? referenceDate
        : getLocalTodayIsoDate();
    const start = partitioned.bounds.from ?? today;
    const end = partitioned.bounds.to ?? today;
    const granularity =
      requestedGranularity === 'auto'
        ? chooseTimeGranularity(start <= end ? start : end, end >= start ? end : start)
        : requestedGranularity;
    return { granularity, buckets: [] };
  }

  // Determine effective [start, end] spanning bounds and included receipt dates
  let minReceiptDate = partitioned.included[0].receipt_date!;
  let maxReceiptDate = partitioned.included[0].receipt_date!;
  for (const r of partitioned.included) {
    const d = r.receipt_date!;
    if (d < minReceiptDate) minReceiptDate = d;
    if (d > maxReceiptDate) maxReceiptDate = d;
  }

  const startDate = partitioned.bounds.from ?? minReceiptDate;
  const endDate = partitioned.bounds.to ?? maxReceiptDate;
  const safeStart = startDate <= endDate ? startDate : endDate;
  const safeEnd = endDate >= startDate ? endDate : startDate;

  const granularity =
    requestedGranularity === 'auto'
      ? chooseTimeGranularity(safeStart, safeEnd)
      : requestedGranularity;

  const bucketData = new Map<string, { scaled: bigint; count: number }>();

  const getBucketKey = (isoDate: string): string => {
    switch (granularity) {
      case 'daily':
        return isoDate;
      case 'weekly':
        return getIsoWeekStartMonday(isoDate);
      case 'monthly':
        return isoDate.slice(0, 7);
    }
  };

  for (const r of partitioned.included) {
    const key = getBucketKey(r.receipt_date!);
    const val = toScaledBigInt(Number(r.converted_amount));
    const prev = bucketData.get(key) ?? { scaled: BigInt(0), count: 0 };
    bucketData.set(key, { scaled: prev.scaled + val, count: prev.count + 1 });
  }

  // Enumerate all buckets from safeStart..safeEnd so empty buckets equal 0
  const buckets: TimeSeriesBucket[] = [];

  if (granularity === 'daily') {
    let cursor = safeStart;
    while (cursor <= safeEnd) {
      const entry = bucketData.get(cursor);
      buckets.push({
        bucketKey: cursor,
        label: formatPlainIsoShort(cursor),
        startDate: cursor,
        endDate: cursor,
        amount: entry ? roundScaledToNumber(entry.scaled, decimals) : 0,
        count: entry ? entry.count : 0,
      });
      cursor = addDaysIso(cursor, 1);
    }
  } else if (granularity === 'weekly') {
    let cursor = getIsoWeekStartMonday(safeStart);
    const lastWeekStart = getIsoWeekStartMonday(safeEnd);
    while (cursor <= lastWeekStart) {
      const weekEnd = addDaysIso(cursor, 6);
      const entry = bucketData.get(cursor);
      buckets.push({
        bucketKey: cursor,
        label: `Wk ${formatPlainIsoShort(cursor)}`,
        startDate: cursor,
        endDate: weekEnd,
        amount: entry ? roundScaledToNumber(entry.scaled, decimals) : 0,
        count: entry ? entry.count : 0,
      });
      cursor = addDaysIso(cursor, 7);
    }
  } else {
    let cursor = getMonthStartIso(safeStart);
    const lastMonthStart = getMonthStartIso(safeEnd);
    while (cursor <= lastMonthStart) {
      const ym = cursor.slice(0, 7);
      const entry = bucketData.get(ym);
      buckets.push({
        bucketKey: ym,
        label: formatPlainMonthShort(ym),
        startDate: cursor,
        endDate: getMonthEndIso(ym),
        amount: entry ? roundScaledToNumber(entry.scaled, decimals) : 0,
        count: entry ? entry.count : 0,
      });
      cursor = addMonthsIsoStart(cursor, 1);
    }
  }

  return { granularity, buckets };
}

export const _internal = {
  SCALE_FACTOR,
  toScaledBigInt,
  roundScaledToNumber,
};
