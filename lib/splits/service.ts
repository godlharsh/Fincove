import type { SupabaseClient } from '@supabase/supabase-js';
import type { Member, Receipt, SplitGroup, SplitShare } from '@/types/database';
import { getCurrencyDecimalPlaces } from '@/lib/fx/convert';
import {
  checkSplitNeedsAttention,
  computeBalances,
  fromMinorUnits,
  minorUnitsToDecimalString,
  toMinorUnits,
  type BalancesComputation,
  type SplitGroupWithShares,
} from './math';
import {
  RECEIPT_LIST_COLUMNS,
  normalizeReceiptListRows,
} from '@/lib/supabase/receipts-loader';

export interface SplitsWorkspaceData {
  members: Member[];
  splits: SplitGroupWithShares[];
  receipts: Receipt[];
  targetCurrency: string;
  computation: BalancesComputation;
}

export function validateCustomSharesAgainstReceiptTotal(
  receiptTotal: number,
  originalCurrency: string,
  shareAmounts: number[]
):
  | { ok: true; totalDecimal: string; remainder: number }
  | { ok: false; remainder: number; message: string } {
  const decimals = getCurrencyDecimalPlaces(originalCurrency || 'INR');
  if (!Number.isFinite(receiptTotal) || receiptTotal <= 0) {
    return {
      ok: false,
      remainder: 0,
      message: 'Receipt original total must be greater than zero.',
    };
  }
  const targetMinor = toMinorUnits(receiptTotal, decimals);
  let sumMinor = BigInt(0);
  for (const amt of shareAmounts) {
    if (!Number.isFinite(amt) || amt < 0) {
      return {
        ok: false,
        remainder: receiptTotal,
        message: 'Custom shares must be valid non-negative numbers.',
      };
    }
    sumMinor += toMinorUnits(amt, decimals);
  }
  const diffMinor = targetMinor - sumMinor;
  const remainder = fromMinorUnits(diffMinor, decimals);
  if (diffMinor !== BigInt(0)) {
    const label = remainder > 0 ? 'remaining to assign' : 'overassigned';
    return {
      ok: false,
      remainder,
      message: `Custom shares must equal ${receiptTotal.toFixed(decimals)} ${originalCurrency} (${Math.abs(remainder).toFixed(decimals)} ${label}).`,
    };
  }
  return {
    ok: true,
    totalDecimal: minorUnitsToDecimalString(targetMinor, decimals),
    remainder: 0,
  };
}

/**
 * Ensures the user has a self ("Me" / display_name) member on first use of splitting.
 * Only inserts if the user has zero members or no `is_self` member yet (matching by name cleanly).
 */
export async function ensureSelfMember(
  supabase: SupabaseClient,
  userId: string,
  displayName: string
): Promise<{ members: Member[]; error: string | null }> {
  const { data: existingRows, error: selectErr } = await supabase
    .from('members')
    .select('*')
    .eq('user_id', userId)
    .order('is_self', { ascending: false })
    .order('created_at', { ascending: true });

  if (selectErr) {
    return { members: [], error: selectErr.message };
  }

  const members = (existingRows ?? []) as Member[];
  if (members.length > 0) {
    return { members, error: null };
  }

  const cleanName = displayName.trim() || 'Me';
  const { data: created, error: insertErr } = await supabase
    .from('members')
    .insert({
      user_id: userId,
      name: cleanName,
      email: null,
      is_self: true,
    })
    .select('*')
    .single<Member>();

  if (insertErr) {
    // Handle race condition on unique index gracefully by re-fetching
    if (insertErr.code === '23505') {
      const { data: retryRows, error: retryErr } = await supabase
        .from('members')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: true });
      return {
        members: (retryRows ?? []) as Member[],
        error: retryErr?.message ?? null,
      };
    }
    return { members: [], error: insertErr.message };
  }

  return { members: created ? [created] : [], error: null };
}

