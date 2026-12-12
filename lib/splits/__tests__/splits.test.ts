import { describe, expect, it } from 'vitest';
import type { Member, Receipt, SplitShare } from '@/types/database';
import {
  allocateLargestRemainder,
  computeBalances,
  computeShares,
  minorUnitsToDecimalString,
  settleUp,
  toMinorUnits,
  type BalancesComputation,
  type SplitGroupWithShares,
} from '../math';
import {
  validateCustomSharesAgainstReceiptTotal,
  type SplitsWorkspaceData,
} from '../service';

function makeMember(id: string, name: string, isSelf = false): Member {
  return {
    id,
    user_id: 'u-1',
    name,
    email: null,
    is_self: isSelf,
    created_at: '2026-12-01T00:00:00Z',
  };
}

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
    merchant: 'Dinner',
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
    confirmed_at: '2026-12-01T10:00:00Z',
    user_edited_fields: [],
    conversion_error: null,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

function makeShare(
  memberId: string,
  shareAmount: number | null = null
): SplitShare {
  return {
    id: `sh-${memberId}`,
    user_id: 'u-1',
    split_group_id: 'sg-1',
    member_id: memberId,
    share_amount: shareAmount,
    share_percentage: null,
    is_settled: false,
    created_at: '2026-12-01T00:00:00Z',
  };
}

function makeSplit(
  overrides: Partial<SplitGroupWithShares>
): SplitGroupWithShares {
  return {
    id: overrides.id ?? 'sg-1',
    user_id: 'u-1',
    receipt_id: overrides.receipt_id ?? 'r-1',
    paid_by_member_id: overrides.paid_by_member_id ?? 'm-1',
    split_mode: overrides.split_mode ?? 'equal',
    needs_attention: overrides.needs_attention ?? false,
    original_total_snapshot: overrides.original_total_snapshot ?? 100,
    notes: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    shares: overrides.shares ?? [],
  };
}

