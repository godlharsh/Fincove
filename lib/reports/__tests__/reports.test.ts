import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Receipt } from '@/types/database';
import type { AnalyticsFilters } from '@/types';
import { buildDashboardMetrics } from '@/lib/dashboard';
import { getSpendingSummary } from '@/lib/analytics';
import type { PolicyViolation, ReceiptPolicySummary } from '@/lib/policies';
import {
  generateBalancesCsv,
  generateDetailedReceiptsCsv,
  generateExpenseReportPdf,
  generateSummaryCsv,
  sanitizeCsvCell,
} from '../index';
import type { BalancesComputation } from '@/lib/splits';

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
    merchant: 'Acme Store',
    receipt_date: '2026-12-01',
    total_amount: 100,
    original_currency: 'INR',
    tax_amount: 10,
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

describe('lib/reports', () => {
  it('escapes CSV formula injection triggers and quotes special characters', () => {
    expect(sanitizeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(sanitizeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(sanitizeCsvCell('-1+1')).toBe("'-1+1");
    expect(sanitizeCsvCell('@HYPERLINK')).toBe("'@HYPERLINK");
    expect(sanitizeCsvCell('Café, "Munich"')).toBe('"Café, ""Munich"""');
  });

  it('produces identical totals across Dashboard, Analytics, CSV, Summary CSV, and PDF', async () => {
    const receipts: Receipt[] = [
      makeReceipt({
        id: '11111111-1111-1111-1111-111111111111',
        merchant: 'Café Müller · चाय House',
        receipt_date: '2026-12-01',
        category: 'Meals',
        total_amount: 25.5,
        original_currency: 'EUR',
        converted_amount: 2346.5,
        target_currency: 'INR',
        exchange_rate: 92.0196,
      }),
      makeReceipt({
        id: '22222222-2222-2222-2222-222222222222',
        merchant: '=SUM(1,2) Store',
        receipt_date: '2026-12-04',
        category: 'Travel',
        total_amount: 1450.25,
        original_currency: 'INR',
        converted_amount: 1450.25,
        target_currency: 'INR',
        exchange_rate: 1,
      }),
      makeReceipt({
        id: '33333333-3333-3333-3333-333333333333',
        merchant: 'Кафе №1',
        receipt_date: '2026-12-05',
        category: 'Meals',
        total_amount: 15,
        original_currency: 'USD',
        converted_amount: 1275.3,
        target_currency: 'INR',
        exchange_rate: 85.02,
      }),
      makeReceipt({
        id: '44444444-4444-4444-4444-444444444444',
        status: 'needs_review',
        merchant: 'Unconfirmed Merchant',
        converted_amount: 99999,
      }),
      makeReceipt({
        id: '55555555-5555-5555-5555-555555555555',
        status: 'confirmed',
        merchant: 'Failed FX',
        converted_amount: null,
        conversion_error: 'FX error',
      }),
    ];

    const filters: AnalyticsFilters = {
      dateRange: { key: 'all' },
      targetCurrency: 'INR',
    };

    const dashboard = buildDashboardMetrics(receipts, 'INR', filters.dateRange);
    const analytics = getSpendingSummary(receipts, filters);
    const sampleViolation: PolicyViolation = {
      policy_id: 'pol-1',
      policy_name: 'Meal Cap',
      policy_type: 'meal_limit',
      policy_currency: 'INR',
      receipt_id: '11111111-1111-1111-1111-111111111111',
      severity: 'warning',
      reason: '₹2,346.50 exceeds ₹500.00 limit.',
      evaluated_amount: 2346.5,
      limit_amount: 500,
    };
    const policyMap: Record<string, ReceiptPolicySummary> = {
      '11111111-1111-1111-1111-111111111111': {
        receipt_id: '11111111-1111-1111-1111-111111111111',
        violations: [
          sampleViolation,
          { ...sampleViolation, policy_id: 'pol-2', policy_name: 'EU Cap' },
        ],
        unevaluated: [],
      },
    };
    const splitComp: BalancesComputation = {
      balances: [
        {
          member_id: 'm-1',
          name: 'Alice',
          email: null,
          is_self: true,
          paid_total: 1450.25,
          paid_total_decimal: '1450.25',
          share_total: 725.13,
          share_total_decimal: '725.13',
          net_balance: 725.12,
          net_balance_decimal: '725.12',
          net_direction: 'owed',
          currency: 'INR',
        },
        {
          member_id: 'm-2',
          name: 'Bob',
          email: null,
          is_self: false,
          paid_total: 0,
          paid_total_decimal: '0.00',
          share_total: 725.12,
          share_total_decimal: '725.12',
          net_balance: -725.12,
          net_balance_decimal: '-725.12',
          net_direction: 'owes',
          currency: 'INR',
        },
      ],
      transfers: [
        {
          from_member_id: 'm-2',
          from_name: 'Bob',
          to_member_id: 'm-1',
          to_name: 'Alice',
          amount: 725.12,
          amount_decimal: '725.12',
          currency: 'INR',
        },
      ],
      activeSplitCount: 1,
      needsAttentionCount: 0,
      includedReceiptIds: ['22222222-2222-2222-2222-222222222222'],
      targetCurrency: 'INR',
    };
    const balancesCsv = generateBalancesCsv(splitComp);
    expect(balancesCsv.csv.startsWith('\uFEFF')).toBe(true);
    expect(balancesCsv.csv).toContain('Bob,Alice,725.12,INR');

    const detailedCsv = generateDetailedReceiptsCsv(receipts, filters, policyMap);
    const summaryCsv = generateSummaryCsv(receipts, filters);
    const pdf = await generateExpenseReportPdf(
      receipts,
      filters,
      '2026-12-12',
      [sampleViolation],
      splitComp
    );

    const expectedTotal = 5072.05;
    expect(dashboard.confirmedSpend).toBe(expectedTotal);
    expect(analytics.totalConverted).toBe(expectedTotal);
    expect(detailedCsv.totalConverted).toBe(expectedTotal);
    expect(summaryCsv.totalConverted).toBe(expectedTotal);
    expect(pdf.totalConverted).toBe(expectedTotal);

    expect(dashboard.confirmedCount).toBe(3);
    expect(analytics.receiptCount).toBe(3);
    expect(detailedCsv.rowCount).toBe(3);
    expect(summaryCsv.rowCount).toBe(3);
    expect(pdf.rowCount).toBe(3);

    // Verify UTF-8 BOM, policy_violations column, and formula neutralization
    expect(detailedCsv.csv.startsWith('\uFEFF')).toBe(true);
    expect(detailedCsv.csv).toContain("'=SUM(1,2) Store");
    expect(detailedCsv.csv).toContain('receipt_id,merchant,receipt_date,category');
    expect(detailedCsv.csv).toContain('policy_violations');
    expect(detailedCsv.csv).toContain('Meal Cap; EU Cap');
    expect(summaryCsv.csv.startsWith('\uFEFF')).toBe(true);
    expect(summaryCsv.csv).toContain('5072.05');

    // Verify valid PDF output
    const loadedPdf = await PDFDocument.load(pdf.bytes);
    expect(loadedPdf.getPageCount()).toBeGreaterThanOrEqual(1);
    const header = Buffer.from(pdf.bytes.slice(0, 5)).toString('ascii');
    expect(header).toBe('%PDF-');
  });

  it('paginates long tables across multiple PDF pages cleanly', async () => {
    const manyReceipts: Receipt[] = Array.from({ length: 65 }, (_, i) =>
      makeReceipt({
        id: `00000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}`,
        merchant: `Merchant ${i + 1} with a very long international name — Café Zürich №${i + 1}`,
        receipt_date: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`,
        converted_amount: 100,
        total_amount: 100,
      })
    );

    const pdf = await generateExpenseReportPdf(
      manyReceipts,
      { dateRange: { key: 'all' }, targetCurrency: 'INR' },
      '2026-12-12'
    );

    const loadedPdf = await PDFDocument.load(pdf.bytes);
    expect(loadedPdf.getPageCount()).toBeGreaterThan(1);
    expect(pdf.totalConverted).toBe(6500);
  });
});
