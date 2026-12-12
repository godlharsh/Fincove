import { describe, expect, it } from 'vitest';
import type { Receipt } from '@/types/database';
import type { AnalyticsFilters } from '@/types';
import {
  getIsoWeekStartMonday,
  getSpendingSummary,
  resolveDateRangeBounds,
  spendingByCategory,
  spendingByMerchant,
  spendingByOriginalCurrency,
  spendingOverTime,
} from '../index';

function makeReceipt(overrides: Partial<Receipt>): Receipt {
  return {
    id: overrides.id ?? '00000000-0000-0000-0000-000000000001',
    user_id: 'user-1',
    file_path: 'user-1/r1/file.jpg',
    file_name: 'file.jpg',
    mime_type: 'image/jpeg',
    file_size: 1024,
    file_hash: 'a'.repeat(64),
    status: 'confirmed',
    merchant: 'Acme Cafe',
    receipt_date: '2026-12-01',
    total_amount: 100,
    original_currency: 'INR',
    tax_amount: null,
    category: 'Meals',
    field_confidence: null,
    validation_flags: [],
    duplicate_of: null,
    converted_amount: 100,
    target_currency: 'INR',
    exchange_rate: 1,
    rate_date: '2026-12-01',
    is_demo: false,
    extraction_error: null,
    detected_language: null,
    image_quality: null,
    extracted_at: null,
    raw_extraction: null,
    confirmed_at: '2026-12-02T10:00:00Z',
    user_edited_fields: [],
    conversion_error: null,
    created_at: '2026-12-10T10:00:00Z',
    updated_at: '2026-12-10T10:00:00Z',
    ...overrides,
  };
}

const DEFAULT_FILTERS: AnalyticsFilters = {
  dateRange: { key: 'all' },
  targetCurrency: 'INR',
};