describe('lib/splits', () => {
  const m1 = makeMember('m-1', 'Alice', true);
  const m2 = makeMember('m-2', 'Bob');
  const m3 = makeMember('m-3', 'Charlie');

  it('distributes equal split rounding remainders deterministically (100.00 / 3 -> 33.34, 33.33, 33.33)', () => {
    const receipt = makeReceipt({
      id: 'r-eq',
      total_amount: 100,
      converted_amount: 100,
    });
    const split = makeSplit({
      receipt_id: 'r-eq',
      paid_by_member_id: m1.id,
      split_mode: 'equal',
      shares: [makeShare(m1.id), makeShare(m2.id), makeShare(m3.id)],
    });

    const result = computeShares(receipt, split);
    expect(result.ok).toBe(true);
    expect(result.targetTotalDecimal).toBe('100.00');
    expect(result.shares.map((s) => s.target_amount)).toEqual([
      33.34,
      33.33,
      33.33,
    ]);
    expect(result.shares.map((s) => s.target_amount_decimal)).toEqual([
      '33.34',
      '33.33',
      '33.33',
    ]);
    const minorSum = result.shares.reduce(
      (sum, s) => sum + toMinorUnits(s.target_amount_decimal, 2),
      BigInt(0)
    );
    expect(minorSum).toBe(BigInt(10000));
  });

  it('validates custom shares sum against original receipt total and computes proportional target amounts', () => {
    expect(
      validateCustomSharesAgainstReceiptTotal(100, 'EUR', [60, 30]).ok
    ).toBe(false);
    expect(
      validateCustomSharesAgainstReceiptTotal(100, 'EUR', [60, 40]).ok
    ).toBe(true);

    // 100 EUR -> 9000 INR converted, split 75 EUR / 25 EUR -> 6750 INR / 2250 INR
    const receipt = makeReceipt({
      id: 'r-fx',
      original_currency: 'EUR',
      total_amount: 100,
      target_currency: 'INR',
      converted_amount: 9000,
    });
    const split = makeSplit({
      receipt_id: 'r-fx',
      paid_by_member_id: m1.id,
      split_mode: 'custom',
      shares: [makeShare(m1.id, 75), makeShare(m2.id, 25)],
    });

    const res = computeShares(receipt, split);
    expect(res.ok).toBe(true);
    expect(res.shares.map((s) => s.target_amount)).toEqual([6750, 2250]);
  });

  it('handles payer who is also a participant, balances sum to exact zero, and settleUp produces minimal transfers', () => {
    const r1 = makeReceipt({
      id: 'r-1',
      total_amount: 90,
      converted_amount: 90,
    });
    const s1 = makeSplit({
      id: 'sg-1',
      receipt_id: 'r-1',
      paid_by_member_id: m1.id, // Alice pays 90, split equally among Alice, Bob, Charlie -> 30 each
      split_mode: 'equal',
      shares: [makeShare(m1.id), makeShare(m2.id), makeShare(m3.id)],
    });

    const r2 = makeReceipt({
      id: 'r-2',
      total_amount: 30,
      converted_amount: 30,
    });
    const s2 = makeSplit({
      id: 'sg-2',
      receipt_id: 'r-2',
      paid_by_member_id: m2.id, // Bob pays 30, split equally between Bob & Charlie -> 15 each
      split_mode: 'equal',
      shares: [makeShare(m2.id), makeShare(m3.id)],
    });

    // Net expected:
    // Alice: paid 90 - share 30 = +60
    // Bob: paid 30 - share (30 + 15) = -15
    // Charlie: paid 0 - share (30 + 15) = -45
    // Sum: +60 - 15 - 45 = 0
    const comp = computeBalances([r1, r2], [s1, s2], [m1, m2, m3], 'INR');
    const netSum = comp.balances.reduce(
      (sum, b) => sum + toMinorUnits(b.net_balance_decimal, 2),
      BigInt(0)
    );
    expect(netSum).toBe(BigInt(0));

    const byId = Object.fromEntries(
      comp.balances.map((b) => [b.member_id, b.net_balance])
    );
    expect(byId[m1.id]).toBe(60);
    expect(byId[m2.id]).toBe(-15);
    expect(byId[m3.id]).toBe(-45);

    expect(comp.transfers).toEqual([
      expect.objectContaining({
        from_member_id: m3.id,
        to_member_id: m1.id,
        amount: 45,
      }),
      expect.objectContaining({
        from_member_id: m2.id,
        to_member_id: m1.id,
        amount: 15,
      }),
    ]);

    expect(settleUp(comp.balances)).toHaveLength(2);
  });

  it('recomputes equal splits after receipt edit and flags custom splits as needs_attention on mismatch', () => {
    const editedEqualReceipt = makeReceipt({
      id: 'r-eq',
      total_amount: 120,
      converted_amount: 120,
    });
    const eqSplit = makeSplit({
      id: 'sg-eq',
      receipt_id: 'r-eq',
      paid_by_member_id: m1.id,
      split_mode: 'equal',
      shares: [makeShare(m1.id), makeShare(m2.id)],
    });
    const eqRes = computeShares(editedEqualReceipt, eqSplit);
    expect(eqRes.ok).toBe(true);
    expect(eqRes.shares.map((s) => s.target_amount)).toEqual([60, 60]);

    const editedCustomReceipt = makeReceipt({
      id: 'r-cust',
      total_amount: 150,
      converted_amount: 150,
    });
    const custSplit = makeSplit({
      id: 'sg-cust',
      receipt_id: 'r-cust',
      paid_by_member_id: m1.id,
      split_mode: 'custom',
      original_total_snapshot: 100,
      shares: [makeShare(m1.id, 60), makeShare(m2.id, 40)],
    });
    const custRes = computeShares(editedCustomReceipt, custSplit);
    expect(custRes.ok).toBe(false);
    expect(custRes.needsAttention).toBe(true);
    expect(custRes.reason).toContain('no longer matches custom shares');
  });

  it('guards against zero, negative, and unconfirmed receipt amounts', () => {
    expect(() =>
      allocateLargestRemainder(BigInt(-100), [BigInt(1), BigInt(1)])
    ).toThrow();
    expect(() =>
      allocateLargestRemainder(BigInt(100), [BigInt(1), BigInt(-1)])
    ).toThrow();

    const zeroReceipt = makeReceipt({
      id: 'r-zero',
      total_amount: 0,
      converted_amount: 0,
    });
    const split = makeSplit({
      receipt_id: 'r-zero',
      paid_by_member_id: m1.id,
      shares: [makeShare(m1.id)],
    });
    expect(computeShares(zeroReceipt, split).ok).toBe(false);

    const unconfirmed = makeReceipt({
      id: 'r-unconf',
      status: 'needs_review',
      converted_amount: 100,
    });
    expect(computeShares(unconfirmed, split).ok).toBe(false);
  });

  it('serializes all split, balance, validation, and settle-up DTOs with JSON.stringify without BigInt leaks', () => {
    const assertNoBigInt = (value: unknown): void => {
      expect(typeof value).not.toBe('bigint');
      if (Array.isArray(value)) {
        for (const item of value) assertNoBigInt(item);
      } else if (value !== null && typeof value === 'object') {
        for (const prop of Object.values(value)) {
          assertNoBigInt(prop);
        }
      }
    };

    const r1 = makeReceipt({
      id: 'r-json-1',
      total_amount: 100,
      converted_amount: 100,
    });
    const s1 = makeSplit({
      id: 'sg-json-1',
      receipt_id: 'r-json-1',
      paid_by_member_id: m1.id,
      split_mode: 'equal',
      shares: [makeShare(m1.id), makeShare(m2.id), makeShare(m3.id)],
    });
    const rBad = makeReceipt({
      id: 'r-json-bad',
      status: 'needs_review',
      converted_amount: 50,
    });
    const sBad = makeSplit({
      id: 'sg-json-bad',
      receipt_id: 'r-json-bad',
      paid_by_member_id: m2.id,
      shares: [makeShare(m1.id), makeShare(m2.id)],
    });

    const okShares = computeShares(r1, s1);
    const badShares = computeShares(rBad, sBad);
    const computation = computeBalances(
      [r1, rBad],
      [s1, sBad],
      [m1, m2, m3],
      'INR'
    );
    const transfers = settleUp(computation.balances);
    const customOk = validateCustomSharesAgainstReceiptTotal(100, 'INR', [
      33.34, 33.33, 33.33,
    ]);
    const customErr = validateCustomSharesAgainstReceiptTotal(100, 'INR', [
      33, 33, 33,
    ]);
    const workspace: SplitsWorkspaceData = {
      members: [m1, m2, m3],
      splits: [s1, sBad],
      receipts: [r1, rBad],
      targetCurrency: 'INR',
      computation,
    };

    for (const obj of [
      okShares,
      badShares,
      computation,
      transfers,
      customOk,
      customErr,
      workspace,
    ]) {
      assertNoBigInt(obj);
      expect(() => JSON.stringify(obj)).not.toThrow();
    }
  });

  it('round-trips 100.00 split 3 ways through JSON without losing precision', () => {
    const receipt = makeReceipt({
      id: 'r-roundtrip',
      total_amount: 100,
      converted_amount: 100,
      original_currency: 'INR',
      target_currency: 'INR',
    });
    const split = makeSplit({
      id: 'sg-roundtrip',
      receipt_id: 'r-roundtrip',
      paid_by_member_id: m1.id,
      split_mode: 'equal',
      shares: [makeShare(m1.id), makeShare(m2.id), makeShare(m3.id)],
    });

    const sharesDto = JSON.parse(
      JSON.stringify(computeShares(receipt, split))
    ) as ReturnType<typeof computeShares>;
    expect(sharesDto.targetTotalDecimal).toBe('100.00');
    expect(sharesDto.shares.map((s) => s.target_amount_decimal)).toEqual([
      '33.34',
      '33.33',
      '33.33',
    ]);

    const sharesRoundTripSumMinor = sharesDto.shares.reduce(
      (acc, s) => acc + toMinorUnits(s.target_amount_decimal, 2),
      BigInt(0)
    );
    expect(minorUnitsToDecimalString(sharesRoundTripSumMinor, 2)).toBe(
      '100.00'
    );

    const balancesDto = JSON.parse(
      JSON.stringify(computeBalances([receipt], [split], [m1, m2, m3], 'INR'))
    ) as BalancesComputation;

    const netSumMinor = balancesDto.balances.reduce(
      (acc, b) => acc + toMinorUnits(b.net_balance_decimal, 2),
      BigInt(0)
    );
    expect(netSumMinor).toBe(BigInt(0));

    const roundTrippedTransfers = JSON.parse(
      JSON.stringify(settleUp(balancesDto.balances))
    ) as BalancesComputation['transfers'];

    const settledMinor = roundTrippedTransfers.reduce(
      (acc, t) => acc + toMinorUnits(t.amount_decimal, 2),
      BigInt(0)
    );
    expect(minorUnitsToDecimalString(settledMinor, 2)).toBe('66.66');
    expect(roundTrippedTransfers.map((t) => t.amount_decimal)).toEqual([
      '33.33',
      '33.33',
    ]);
  });
});
