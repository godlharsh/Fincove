import type { Member, Receipt, SplitGroup, SplitShare } from '@/types/database';
import { getCurrencyDecimalPlaces } from '@/lib/fx/convert';

export interface SplitGroupWithShares extends SplitGroup {
  shares: SplitShare[];
}

export interface ComputedMemberShare {
  member_id: string;
  original_amount: number | null;
  target_amount: number;
  target_minor: bigint;
}

export interface ComputeSharesResult {
  ok: boolean;
  needsAttention: boolean;
  reason: string | null;
  targetCurrency: string;
  targetTotal: number;
  targetTotalMinor: bigint;
  shares: ComputedMemberShare[];
}

export interface MemberBalance {
  member_id: string;
  name: string;
  email: string | null;
  is_self: boolean;
  paid_total: number;
  share_total: number;
  net_balance: number;
  net_minor: bigint;
  currency: string;
}

export interface SettlementTransfer {
  from_member_id: string;
  from_name: string;
  to_member_id: string;
  to_name: string;
  amount: number;
  amount_minor: bigint;
  currency: string;
}

export function toMinorUnits(amount: number, decimals: number): bigint {
  if (!Number.isFinite(amount)) {
    throw new Error('Amount must be a finite number.');
  }
  const fixed = amount.toFixed(decimals);
  const negative = fixed.startsWith('-');
  const unsigned = negative ? fixed.slice(1) : fixed;
  const [intPart = '0', fracPart = ''] = unsigned.split('.');
  const digits = BigInt(`${intPart}${fracPart.padEnd(decimals, '0')}`);
  return negative ? -digits : digits;
}

export function fromMinorUnits(minor: bigint, decimals: number): number {
  const negative = minor < BigInt(0);
  const abs = negative ? -minor : minor;
  const divisor = BigInt(10) ** BigInt(decimals);
  const intPart = abs / divisor;
  const fracPart = abs % divisor;
  if (decimals === 0) {
    const val = Number(intPart);
    return negative && val !== 0 ? -val : val;
  }
  const str = `${intPart}.${fracPart.toString().padStart(decimals, '0')}`;
  const val = Number(str);
  return negative && val !== 0 ? -val : val;
}

/**
 * Deterministic largest remainder allocation in exact BigInt minor units.
 * Guarantees sum(output) === totalMinor.
 * Tie-breaks strictly by input order (lowest index receives earlier remainder).
 */
export function allocateLargestRemainder(
  totalMinor: bigint,
  weights: bigint[]
): bigint[] {
  if (totalMinor < BigInt(0)) {
    throw new Error('Cannot split a negative amount.');
  }
  if (weights.length === 0) {
    throw new Error('At least one participant is required.');
  }
  for (const w of weights) {
    if (w < BigInt(0)) {
      throw new Error('Split weights cannot be negative.');
    }
  }

  const weightSum = weights.reduce((acc, w) => acc + w, BigInt(0));
  if (weightSum <= BigInt(0)) {
    throw new Error('Total split weight must be greater than zero.');
  }

  const baseShares: bigint[] = [];
  const remainders: Array<{ index: number; rem: bigint }> = [];
  let allocatedSum = BigInt(0);

  for (let i = 0; i < weights.length; i += 1) {
    const numerator = totalMinor * weights[i];
    const base = numerator / weightSum;
    const rem = numerator % weightSum;
    baseShares.push(base);
    remainders.push({ index: i, rem });
    allocatedSum += base;
  }

  const leftOver = Number(totalMinor - allocatedSum);
  if (leftOver > 0) {
    remainders.sort((a, b) => {
      if (a.rem === b.rem) return a.index - b.index;
      return b.rem > a.rem ? 1 : -1;
    });
    for (let k = 0; k < leftOver; k += 1) {
      const targetIdx = remainders[k]?.index;
      if (targetIdx !== undefined) {
        baseShares[targetIdx] += BigInt(1);
      }
    }
  }

  return baseShares;
}

/**
 * Checks whether a receipt & split require manual attention (e.g. a custom split whose
 * receipt original total changed and no longer matches the stored custom share amounts).
 */
