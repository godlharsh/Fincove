import { describe, expect, it } from 'vitest';
import {
  detectDuplicateReceipt,
  normalizeMerchant,
  validateExtractedReceipt,
  type ReceiptValidationInput,
} from '@/lib/validation';

const REF_DATE = new Date('2026-12-12T12:00:00Z');

function makeValidInput(
  overrides: Partial<ReceiptValidationInput> = {}
): ReceiptValidationInput {
  return {
    merchant: 'Blue Bottle Coffee',
    receipt_date: '2026-12-10',
    total_amount: 420.5,
    original_currency: 'INR',
    tax_amount: 20.5,
    category: 'Meals',
    image_quality: 'good',
    field_confidence: {
      merchant: 0.96,
      receipt_date: 0.94,
      total_amount: 0.98,
      original_currency: 0.95,
      tax_amount: 0.9,
      category: 0.88,
    },
    line_items: [{ amount: 400 }, { amount: 20.5 }],
    ...overrides,
  };
}

describe('validateExtractedReceipt', () => {
  it('returns no flags for a clean, consistent receipt', () => {
    const flags = validateExtractedReceipt(makeValidInput(), REF_DATE);
    expect(flags).toEqual([]);
  });

  it('flags missing merchant, date, total, and currency', () => {
    const flags = validateExtractedReceipt(
      makeValidInput({
        merchant: null,
        receipt_date: null,
        total_amount: null,
        original_currency: null,
        tax_amount: null,
        line_items: [],
      }),
      REF_DATE
    );
    const codes = flags.map((f) => f.code);
    expect(codes).toContain('MISSING_MERCHANT');
    expect(codes).toContain('MISSING_DATE');
    expect(codes).toContain('MISSING_TOTAL');
    expect(codes).toContain('MISSING_CURRENCY');
  });

  it('flags poor and unreadable image quality', () => {
    const poorFlags = validateExtractedReceipt(
      makeValidInput({ image_quality: 'poor' }),
      REF_DATE
    );
    expect(poorFlags.map((f) => f.code)).toContain('POOR_IMAGE_QUALITY');

    const unreadableFlags = validateExtractedReceipt(
      makeValidInput({ image_quality: 'unreadable' }),
      REF_DATE
    );
    expect(unreadableFlags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'UNREADABLE_IMAGE',
          severity: 'error',
        }),
      ])
    );
  });

  it('flags any field with confidence below 0.6', () => {
    const flags = validateExtractedReceipt(
      makeValidInput({
        field_confidence: {
          merchant: 0.45,
          receipt_date: 0.59,
          total_amount: 0.6,
          original_currency: 0.9,
          tax_amount: 0.9,
          category: 0.9,
        },
      }),
      REF_DATE
    );
    const codes = flags.map((f) => f.code);
    expect(codes).toContain('LOW_CONFIDENCE_MERCHANT');
    expect(codes).toContain('LOW_CONFIDENCE_RECEIPT_DATE');
    expect(codes).not.toContain('LOW_CONFIDENCE_TOTAL_AMOUNT');
  });

  it('flags total <= 0 and implausibly large totals', () => {
    const zeroFlags = validateExtractedReceipt(
      makeValidInput({ total_amount: 0, tax_amount: 0, line_items: [] }),
      REF_DATE
    );
    expect(zeroFlags.map((f) => f.code)).toContain('INVALID_TOTAL');

    const hugeFlags = validateExtractedReceipt(
      makeValidInput({ total_amount: 50_000_000, line_items: [] }),
      REF_DATE
    );
    expect(hugeFlags.map((f) => f.code)).toContain('IMPLAUSIBLE_TOTAL');
  });

  it('flags future dates and dates older than 10 years', () => {
    const futureFlags = validateExtractedReceipt(
      makeValidInput({ receipt_date: '2027-01-01' }),
      REF_DATE
    );
    expect(futureFlags.map((f) => f.code)).toContain('FUTURE_DATE');

    const oldFlags = validateExtractedReceipt(
      makeValidInput({ receipt_date: '2015-05-01' }),
      REF_DATE
    );
    expect(oldFlags.map((f) => f.code)).toContain('STALE_DATE');
  });

  it('flags tax greater than total', () => {
    const flags = validateExtractedReceipt(
      makeValidInput({ total_amount: 100, tax_amount: 120, line_items: [] }),
      REF_DATE
    );
    expect(flags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'TAX_EXCEEDS_TOTAL',
          severity: 'error',
          field: 'tax_amount',
        }),
      ])
    );
  });

  it('flags line items only when sum differs from total, (total - tax), and subtotal beyond tolerance', () => {
    // Matches (total - tax): 3780.00 + tax 264.60 = total 4044.60 -> NOT flagged
    const matchesPreTax = validateExtractedReceipt(
      makeValidInput({
        total_amount: 4044.6,
        tax_amount: 264.6,
        line_items: [{ amount: 2000 }, { amount: 1780 }],
      }),
      REF_DATE
    );
    expect(matchesPreTax.map((f) => f.code)).not.toContain('TOTALS_MISMATCH');

    // Matches extracted subtotal when present -> NOT flagged
    const matchesSubtotal = validateExtractedReceipt(
      makeValidInput({
        total_amount: 4044.6,
        tax_amount: null,
        subtotal: 3780,
        line_items: [{ amount: 3780 }],
      }),
      REF_DATE
    );
    expect(matchesSubtotal.map((f) => f.code)).not.toContain('TOTALS_MISMATCH');

    // Mismatch: items 3000 with total 4044.60 and tax 264.60 -> MUST be flagged
    const mismatch = validateExtractedReceipt(
      makeValidInput({
        total_amount: 4044.6,
        tax_amount: 264.6,
        line_items: [{ amount: 1800 }, { amount: 1200 }],
      }),
      REF_DATE
    );
    expect(mismatch).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'TOTALS_MISMATCH',
          severity: 'warning',
        }),
      ])
    );
    const mismatchMsg =
      mismatch.find((f) => f.code === 'TOTALS_MISMATCH')?.message ?? '';
    expect(mismatchMsg.toLowerCase()).toContain('totals do not match');
    expect(mismatchMsg).toContain('3000.00');
    expect(mismatchMsg).toContain('4044.60');
    expect(mismatchMsg).toContain('264.60');

    // Within 1% tolerance (100 vs 100.80) should pass
    const withinTolerance = validateExtractedReceipt(
      makeValidInput({
        total_amount: 100,
        tax_amount: null,
        line_items: [{ amount: 50.4 }, { amount: 50.4 }],
      }),
      REF_DATE
    );
    expect(withinTolerance.map((f) => f.code)).not.toContain('TOTALS_MISMATCH');
  });

  it('flags invalid ISO 4217 currency codes', () => {
    const flags = validateExtractedReceipt(
      makeValidInput({ original_currency: 'RS' }),
      REF_DATE
    );
    expect(flags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'INVALID_CURRENCY',
          severity: 'error',
          field: 'original_currency',
        }),
      ])
    );
  });
});

