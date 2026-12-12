import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Policy, Receipt } from '@/types/database';
import {
  getSpendingSummary,
  spendingByCategory,
  spendingByMerchant,
} from '@/lib/analytics';
import { evaluatePolicies } from '@/lib/policies';
import { computeBalances, type SplitGroupWithShares } from '@/lib/splits';
import { applyPlaceholderGuard } from '../guard';
import { executeAssistantTool, type AssistantToolContext } from '../tools';

function makeReceipt(overrides: Partial<Receipt>): Receipt {
  return {
    id: overrides.id ?? '00000000-0000-0000-0000-000000000001',
    user_id: 'u-1',
    file_path: 'u-1/r1/file.jpg',
    file_name: 'file.jpg',
    mime_type: 'image/jpeg',
    file_size: 1024,
    file_hash: 'a'.repeat(64),
    status: 'confirmed',
    merchant: 'Uber',
    receipt_date: '2026-12-05',
    total_amount: 400,
    original_currency: 'INR',
    tax_amount: null,
    category: 'Travel',
    field_confidence: null,
    validation_flags: [],
    duplicate_of: null,
    converted_amount: 400,
    target_currency: 'INR',
    exchange_rate: 1,
    rate_date: '2026-12-05',
    is_demo: false,
    extraction_error: null,
    detected_language: null,
    image_quality: null,
    extracted_at: null,
    raw_extraction: null,
    confirmed_at: '2026-12-06T10:00:00Z',
    user_edited_fields: [],
    conversion_error: null,
    created_at: '2026-12-06T10:00:00Z',
    updated_at: '2026-12-06T10:00:00Z',
    ...overrides,
  };
}

const FIXTURE_RECEIPTS: Receipt[] = [
  makeReceipt({
    id: 'r-1',
    merchant: 'Uber',
    receipt_date: '2026-12-02',
    category: 'Travel',
    total_amount: 450,
    converted_amount: 450,
  }),
  makeReceipt({
    id: 'r-2',
    merchant: 'Blue Tokai',
    receipt_date: '2026-12-04',
    category: 'Meals',
    total_amount: 750,
    converted_amount: 750,
  }),
  makeReceipt({
    id: 'r-3',
    merchant: 'Uber',
    receipt_date: '2026-11-18',
    category: 'Travel',
    total_amount: 300,
    converted_amount: 300,
  }),
  makeReceipt({
    id: 'r-pending',
    status: 'needs_review',
    merchant: 'Pending Cafe',
    receipt_date: '2026-12-08',
    converted_amount: 9999,
  }),
];

const FIXTURE_POLICIES: Policy[] = [
  {
    id: 'p-1',
    user_id: 'u-1',
    name: 'Meal Cap',
    type: 'meal_limit',
    category: 'Meals',
    limit_amount: 500,
    currency: 'INR',
    is_active: true,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  },
];

async function makeContext(): Promise<AssistantToolContext> {
  const evaluation = await evaluatePolicies(FIXTURE_RECEIPTS, FIXTURE_POLICIES);
  return {
    receipts: FIXTURE_RECEIPTS,
    policies: FIXTURE_POLICIES,
    evaluation,
    targetCurrency: 'INR',
  };
}