export function checkSplitNeedsAttention(
  receipt: Receipt,
  split: SplitGroupWithShares
): { needsAttention: boolean; reason: string | null } {
  if (receipt.status !== 'confirmed') {
    return {
      needsAttention: true,
      reason: 'Receipt is no longer confirmed.',
    };
  }
  if (
    receipt.converted_amount === null ||
    receipt.converted_amount === undefined ||
    !Number.isFinite(Number(receipt.converted_amount)) ||
    Number(receipt.converted_amount) <= 0
  ) {
    return {
      needsAttention: true,
      reason: 'Receipt converted amount is missing or invalid.',
    };
  }
  if (!split.paid_by_member_id) {
    return {
      needsAttention: true,
      reason: 'Split has no payer assigned.',
    };
  }
  if (split.shares.length === 0) {
    return {
      needsAttention: true,
      reason: 'Split has no participants.',
    };
  }

  if (split.split_mode === 'custom') {
    if (
      receipt.total_amount === null ||
      receipt.total_amount === undefined ||
      !Number.isFinite(Number(receipt.total_amount)) ||
      Number(receipt.total_amount) <= 0
    ) {
      return {
        needsAttention: true,
        reason: 'Receipt original total is missing for custom split.',
      };
    }

    const origDecimals = getCurrencyDecimalPlaces(
      receipt.original_currency || 'INR'
    );
    const receiptOrigMinor = toMinorUnits(Number(receipt.total_amount), origDecimals);
    let customSumMinor = BigInt(0);

    for (const s of split.shares) {
      if (
        s.share_amount === null ||
        s.share_amount === undefined ||
        !Number.isFinite(Number(s.share_amount)) ||
        Number(s.share_amount) < 0
      ) {
        return {
          needsAttention: true,
          reason: 'Custom split has missing or negative share amounts.',
        };
      }
      customSumMinor += toMinorUnits(Number(s.share_amount), origDecimals);
    }

    if (customSumMinor !== receiptOrigMinor) {
      return {
        needsAttention: true,
        reason: `Receipt total changed (${Number(receipt.total_amount).toFixed(origDecimals)}) and no longer matches custom shares (${fromMinorUnits(customSumMinor, origDecimals).toFixed(origDecimals)}).`,
      };
    }
  }

  return { needsAttention: false, reason: null };
}

/**
 * Computes exact per-member shares in the receipt's target currency.
 */
export function computeShares(
  receipt: Receipt,
  split: SplitGroupWithShares
): ComputeSharesResult {
  const targetCurrency = (
    receipt.target_currency ||
    receipt.original_currency ||
    'INR'
  )
    .trim()
    .toUpperCase();
  const targetDecimals = getCurrencyDecimalPlaces(targetCurrency);

  const check = checkSplitNeedsAttention(receipt, split);
  if (check.needsAttention) {
    return {
      ok: false,
      needsAttention: true,
      reason: check.reason,
      targetCurrency,
      targetTotal: 0,
      targetTotalMinor: BigInt(0),
      shares: [],
    };
  }

  const convertedVal = Number(receipt.converted_amount);
  const targetTotalMinor = toMinorUnits(convertedVal, targetDecimals);
  const sortedShares = [...split.shares].sort((a, b) =>
    a.member_id.localeCompare(b.member_id)
  );

  const origDecimals = getCurrencyDecimalPlaces(
    receipt.original_currency || targetCurrency
  );

  const weights =
    split.split_mode === 'custom'
      ? sortedShares.map((s) => toMinorUnits(Number(s.share_amount), origDecimals))
      : sortedShares.map(() => BigInt(1));

  const allocatedMinor = allocateLargestRemainder(targetTotalMinor, weights);

  const shares: ComputedMemberShare[] = sortedShares.map((s, idx) => ({
    member_id: s.member_id,
    original_amount:
      split.split_mode === 'custom' && s.share_amount !== null
        ? Number(s.share_amount)
        : null,
    target_amount: fromMinorUnits(allocatedMinor[idx], targetDecimals),
    target_minor: allocatedMinor[idx],
  }));

  return {
    ok: true,
    needsAttention: false,
    reason: null,
    targetCurrency,
    targetTotal: fromMinorUnits(targetTotalMinor, targetDecimals),
    targetTotalMinor,
    shares,
  };
}

export interface BalancesComputation {
  balances: MemberBalance[];
  transfers: SettlementTransfer[];
  activeSplitCount: number;
  needsAttentionCount: number;
  includedReceiptIds: string[];
  targetCurrency: string;
}

/**
 * Computes exact net balances across all valid confirmed split receipts in targetCurrency,
 * plus greedy minimal settle-up transfers. Balances always sum to exact zero.
 */
