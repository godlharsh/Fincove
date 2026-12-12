import type { Policy, PolicyType, Receipt } from '@/types/database';
import { convertAmount, type GetRateResult } from '@/lib/fx';
import { formatCurrency } from '@/lib/format';

export interface PolicyViolation {
  policy_id: string;
  policy_name: string;
  policy_type: PolicyType;
  policy_currency: string;
  receipt_id: string;
  severity: 'warning';
  reason: string;
  evaluated_amount: number | null;
  limit_amount: number | null;
}

export interface PolicyUnevaluated {
  policy_id: string;
  policy_name: string;
  receipt_id: string;
  code: string;
  reason: string;
}

export interface ReceiptPolicySummary {
  receipt_id: string;
  violations: PolicyViolation[];
  unevaluated: PolicyUnevaluated[];
}

export interface WorkspacePolicyEvaluation {
  totalPolicies: number;
  activePolicies: number;
  violations: PolicyViolation[];
  unevaluated: PolicyUnevaluated[];
  byReceiptId: Record<string, ReceiptPolicySummary>;
  countByPolicyId: Record<string, number>;
  violatingReceiptIds: string[];
}

export type PolicyRateResolver = (params: {
  from: string;
  to: string;
  date: string;
}) => Promise<GetRateResult>;

function normalizeCategory(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

function getEffectivePolicyCategory(policy: Policy): string | null {
  if (policy.type === 'meal_limit') return 'Meals';
  if (policy.type === 'category_limit' || policy.type === 'restricted_category') {
    return policy.category?.trim() || null;
  }
  return null;
}

/**
 * Pure policy evaluation engine.
 * - Evaluates only active policies against non-failed receipts.
 * - Equal to limit is allowed (strictly `evaluatedAmount > limitAmount`).
 * - Compares amounts in the policy's currency: uses receipt.converted_amount when
 *   policy currency matches receipt.target_currency; otherwise converts the ORIGINAL
 *   amount to the policy currency via `resolveRate` (deduplicated by pair + date).
 * - If rate is unavailable or missing currency/date, records `unevaluated` ("could not evaluate").
 */
export async function evaluatePolicies(
  receipts: Receipt[],
  policies: Policy[],
  options?: { resolveRate?: PolicyRateResolver }
): Promise<WorkspacePolicyEvaluation> {
  const activePoliciesList = policies.filter((p) => p.is_active);
  const byReceiptId: Record<string, ReceiptPolicySummary> = {};
  const countByPolicyId: Record<string, number> = {};
  const violations: PolicyViolation[] = [];
  const unevaluated: PolicyUnevaluated[] = [];
  const violatingSet = new Set<string>();

  for (const p of policies) {
    countByPolicyId[p.id] = 0;
  }

  for (const r of receipts) {
    byReceiptId[r.id] = {
      receipt_id: r.id,
      violations: [],
      unevaluated: [],
    };
  }

  if (activePoliciesList.length === 0) {
    return {
      totalPolicies: policies.length,
      activePolicies: 0,
      violations: [],
      unevaluated: [],
      byReceiptId,
      countByPolicyId,
      violatingReceiptIds: [],
    };
  }

  // Per-run dedupe cache by (from, to, date) so repeated pairs across receipts/policies hit once
  const rateMemo = new Map<string, Promise<GetRateResult>>();
  const resolveRateDeduplicated = (
    from: string,
    to: string,
    date: string
  ): Promise<GetRateResult> => {
    const key = `${from}:${to}:${date}`;
    const existing = rateMemo.get(key);
    if (existing) return existing;

    if (from === to) {
      const idPromise: Promise<GetRateResult> = Promise.resolve({
        ok: true,
        rate: 1,
        rateDate: date,
        source: 'identity',
        cached: false,
      });
      rateMemo.set(key, idPromise);
      return idPromise;
    }

    if (!options?.resolveRate) {
      const missingPromise: Promise<GetRateResult> = Promise.resolve({
        ok: false,
        code: 'API_ERROR',
        message: 'Exchange rate service unavailable.',
      });
      rateMemo.set(key, missingPromise);
      return missingPromise;
    }

    const promise = options.resolveRate({ from, to, date });
    rateMemo.set(key, promise);
    return promise;
  };

  // Pre-collect and resolve all unique cross-currency (from, to, date) pairs in parallel
  // so evaluations with many receipts do not issue sequential FX/DB round-trips.
  const prefetchPromises: Array<Promise<GetRateResult>> = [];
  for (const receipt of receipts) {
    if (receipt.status === 'failed') continue;
    if (
      receipt.total_amount === null ||
      receipt.total_amount === undefined ||
      !Number.isFinite(Number(receipt.total_amount))
    ) {
      continue;
    }
    const receiptCategoryNorm = normalizeCategory(receipt.category);
    const originalCurrency = receipt.original_currency?.trim().toUpperCase() || null;
    const targetCurrency = receipt.target_currency?.trim().toUpperCase() || null;

    for (const policy of activePoliciesList) {
      if (policy.type === 'restricted_category') continue;
      const targetCategory = getEffectivePolicyCategory(policy);
      if (
        targetCategory &&
        (!receiptCategoryNorm ||
          receiptCategoryNorm !== normalizeCategory(targetCategory))
      ) {
        continue;
      }
      if (
        policy.limit_amount === null ||
        policy.limit_amount === undefined ||
        !Number.isFinite(Number(policy.limit_amount))
      ) {
        continue;
      }
      const policyCurrency = (policy.currency || 'INR').trim().toUpperCase();
      const hasConvertedMatch =
        targetCurrency === policyCurrency &&
        receipt.converted_amount !== null &&
        receipt.converted_amount !== undefined &&
        Number.isFinite(Number(receipt.converted_amount));

      if (
        !hasConvertedMatch &&
        originalCurrency &&
        originalCurrency !== policyCurrency &&
        receipt.receipt_date
      ) {
        prefetchPromises.push(
          resolveRateDeduplicated(
            originalCurrency,
            policyCurrency,
            receipt.receipt_date
          )
        );
      }
    }
  }
  if (prefetchPromises.length > 0) {
    await Promise.all(prefetchPromises);
  }

  for (const receipt of receipts) {
    if (receipt.status === 'failed') continue;

    const receiptSummary = byReceiptId[receipt.id];
    const receiptCategoryNorm = normalizeCategory(receipt.category);

    for (const policy of activePoliciesList) {
      const policyCurrency = (policy.currency || 'INR').trim().toUpperCase();
      const targetCategory = getEffectivePolicyCategory(policy);

      if (targetCategory) {
        if (!receiptCategoryNorm || receiptCategoryNorm !== normalizeCategory(targetCategory)) {
          continue;
        }
      }

      if (policy.type === 'restricted_category') {
        const amountLabel =
          receipt.total_amount !== null && receipt.total_amount !== undefined
            ? ` (${formatCurrency(Number(receipt.total_amount), receipt.original_currency)})`
            : '';
        const violation: PolicyViolation = {
          policy_id: policy.id,
          policy_name: policy.name,
          policy_type: policy.type,
          policy_currency: policyCurrency,
          receipt_id: receipt.id,
          severity: 'warning',
          reason: `Category "${receipt.category ?? targetCategory}" is restricted by "${policy.name}"${amountLabel}.`,
          evaluated_amount: null,
          limit_amount: null,
        };
        violations.push(violation);
        receiptSummary.violations.push(violation);
        countByPolicyId[policy.id] = (countByPolicyId[policy.id] ?? 0) + 1;
        violatingSet.add(receipt.id);
        continue;
      }

      // Limit policies: total_limit, meal_limit, category_limit
      if (
        policy.limit_amount === null ||
        policy.limit_amount === undefined ||
        !Number.isFinite(Number(policy.limit_amount))
      ) {
        continue;
      }

      if (
        receipt.total_amount === null ||
        receipt.total_amount === undefined ||
        !Number.isFinite(Number(receipt.total_amount))
      ) {
        continue;
      }

      const limitAmount = Number(policy.limit_amount);
      const originalAmount = Number(receipt.total_amount);
      const originalCurrency = receipt.original_currency?.trim().toUpperCase() || null;
      const targetCurrency = receipt.target_currency?.trim().toUpperCase() || null;

      let amountInPolicyCurrency: number | null = null;

      if (
        targetCurrency === policyCurrency &&
        receipt.converted_amount !== null &&
        receipt.converted_amount !== undefined &&
        Number.isFinite(Number(receipt.converted_amount))
      ) {
        amountInPolicyCurrency = Number(receipt.converted_amount);
      } else if (originalCurrency === policyCurrency) {
        amountInPolicyCurrency = originalAmount;
      } else {
        if (!originalCurrency || !receipt.receipt_date) {
          const item: PolicyUnevaluated = {
            policy_id: policy.id,
            policy_name: policy.name,
            receipt_id: receipt.id,
            code: 'MISSING_FX_INPUTS',
            reason: `Could not evaluate "${policy.name}": missing original currency or receipt date to convert to ${policyCurrency}.`,
          };
          unevaluated.push(item);
          receiptSummary.unevaluated.push(item);
          continue;
        }

        const rateResult = await resolveRateDeduplicated(
          originalCurrency,
          policyCurrency,
          receipt.receipt_date
        );

        if (!rateResult.ok) {
          const item: PolicyUnevaluated = {
            policy_id: policy.id,
            policy_name: policy.name,
            receipt_id: receipt.id,
            code: rateResult.code,
            reason: `Could not evaluate "${policy.name}": ${rateResult.message}`,
          };
          unevaluated.push(item);
          receiptSummary.unevaluated.push(item);
          continue;
        }

        amountInPolicyCurrency = convertAmount(
          originalAmount,
          rateResult.rate,
          policyCurrency
        );
      }

      // Strictly greater than limit; equal to limit is allowed
      if (amountInPolicyCurrency > limitAmount) {
        const evaluatedFormatted = formatCurrency(
          amountInPolicyCurrency,
          policyCurrency
        );
        const limitFormatted = formatCurrency(limitAmount, policyCurrency);
        const originalSuffix =
          originalCurrency && originalCurrency !== policyCurrency
            ? ` (${formatCurrency(originalAmount, originalCurrency)})`
            : '';

        const violation: PolicyViolation = {
          policy_id: policy.id,
          policy_name: policy.name,
          policy_type: policy.type,
          policy_currency: policyCurrency,
          receipt_id: receipt.id,
          severity: 'warning',
          reason: `${evaluatedFormatted}${originalSuffix} exceeds ${limitFormatted} limit.`,
          evaluated_amount: amountInPolicyCurrency,
          limit_amount: limitAmount,
        };
        violations.push(violation);
        receiptSummary.violations.push(violation);
        countByPolicyId[policy.id] = (countByPolicyId[policy.id] ?? 0) + 1;
        violatingSet.add(receipt.id);
      }
    }
  }

  return {
    totalPolicies: policies.length,
    activePolicies: activePoliciesList.length,
    violations,
    unevaluated,
    byReceiptId,
    countByPolicyId,
    violatingReceiptIds: Array.from(violatingSet),
  };
}
