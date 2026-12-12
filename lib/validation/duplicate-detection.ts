import type { ValidationFlag } from '@/types/database';

export interface DuplicateCandidate {
  id: string;
  file_name: string;
  file_hash: string;
  merchant: string | null;
  receipt_date: string | null;
  total_amount: number | null;
  original_currency: string | null;
  created_at: string;
}

export interface DuplicateDetectionResult {
  duplicateOfId: string | null;
  matchType: 'file_hash' | 'content' | null;
  matchedReceiptName: string | null;
  flag: ValidationFlag | null;
}

/**
 * Normalizes a merchant string for content-based duplicate matching:
 * lowercase, trimmed, punctuation stripped, whitespace collapsed.
 */
export function normalizeMerchant(merchant: string | null | undefined): string {
  if (!merchant) return '';
  return merchant
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectDuplicateReceipt(
  target: DuplicateCandidate,
  candidates: DuplicateCandidate[]
): DuplicateDetectionResult {
  // Sort oldest-first so duplicate_of consistently points to the earliest receipt
  const ordered = [...candidates]
    .filter((c) => c.id !== target.id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  // (a) Exact SHA-256 file hash match
  const targetHash = target.file_hash.trim().toLowerCase();
  const hashMatch = ordered.find(
    (c) => c.file_hash.trim().toLowerCase() === targetHash
  );

  if (hashMatch) {
    return {
      duplicateOfId: hashMatch.id,
      matchType: 'file_hash',
      matchedReceiptName: hashMatch.file_name,
      flag: {
        code: 'POSSIBLE_DUPLICATE',
        severity: 'warning',
        field: 'duplicate_of',
        message: `Possible duplicate of "${hashMatch.file_name}" (identical file hash).`,
      },
    };
  }

  // (b) Content match: normalized merchant + receipt_date + total_amount + original_currency
  const targetMerchant = normalizeMerchant(target.merchant);
  const targetDate = target.receipt_date?.trim() || null;
  const targetAmount =
    target.total_amount !== null && target.total_amount !== undefined
      ? Number(target.total_amount)
      : null;
  const targetCurrency = target.original_currency?.trim().toUpperCase() || null;

  if (
    targetMerchant &&
    targetDate &&
    targetAmount !== null &&
    Number.isFinite(targetAmount) &&
    targetCurrency
  ) {
    const contentMatch = ordered.find((c) => {
      const candMerchant = normalizeMerchant(c.merchant);
      const candDate = c.receipt_date?.trim() || null;
      const candAmount =
        c.total_amount !== null && c.total_amount !== undefined
          ? Number(c.total_amount)
          : null;
      const candCurrency = c.original_currency?.trim().toUpperCase() || null;

      return (
        candMerchant === targetMerchant &&
        candDate === targetDate &&
        candAmount !== null &&
        Math.abs(candAmount - targetAmount) < 0.0001 &&
        candCurrency === targetCurrency
      );
    });

    if (contentMatch) {
      const displayLabel = contentMatch.merchant
        ? `${contentMatch.merchant} (${contentMatch.file_name})`
        : contentMatch.file_name;

      return {
        duplicateOfId: contentMatch.id,
        matchType: 'content',
        matchedReceiptName: contentMatch.file_name,
        flag: {
          code: 'POSSIBLE_DUPLICATE',
          severity: 'warning',
          field: 'duplicate_of',
          message: `Possible duplicate of "${displayLabel}" (matching merchant, date, amount, and currency).`,
        },
      };
    }
  }

  return {
    duplicateOfId: null,
    matchType: null,
    matchedReceiptName: null,
    flag: null,
  };
}