export function computeBalances(
  receipts: Receipt[],
  splits: SplitGroupWithShares[],
  members: Member[],
  targetCurrency: string
): BalancesComputation {
  const normalizedTarget = (targetCurrency || 'INR').trim().toUpperCase();
  const targetDecimals = getCurrencyDecimalPlaces(normalizedTarget);

  const receiptById = new Map(receipts.map((r) => [r.id, r]));
  const memberById = new Map(members.map((m) => [m.id, m]));

  const paidMinorMap = new Map<string, bigint>();
  const shareMinorMap = new Map<string, bigint>();
  for (const m of members) {
    paidMinorMap.set(m.id, BigInt(0));
    shareMinorMap.set(m.id, BigInt(0));
  }

  let activeSplitCount = 0;
  let needsAttentionCount = 0;
  const includedReceiptIds: string[] = [];

  for (const split of splits) {
    const receipt = receiptById.get(split.receipt_id);
    if (!receipt) continue;

    const receiptTarget = (
      receipt.target_currency ||
      receipt.original_currency ||
      normalizedTarget
    )
      .trim()
      .toUpperCase();
    if (receiptTarget !== normalizedTarget) {
      needsAttentionCount += 1;
      continue;
    }

    const computed = computeShares(receipt, split);
    if (!computed.ok || split.needs_attention) {
      needsAttentionCount += 1;
      continue;
    }

    const payerId = split.paid_by_member_id!;
    if (!memberById.has(payerId)) {
      needsAttentionCount += 1;
      continue;
    }

    paidMinorMap.set(
      payerId,
      (paidMinorMap.get(payerId) ?? BigInt(0)) + computed.targetTotalMinor
    );

    for (const share of computed.shares) {
      shareMinorMap.set(
        share.member_id,
        (shareMinorMap.get(share.member_id) ?? BigInt(0)) + share.target_minor
      );
    }

    activeSplitCount += 1;
    includedReceiptIds.push(receipt.id);
  }

  const balances: MemberBalance[] = members
    .map((m) => {
      const paidMinor = paidMinorMap.get(m.id) ?? BigInt(0);
      const shareMinor = shareMinorMap.get(m.id) ?? BigInt(0);
      const netMinor = paidMinor - shareMinor;
      return {
        member_id: m.id,
        name: m.name,
        email: m.email,
        is_self: m.is_self,
        paid_total: fromMinorUnits(paidMinor, targetDecimals),
        share_total: fromMinorUnits(shareMinor, targetDecimals),
        net_balance: fromMinorUnits(netMinor, targetDecimals),
        net_minor: netMinor,
        currency: normalizedTarget,
      };
    })
    .sort((a, b) => {
      if (a.net_minor === b.net_minor) return a.name.localeCompare(b.name);
      return b.net_minor > a.net_minor ? 1 : -1;
    });

  const transfers = settleUp(balances, targetDecimals, normalizedTarget);

  return {
    balances,
    transfers,
    activeSplitCount,
    needsAttentionCount,
    includedReceiptIds,
    targetCurrency: normalizedTarget,
  };
}

/**
 * Greedy settlement matching largest creditor with largest debtor in exact minor units.
 */
export function settleUp(
  balances: MemberBalance[],
  decimalsOverride?: number,
  currencyOverride?: string
): SettlementTransfer[] {
  const currency =
    currencyOverride ?? balances[0]?.currency ?? 'INR';
  const decimals =
    decimalsOverride ?? getCurrencyDecimalPlaces(currency);

  const creditors = balances
    .filter((b) => b.net_minor > BigInt(0))
    .map((b) => ({
      member_id: b.member_id,
      name: b.name,
      remaining: b.net_minor,
    }))
    .sort((a, b) =>
      b.remaining === a.remaining
        ? a.member_id.localeCompare(b.member_id)
        : b.remaining > a.remaining
          ? 1
          : -1
    );

  const debtors = balances
    .filter((b) => b.net_minor < BigInt(0))
    .map((b) => ({
      member_id: b.member_id,
      name: b.name,
      remaining: -b.net_minor,
    }))
    .sort((a, b) =>
      b.remaining === a.remaining
        ? a.member_id.localeCompare(b.member_id)
        : b.remaining > a.remaining
          ? 1
          : -1
    );

  const transfers: SettlementTransfer[] = [];
  let ci = 0;
  let di = 0;

  while (ci < creditors.length && di < debtors.length) {
    const creditor = creditors[ci];
    const debtor = debtors[di];
    const transferMinor =
      creditor.remaining < debtor.remaining
        ? creditor.remaining
        : debtor.remaining;

    if (transferMinor > BigInt(0)) {
      transfers.push({
        from_member_id: debtor.member_id,
        from_name: debtor.name,
        to_member_id: creditor.member_id,
        to_name: creditor.name,
        amount: fromMinorUnits(transferMinor, decimals),
        amount_minor: transferMinor,
        currency,
      });
    }

    creditor.remaining -= transferMinor;
    debtor.remaining -= transferMinor;

    if (creditor.remaining === BigInt(0)) ci += 1;
    if (debtor.remaining === BigInt(0)) di += 1;
  }

  return transfers;
}
