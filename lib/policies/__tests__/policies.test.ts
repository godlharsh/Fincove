import { describe, expect, it, vi } from 'vitest';
import type { Policy, Receipt } from '@/types/database';
import { evaluatePolicies } from '../evaluate';

function makeReceipt(overrides: Partial<Receipt>): Receipt {
  return {
    id: overrides.id ?? 'r-1',
    user_id: 'u-1',
    file_path: 'u-1/r-1/file.jpg',
    file_name: 'file.jpg',
    mime_type: 'image/jpeg',
    file_size: 1024,
    file_hash: 'a'.repeat(64),
    status: 'confirmed',
    merchant: 'Test Merchant',
    receipt_date: '2026-12-01',
    total_amount: 500,
    original_currency: 'INR',
    tax_amount: null,
    category: 'Meals',
    field_confidence: null,
    validation_flags: [],
    duplicate_of: null,
    converted_amount: 500,
    target_currency: 'INR',
    exchange_rate: 1,
    rate_date: '2026-12-01',
    is_demo: false,
    extraction_error: null,
    detected_language: null,
    image_quality: null,
    extracted_at: null,
    raw_extraction: null,
    confirmed_at: '2026-12-01T10:00:00Z',
    user_edited_fields: [],
    conversion_error: null,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

function makePolicy(overrides: Partial<Policy>): Policy {
  return {
    id: overrides.id ?? 'p-1',
    user_id: 'u-1',
    name: 'Meal Cap',
    type: 'meal_limit',
    category: 'Meals',
    limit_amount: 500,
    currency: 'INR',
    is_active: true,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

describe('lib/policies/evaluatePolicies', () => {
  it('allows under and equal-to-limit receipts and flags over-limit receipts', async () => {
    const policy = makePolicy({
      id: 'p-meal',
      name: 'Daily Meal Limit',
      type: 'meal_limit',
      limit_amount: 500,
      currency: 'INR',
    });

    const receipts = [
      makeReceipt({ id: 'under', total_amount: 499.99, converted_amount: 499.99 }),
      makeReceipt({ id: 'equal', total_amount: 500, converted_amount: 500 }),
      makeReceipt({ id: 'over', total_amount: 500.01, converted_amount: 500.01 }),
    ];

    const res = await evaluatePolicies(receipts, [policy]);
    expect(res.violations).toHaveLength(1);
    expect(res.violations[0].receipt_id).toBe('over');
    expect(res.violations[0].policy_id).toBe('p-meal');
    expect(res.violations[0].severity).toBe('warning');
    expect(res.violations[0].reason).toContain('500.01');
    expect(res.violations[0].reason).toContain('500.00');
  });

  it('evaluates total_limit, category_limit, and restricted_category regardless of limit', async () => {
    const policies: Policy[] = [
      makePolicy({
        id: 'p-total',
        name: 'Receipt Cap',
        type: 'total_limit',
        category: null,
        limit_amount: 1000,
        currency: 'INR',
      }),
      makePolicy({
        id: 'p-travel',
        name: 'Travel Cap',
        type: 'category_limit',
        category: 'Travel',
        limit_amount: 600,
        currency: 'INR',
      }),
      makePolicy({
        id: 'p-ent',
        name: 'No Entertainment',
        type: 'restricted_category',
        category: 'Entertainment',
        limit_amount: null,
        currency: 'INR',
      }),
    ];

    const receipts = [
      makeReceipt({
        id: 'r-travel',
        category: 'Travel',
        total_amount: 800,
        converted_amount: 800,
      }),
      makeReceipt({
        id: 'r-ent',
        category: 'Entertainment',
        total_amount: 10,
        converted_amount: 10,
      }),
      makeReceipt({
        id: 'r-failed',
        status: 'failed',
        category: 'Entertainment',
        total_amount: 5000,
        converted_amount: 5000,
      }),
    ];

    const res = await evaluatePolicies(receipts, policies);
    expect(res.byReceiptId['r-travel'].violations.map((v) => v.policy_id)).toEqual([
      'p-travel',
    ]);
    expect(res.byReceiptId['r-ent'].violations.map((v) => v.policy_id)).toEqual([
      'p-ent',
    ]);
    expect(res.byReceiptId['r-failed'].violations).toEqual([]);
  });

  it('skips inactive policies completely', async () => {
    const inactive = makePolicy({
      id: 'p-off',
      type: 'restricted_category',
      category: 'Meals',
      is_active: false,
    });

    const res = await evaluatePolicies([makeReceipt({ id: 'r-1' })], [inactive]);
    expect(res.activePolicies).toBe(0);
    expect(res.violations).toEqual([]);
  });

  it('converts original amount when policy currency differs from receipt target_currency and deduplicates rate lookups', async () => {
    const policy = makePolicy({
      id: 'p-usd',
      name: 'US Travel Limit',
      type: 'category_limit',
      category: 'Travel',
      limit_amount: 100,
      currency: 'USD',
    });

    const receipts = [
      makeReceipt({
        id: 'r-eur-over',
        category: 'Travel',
        receipt_date: '2026-12-03',
        total_amount: 100,
        original_currency: 'EUR',
        converted_amount: 9200,
        target_currency: 'INR',
      }),
      makeReceipt({
        id: 'r-eur-under',
        category: 'Travel',
        receipt_date: '2026-12-03',
        total_amount: 80,
        original_currency: 'EUR',
        converted_amount: 7360,
        target_currency: 'INR',
      }),
    ];

    const resolveRate = vi.fn().mockResolvedValue({
      ok: true,
      rate: 1.1,
      rateDate: '2026-12-03',
      source: 'Frankfurter',
      cached: true,
    });

    const res = await evaluatePolicies(receipts, [policy], { resolveRate });
    // 100 EUR * 1.1 = 110 USD (> 100 USD violation); 80 EUR * 1.1 = 88 USD (<= 100 pass)
    expect(resolveRate).toHaveBeenCalledTimes(1);
    expect(res.violations).toHaveLength(1);
    expect(res.violations[0].receipt_id).toBe('r-eur-over');
    expect(res.violations[0].reason).toContain('110.00');
    expect(res.violations[0].reason).toContain('100.00');
  });

  it('marks evaluation as could not evaluate when FX rate is unavailable', async () => {
    const policy = makePolicy({
      id: 'p-gbp',
      name: 'UK Meal Limit',
      type: 'meal_limit',
      limit_amount: 50,
      currency: 'GBP',
    });

    const receipt = makeReceipt({
      id: 'r-offline',
      category: 'Meals',
      receipt_date: '2026-12-02',
      total_amount: 100,
      original_currency: 'USD',
      converted_amount: 8500,
      target_currency: 'INR',
    });

    const resolveRate = vi.fn().mockResolvedValue({
      ok: false,
      code: 'API_ERROR',
      message: 'Network unreachable',
    });

    const res = await evaluatePolicies([receipt], [policy], { resolveRate });
    expect(res.violations).toHaveLength(0);
    expect(res.unevaluated).toHaveLength(1);
    expect(res.unevaluated[0].receipt_id).toBe('r-offline');
    expect(res.unevaluated[0].reason.toLowerCase()).toContain('could not evaluate');
  });

  it('ignores null amounts safely without flagging false violations', async () => {
    const limitPolicy = makePolicy({
      id: 'p-limit',
      type: 'total_limit',
      category: null,
      limit_amount: 100,
    });
    const receipt = makeReceipt({
      id: 'r-null',
      total_amount: null,
      converted_amount: null,
      original_currency: null,
      receipt_date: null,
    });

    const res = await evaluatePolicies([receipt], [limitPolicy]);
    expect(res.violations).toEqual([]);
    expect(res.unevaluated).toEqual([]);
  });
});