describe('detectDuplicateReceipt', () => {
  const baseCandidate = {
    id: 'r-1',
    file_name: 'coffee-1.jpg',
    file_hash: 'aaaa'.repeat(16),
    merchant: 'Blue Bottle Coffee, Inc.',
    receipt_date: '2026-12-10',
    total_amount: 12.5,
    original_currency: 'USD',
    created_at: '2026-12-10T10:00:00Z',
  };

  it('detects exact file hash duplicate pointing to the earlier receipt', () => {
    const result = detectDuplicateReceipt(
      { ...baseCandidate, id: 'r-2', file_name: 'coffee-copy.jpg', created_at: '2026-12-11T10:00:00Z' },
      [baseCandidate]
    );
    expect(result.duplicateOfId).toBe('r-1');
    expect(result.matchType).toBe('file_hash');
    expect(result.flag?.code).toBe('POSSIBLE_DUPLICATE');
  });

  it('detects content duplicate with normalized merchant punctuation and case', () => {
    expect(normalizeMerchant('  Blue-Bottle   Coffee, Inc. ')).toBe(
      'bluebottle coffee inc'
    );
    const result = detectDuplicateReceipt(
      {
        id: 'r-3',
        file_name: 'rescan.png',
        file_hash: 'bbbb'.repeat(16),
        merchant: 'blue bottle coffee inc',
        receipt_date: '2026-12-10',
        total_amount: 12.5,
        original_currency: 'USD',
        created_at: '2026-12-11T12:00:00Z',
      },
      [baseCandidate]
    );
    expect(result.duplicateOfId).toBe('r-1');
    expect(result.matchType).toBe('content');
    expect(result.flag?.message.toLowerCase()).toContain('possible duplicate');
  });
});