export async function loadUserSplitsWorkspace(
  supabase: SupabaseClient,
  userId: string,
  targetCurrency: string,
  options?: { autoEnsureSelfName?: string; preloadedReceipts?: Receipt[] }
): Promise<{ data: SplitsWorkspaceData | null; error: string | null }> {
  let members: Member[] = [];
  let membersLoaded = false;

  if (options?.autoEnsureSelfName !== undefined) {
    const ensured = await ensureSelfMember(
      supabase,
      userId,
      options.autoEnsureSelfName
    );
    if (ensured.error) {
      return { data: null, error: ensured.error };
    }
    members = ensured.members;
    membersLoaded = true;
  }

  const [membersRes, groupsRes, sharesRes, receiptsRes] = await Promise.all([
    membersLoaded
      ? Promise.resolve({ data: members, error: null })
      : supabase
          .from('members')
          .select('*')
          .eq('user_id', userId)
          .order('is_self', { ascending: false })
          .order('created_at', { ascending: true }),
    supabase
      .from('split_groups')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false }),
    supabase
      .from('split_shares')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: true }),
    options?.preloadedReceipts !== undefined
      ? Promise.resolve({ data: options.preloadedReceipts, error: null })
      : supabase
          .from('receipts')
          .select(RECEIPT_LIST_COLUMNS)
          .eq('user_id', userId)
          .order('receipt_date', { ascending: false, nullsFirst: false }),
  ]);

  const errMsg =
    membersRes.error?.message ||
    groupsRes.error?.message ||
    sharesRes.error?.message ||
    receiptsRes.error?.message ||
    null;

  if (errMsg) {
    return { data: null, error: errMsg };
  }

  if (!membersLoaded) {
    members = (membersRes.data ?? []) as Member[];
  }
  const groups = (groupsRes.data ?? []) as SplitGroup[];
  const allShares = (sharesRes.data ?? []) as SplitShare[];
  const receipts =
    options?.preloadedReceipts !== undefined
      ? options.preloadedReceipts
      : normalizeReceiptListRows(
          receiptsRes.data as Array<Omit<Receipt, 'raw_extraction'>> | null
        );

  const sharesByGroup = new Map<string, SplitShare[]>();
  for (const s of allShares) {
    const arr = sharesByGroup.get(s.split_group_id) ?? [];
    arr.push(s);
    sharesByGroup.set(s.split_group_id, arr);
  }

  const splits: SplitGroupWithShares[] = groups.map((g) => ({
    ...g,
    shares: sharesByGroup.get(g.id) ?? [],
  }));

  const computation = computeBalances(
    receipts,
    splits,
    members,
    targetCurrency
  );

  return {
    data: {
      members,
      splits,
      receipts,
      targetCurrency,
      computation,
    },
    error: null,
  };
}

/**
 * Lightweight split loader for a single receipt on the Review screen.
 * Avoids scanning all user receipts and unrelated splits.
 */
export async function loadReceiptSplitForReview(
  supabase: SupabaseClient,
  userId: string,
  receiptId: string
): Promise<{
  members: Member[];
  split: SplitGroupWithShares | null;
}> {
  const [membersRes, groupRes] = await Promise.all([
    supabase
      .from('members')
      .select('*')
      .eq('user_id', userId)
      .order('is_self', { ascending: false })
      .order('created_at', { ascending: true }),
    supabase
      .from('split_groups')
      .select('*')
      .eq('user_id', userId)
      .eq('receipt_id', receiptId)
      .maybeSingle<SplitGroup>(),
  ]);

  const members = (membersRes.data ?? []) as Member[];
  const group = groupRes.data ?? null;
  if (!group) {
    return { members, split: null };
  }

  const { data: shareRows } = await supabase
    .from('split_shares')
    .select('*')
    .eq('user_id', userId)
    .eq('split_group_id', group.id)
    .order('created_at', { ascending: true });

  return {
    members,
    split: {
      ...group,
      shares: (shareRows ?? []) as SplitShare[],
    },
  };
}

/**
 * Re-evaluates a receipt's split after the receipt's total, currency, status, or conversion
 * was updated:
 * - Equal splits remain auto-recomputed (needs_attention = false if confirmed & converted).
 * - Custom splits stay reconciled if receipt original total still matches custom shares sum;
 *   otherwise sets needs_attention = true without silently modifying share amounts.
 */
export async function syncReceiptSplitAttention(
  supabase: SupabaseClient,
  userId: string,
  receipt: Receipt
): Promise<void> {
  const { data: group } = await supabase
    .from('split_groups')
    .select('*')
    .eq('receipt_id', receipt.id)
    .eq('user_id', userId)
    .maybeSingle<SplitGroup>();

  if (!group) return;

  const { data: shareRows } = await supabase
    .from('split_shares')
    .select('*')
    .eq('split_group_id', group.id)
    .eq('user_id', userId);

  const split: SplitGroupWithShares = {
    ...group,
    shares: (shareRows ?? []) as SplitShare[],
  };

  const check = checkSplitNeedsAttention(receipt, split);

  if (group.needs_attention !== check.needsAttention) {
    await supabase
      .from('split_groups')
      .update({ needs_attention: check.needsAttention })
      .eq('id', group.id)
      .eq('user_id', userId);
  }
}