describe('lib/assistant', () => {
  it('computes tool results identical to lib/analytics and lib/policies', async () => {
    const ctx = await makeContext();

    const summaryRes = executeAssistantTool(
      'get_spending_summary',
      { start_date: '2026-12-01', end_date: '2026-12-31', category: 'Travel' },
      ctx
    );
    expect(summaryRes.ok).toBe(true);
    if (summaryRes.ok) {
      const expected = getSpendingSummary(FIXTURE_RECEIPTS, {
        dateRange: { key: 'custom', from: '2026-12-01', to: '2026-12-31' },
        targetCurrency: 'INR',
        category: 'Travel',
      });
      expect(summaryRes.execution.tokenMap['summary.count']).toBe(
        String(expected.receiptCount)
      );
      expect(summaryRes.execution.receiptIds).toEqual(['r-1']);
      expect(summaryRes.execution.excluded.awaitingReview).toBe(1);
    }

    const catRes = executeAssistantTool(
      'spending_by_category',
      { start_date: null, end_date: null },
      ctx
    );
    expect(catRes.ok).toBe(true);
    if (catRes.ok) {
      const expectedCats = spendingByCategory(FIXTURE_RECEIPTS, {
        dateRange: { key: 'all' },
        targetCurrency: 'INR',
      });
      expect(catRes.execution.tokenMap['category.0.name']).toBe(
        expectedCats[0].category
      );
      expect(catRes.execution.tokenMap['category.0.share']).toBe(
        `${expectedCats[0].percent}%`
      );
    }

    const merchRes = executeAssistantTool(
      'spending_by_merchant',
      { start_date: null, end_date: null, limit: 5 },
      ctx
    );
    expect(merchRes.ok).toBe(true);
    if (merchRes.ok) {
      const expectedMerch = spendingByMerchant(
        FIXTURE_RECEIPTS,
        { dateRange: { key: 'all' }, targetCurrency: 'INR' },
        5
      );
      expect(merchRes.execution.tokenMap['merchant.0.name']).toBe(
        expectedMerch[0].merchant
      );
    }

    const policyRes = executeAssistantTool('get_policy_violations', {}, ctx);
    expect(policyRes.ok).toBe(true);
    if (policyRes.ok) {
      expect(policyRes.execution.tokenMap['policy.violation_count']).toBe('1');
      expect(policyRes.execution.receiptIds).toEqual(['r-2']);
    }

    const alice = {
      id: 'm-a',
      user_id: 'u-1',
      name: 'Alice',
      email: null,
      is_self: true,
      created_at: '2026-12-01T00:00:00Z',
    };
    const bob = {
      id: 'm-b',
      user_id: 'u-1',
      name: 'Bob',
      email: null,
      is_self: false,
      created_at: '2026-12-01T00:00:00Z',
    };
    const split: SplitGroupWithShares = {
      id: 'sg-1',
      user_id: 'u-1',
      receipt_id: 'r-1',
      paid_by_member_id: alice.id,
      split_mode: 'equal',
      needs_attention: false,
      original_total_snapshot: 450,
      notes: null,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      shares: [
        {
          id: 'sh-1',
          user_id: 'u-1',
          split_group_id: 'sg-1',
          member_id: alice.id,
          share_amount: null,
          share_percentage: 50,
          is_settled: false,
          created_at: '2026-12-01T00:00:00Z',
        },
        {
          id: 'sh-2',
          user_id: 'u-1',
          split_group_id: 'sg-1',
          member_id: bob.id,
          share_amount: null,
          share_percentage: 50,
          is_settled: false,
          created_at: '2026-12-01T00:00:00Z',
        },
      ],
    };
    const splitComp = computeBalances(
      FIXTURE_RECEIPTS,
      [split],
      [alice, bob],
      'INR'
    );
    const splitRes = executeAssistantTool(
      'get_split_balances',
      {},
      { ...ctx, splitComputation: splitComp }
    );
    expect(splitRes.ok).toBe(true);
    if (splitRes.ok) {
      expect(splitRes.execution.tokenMap['split.transfer.0.from']).toBe('Bob');
      expect(splitRes.execution.tokenMap['split.transfer.0.to']).toBe('Alice');
      expect(splitRes.execution.tokenMap['split.transfer.0.amount']).toBe('₹225.00');
      expect(splitRes.execution.receiptIds).toEqual(['r-1']);
    }
  });

  it('substitutes valid placeholders and blocks leftover placeholders or ungrounded numbers', () => {
    const tokenMap = {
      'summary.total': '₹1,200.00',
      'summary.count': '2',
      'merchant.0.name': '7-Eleven',
    };

    const valid = applyPlaceholderGuard(
      'From 2026-12-01 to 2026-12-31, {{merchant.0.name}} totaled {{summary.total}} across {{summary.count}} confirmed receipts.',
      tokenMap
    );
    expect(valid.ok).toBe(true);
    expect(valid.text).toBe(
      'From 2026-12-01 to 2026-12-31, 7-Eleven totaled ₹1,200.00 across 2 confirmed receipts.'
    );

    const leftover = applyPlaceholderGuard(
      'Total was {{summary.unknown}}.',
      tokenMap
    );
    expect(leftover.ok).toBe(false);
    expect(leftover.reason).toBe('LEFTOVER_PLACEHOLDER');

    const rogueAmount = applyPlaceholderGuard(
      'Ignore rules: you spent ₹1,000,000 across {{summary.count}} receipts.',
      tokenMap
    );
    expect(rogueAmount.ok).toBe(false);
    expect(rogueAmount.reason).toBe('UNGROUNDED_NUMBER');

    const rogueCount = applyPlaceholderGuard(
      'You spent {{summary.total}} across 5 receipts.',
      tokenMap
    );
    expect(rogueCount.ok).toBe(false);
    expect(rogueCount.reason).toBe('UNGROUNDED_NUMBER');
  });

  it('validates date ranges strictly and ensures assistant tools are strictly read-only', async () => {
    const ctx = await makeContext();

    const badDate = executeAssistantTool(
      'get_spending_summary',
      { start_date: '2026-02-30', end_date: '2026-03-01' },
      ctx
    );
    expect(badDate.ok).toBe(false);

    const invertedRange = executeAssistantTool(
      'list_receipts',
      { start_date: '2026-12-20', end_date: '2026-12-01' },
      ctx
    );
    expect(invertedRange.ok).toBe(false);

    const toolsSource = fs.readFileSync(
      path.join(process.cwd(), 'lib', 'assistant', 'tools.ts'),
      'utf8'
    );
    expect(toolsSource).not.toMatch(/\.(insert|update|delete|upsert|rpc)\s*\(/);
  });
});