describe('lib/analytics', () => {
  it('handles empty receipt lists cleanly', () => {
    const summary = getSpendingSummary([], DEFAULT_FILTERS, '2026-12-12');
    expect(summary.totalConverted).toBe(0);
    expect(summary.receiptCount).toBe(0);
    expect(summary.averagePerReceipt).toBe(0);
    expect(summary.topCategory).toBeNull();
    expect(summary.excluded.totalExcluded).toBe(0);

    expect(spendingByCategory([], DEFAULT_FILTERS, '2026-12-12')).toEqual([]);
    expect(spendingByMerchant([], DEFAULT_FILTERS, 10, '2026-12-12')).toEqual([]);
    expect(spendingByOriginalCurrency([], DEFAULT_FILTERS, '2026-12-12')).toEqual([]);
    const series = spendingOverTime([], DEFAULT_FILTERS, 'auto', '2026-12-12');
    expect(series.buckets).toEqual([]);
  });

  it('handles a single confirmed receipt and calculates exact metrics', () => {
    const receipts = [
      makeReceipt({
        id: 'r1',
        merchant: 'Blue Bottle',
        category: 'Meals',
        receipt_date: '2026-12-05',
        total_amount: 12.5,
        original_currency: 'USD',
        converted_amount: 1050.25,
        target_currency: 'INR',
      }),
    ];

    const summary = getSpendingSummary(receipts, DEFAULT_FILTERS, '2026-12-12');
    expect(summary.totalConverted).toBe(1050.25);
    expect(summary.receiptCount).toBe(1);
    expect(summary.averagePerReceipt).toBe(1050.25);
    expect(summary.topCategory).toEqual({
      category: 'Meals',
      amount: 1050.25,
      percent: 100,
    });
  });

  it('excludes unconfirmed, failed conversion, and target-currency mismatched receipts while preserving exact decimal totals', () => {
    const receipts = [
      makeReceipt({
        id: 'r1',
        category: 'Meals',
        merchant: 'Bistro',
        original_currency: 'EUR',
        total_amount: 0.1,
        converted_amount: 0.1,
        receipt_date: '2026-12-01',
      }),
      makeReceipt({
        id: 'r2',
        category: 'Travel',
        merchant: 'Rail',
        original_currency: 'USD',
        total_amount: 0.2,
        converted_amount: 0.2,
        receipt_date: '2026-12-02',
      }),
      makeReceipt({
        id: 'r3',
        status: 'needs_review',
        converted_amount: 9999,
      }),
      makeReceipt({
        id: 'r4',
        status: 'confirmed',
        converted_amount: null,
        conversion_error: 'Rate unavailable',
      }),
      makeReceipt({
        id: 'r5',
        status: 'confirmed',
        converted_amount: 500,
        target_currency: 'USD', // mismatched target currency
      }),
    ];

    const summary = getSpendingSummary(receipts, DEFAULT_FILTERS, '2026-12-12');
    expect(summary.totalConverted).toBe(0.3);
    expect(summary.receiptCount).toBe(2);
    expect(summary.averagePerReceipt).toBe(0.15);
    expect(summary.excluded).toEqual({
      totalExcluded: 3,
      awaitingReviewCount: 1,
      conversionFailedCount: 2,
      missingDateCount: 0,
      otherExcludedCount: 0,
    });

    const byCurrency = spendingByOriginalCurrency(
      receipts,
      DEFAULT_FILTERS,
      '2026-12-12'
    );
    expect(byCurrency).toEqual([
      {
        originalCurrency: 'USD',
        originalTotal: 0.2,
        convertedTotal: 0.2,
        targetCurrency: 'INR',
        count: 1,
      },
      {
        originalCurrency: 'EUR',
        originalTotal: 0.1,
        convertedTotal: 0.1,
        targetCurrency: 'INR',
        count: 1,
      },
    ]);
  });

  it('groups ISO weeks starting Monday across Sunday/Monday boundary and fills empty buckets with 0', () => {
    // 2026-12-06 is Sunday; 2026-12-07 is Monday
    expect(getIsoWeekStartMonday('2026-12-06')).toBe('2026-11-30');
    expect(getIsoWeekStartMonday('2026-12-07')).toBe('2026-12-07');

    const receipts = [
      makeReceipt({
        id: 'r-sun',
        receipt_date: '2026-12-06',
        converted_amount: 100,
      }),
      makeReceipt({
        id: 'r-mon',
        receipt_date: '2026-12-07',
        converted_amount: 250,
      }),
      makeReceipt({
        id: 'r-later',
        receipt_date: '2026-12-22',
        converted_amount: 50,
      }),
    ];

    // Span is Nov 1 to Dec 25 (~55 days) -> auto granularity = weekly
    const series = spendingOverTime(
      receipts,
      {
        dateRange: { key: 'custom', from: '2026-11-23', to: '2026-12-27' },
        targetCurrency: 'INR',
      },
      'auto',
      '2026-12-27'
    );

    expect(series.granularity).toBe('weekly');
    expect(series.buckets.map((b) => [b.bucketKey, b.amount, b.count])).toEqual([
      ['2026-11-23', 0, 0],
      ['2026-11-30', 100, 1], // includes Sunday 2026-12-06
      ['2026-12-07', 250, 1], // starts Monday 2026-12-07
      ['2026-12-14', 0, 0], // empty bucket as 0
      ['2026-12-21', 50, 1],
    ]);
  });

  it('selects daily granularity <= 31 days and monthly > 180 days, filtering strictly by receipt_date rather than created_at', () => {
    const receipts = [
      makeReceipt({
        id: 'old-receipt-uploaded-recently',
        receipt_date: '2026-01-15',
        created_at: '2026-12-10T10:00:00Z',
        converted_amount: 400,
      }),
      makeReceipt({
        id: 'recent-receipt',
        receipt_date: '2026-12-10',
        created_at: '2026-12-10T10:00:00Z',
        converted_amount: 150,
      }),
    ];

    const last7 = spendingOverTime(
      receipts,
      { dateRange: { key: '7d' }, targetCurrency: 'INR' },
      'auto',
      '2026-12-12'
    );
    expect(last7.granularity).toBe('daily');
    expect(last7.buckets).toHaveLength(7);
    expect(last7.buckets.reduce((s, b) => s + b.amount, 0)).toBe(150);

    const thisYear = spendingOverTime(
      receipts,
      { dateRange: { key: 'this_year' }, targetCurrency: 'INR' },
      'auto',
      '2026-12-12'
    );
    expect(thisYear.granularity).toBe('monthly');
    expect(thisYear.buckets).toHaveLength(12);
    expect(thisYear.buckets[0]?.amount).toBe(400);
    expect(thisYear.buckets[11]?.amount).toBe(150);
  });

  it('resolves presets correctly and applies category and merchant filters', () => {
    expect(resolveDateRangeBounds({ key: 'this_month' }, '2026-03-15')).toEqual({
      from: '2026-03-01',
      to: '2026-03-15',
    });
    expect(resolveDateRangeBounds({ key: 'last_month' }, '2026-03-15')).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
    expect(resolveDateRangeBounds({ key: 'last_month' }, '2026-01-10')).toEqual({
      from: '2025-12-01',
      to: '2025-12-31',
    });

    const receipts = [
      makeReceipt({
        id: '1',
        merchant: 'Uber',
        category: 'Travel',
        converted_amount: 300,
      }),
      makeReceipt({
        id: '2',
        merchant: 'Swiggy',
        category: 'Meals',
        converted_amount: 200,
      }),
      makeReceipt({
        id: '3',
        merchant: 'Uber',
        category: 'Travel',
        converted_amount: 100,
      }),
    ];

    const cats = spendingByCategory(receipts, DEFAULT_FILTERS);
    expect(cats).toEqual([
      { category: 'Travel', amount: 400, percent: 66.7, count: 2 },
      { category: 'Meals', amount: 200, percent: 33.3, count: 1 },
    ]);

    const merchants = spendingByMerchant(receipts, {
      ...DEFAULT_FILTERS,
      category: 'Travel',
    });
    expect(merchants).toEqual([{ merchant: 'Uber', amount: 400, count: 2 }]);
  });
});
