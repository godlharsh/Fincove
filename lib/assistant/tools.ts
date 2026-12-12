import { z } from 'zod';
import { Type, type FunctionDeclaration } from '@google/genai';
import type { Policy, Receipt } from '@/types/database';
import type { AnalyticsFilters, DateRangeFilter } from '@/types';
import {
  getSpendingSummary,
  isValidIsoDate,
  partitionReceipts,
  spendingByCategory,
  spendingByMerchant,
  spendingOverTime,
} from '@/lib/analytics';
import { RECEIPT_CATEGORIES } from '@/lib/validation/schemas';
import type { WorkspacePolicyEvaluation } from '@/lib/policies';
import type { BalancesComputation } from '@/lib/splits';
import { formatCurrency } from '@/lib/format';
import type {
  AssistantFigure,
  AssistantInterpretedRange,
  AssistantSource,
} from './types';

export const ASSISTANT_TOOL_NAMES = [
  'get_spending_summary',
  'spending_by_category',
  'spending_by_merchant',
  'spending_over_time',
  'list_receipts',
  'get_policy_violations',
  'compare_periods',
  'get_split_balances',
] as const;

export type AssistantToolName = (typeof ASSISTANT_TOOL_NAMES)[number];

const isoDateOrNull = z
  .string()
  .trim()
  .nullable()
  .optional()
  .transform((v) => (v && v.length > 0 ? v : null))
  .refine((v) => v === null || isValidIsoDate(v), {
    message: 'Date must be a valid calendar date in YYYY-MM-DD format.',
  });

function validateOrderedRange(
  start: string | null,
  end: string | null
): { ok: true } | { ok: false; error: string } {
  if (start && end && start > end) {
    return {
      ok: false,
      error: `start_date (${start}) must not be after end_date (${end}).`,
    };
  }
  return { ok: true };
}

export const getSpendingSummaryArgsSchema = z.object({
  start_date: isoDateOrNull,
  end_date: isoDateOrNull,
  category: z.string().trim().nullable().optional(),
  merchant: z.string().trim().nullable().optional(),
  currency: z.string().trim().nullable().optional(),
});

export const spendingByCategoryArgsSchema = z.object({
  start_date: isoDateOrNull,
  end_date: isoDateOrNull,
});

export const spendingByMerchantArgsSchema = z.object({
  start_date: isoDateOrNull,
  end_date: isoDateOrNull,
  limit: z.number().int().min(1).max(50).optional().default(10),
});

export const spendingOverTimeArgsSchema = z.object({
  start_date: isoDateOrNull,
  end_date: isoDateOrNull,
  granularity: z
    .enum(['daily', 'weekly', 'monthly', 'auto'])
    .optional()
    .default('auto'),
});

export const listReceiptsArgsSchema = z.object({
  start_date: isoDateOrNull,
  end_date: isoDateOrNull,
  category: z.string().trim().nullable().optional(),
  merchant: z.string().trim().nullable().optional(),
  min_amount: z.number().finite().nullable().optional(),
  max_amount: z.number().finite().nullable().optional(),
  limit: z.number().int().min(1).max(50).optional().default(20),
});

export const getPolicyViolationsArgsSchema = z.object({});

export const comparePeriodsArgsSchema = z.object({
  start_a: z
    .string()
    .trim()
    .refine((v) => isValidIsoDate(v), 'start_a must be valid YYYY-MM-DD.'),
  end_a: z
    .string()
    .trim()
    .refine((v) => isValidIsoDate(v), 'end_a must be valid YYYY-MM-DD.'),
  start_b: z
    .string()
    .trim()
    .refine((v) => isValidIsoDate(v), 'start_b must be valid YYYY-MM-DD.'),
  end_b: z
    .string()
    .trim()
    .refine((v) => isValidIsoDate(v), 'end_b must be valid YYYY-MM-DD.'),
  category: z.string().trim().nullable().optional(),
});

export const ASSISTANT_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'get_spending_summary',
    description:
      'Get total confirmed spending, receipt count, average, top category, and excluded counts for a date range with optional category, merchant, or original currency filters.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        start_date: {
          type: Type.STRING,
          nullable: true,
          description: 'Start receipt_date (YYYY-MM-DD), or null for all time.',
        },
        end_date: {
          type: Type.STRING,
          nullable: true,
          description: 'End receipt_date (YYYY-MM-DD), or null for all time.',
        },
        category: {
          type: Type.STRING,
          nullable: true,
          description: `Optional category (${RECEIPT_CATEGORIES.join(', ')}).`,
        },
        merchant: {
          type: Type.STRING,
          nullable: true,
          description: 'Optional merchant name filter.',
        },
        currency: {
          type: Type.STRING,
          nullable: true,
          description: 'Optional 3-letter original currency code (e.g. USD, EUR).',
        },
      },
    },
  },
  {
    name: 'spending_by_category',
    description:
      'Get spending breakdown by expense category (total, share %, receipt count) for a receipt_date range.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        start_date: { type: Type.STRING, nullable: true },
        end_date: { type: Type.STRING, nullable: true },
      },
    },
  },
  {
    name: 'spending_by_merchant',
    description:
      'Get top merchants ranked by confirmed spending total for a receipt_date range.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        start_date: { type: Type.STRING, nullable: true },
        end_date: { type: Type.STRING, nullable: true },
        limit: { type: Type.INTEGER, description: 'Max merchants to return (1-50, default 10).' },
      },
    },
  },
  {
    name: 'spending_over_time',
    description:
      'Get spending grouped into daily, weekly (Mon-Sun), or monthly buckets over a receipt_date range.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        start_date: { type: Type.STRING, nullable: true },
        end_date: { type: Type.STRING, nullable: true },
        granularity: {
          type: Type.STRING,
          enum: ['daily', 'weekly', 'monthly', 'auto'],
        },
      },
    },
  },
  {
    name: 'list_receipts',
    description:
      'List matching confirmed receipts with receipt_id, merchant, date, converted amount, and category.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        start_date: { type: Type.STRING, nullable: true },
        end_date: { type: Type.STRING, nullable: true },
        category: { type: Type.STRING, nullable: true },
        merchant: { type: Type.STRING, nullable: true },
        min_amount: { type: Type.NUMBER, nullable: true },
        max_amount: { type: Type.NUMBER, nullable: true },
        limit: { type: Type.INTEGER, description: 'Max receipts (1-50, default 20).' },
      },
    },
  },
  {
    name: 'get_policy_violations',
    description:
      'Get all active expense policy violations computed across non-failed receipts.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'compare_periods',
    description:
      'Compare confirmed spending between period A (start_a..end_a) and period B (start_b..end_b), optionally filtered by category.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        start_a: { type: Type.STRING, description: 'Period A start YYYY-MM-DD' },
        end_a: { type: Type.STRING, description: 'Period A end YYYY-MM-DD' },
        start_b: { type: Type.STRING, description: 'Period B start YYYY-MM-DD' },
        end_b: { type: Type.STRING, description: 'Period B end YYYY-MM-DD' },
        category: { type: Type.STRING, nullable: true },
      },
      required: ['start_a', 'end_a', 'start_b', 'end_b'],
    },
  },
  {
    name: 'get_split_balances',
    description:
      'Get member split balances (paid, share, net balance) and who-owes-whom settle-up transfers across confirmed split receipts.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
];

function buildDateRangeFilter(
  startDate: string | null,
  endDate: string | null
): DateRangeFilter {
  if (!startDate && !endDate) {
    return { key: 'all' };
  }
  return { key: 'custom', from: startDate, to: endDate };
}

function formatRangeLabel(
  startDate: string | null,
  endDate: string | null
): string {
  if (startDate && endDate) return `${startDate} to ${endDate}`;
  if (startDate) return `From ${startDate}`;
  if (endDate) return `Through ${endDate}`;
  return 'All time';
}

function normalizeCategoryArg(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim().toLowerCase();
  const matched = RECEIPT_CATEGORIES.find((c) => c.toLowerCase() === trimmed);
  return matched ?? raw.trim();
}

function filterByMerchantQuery(
  receipts: Receipt[],
  merchantQuery: string | null | undefined
): Receipt[] {
  if (!merchantQuery || !merchantQuery.trim()) return receipts;
  const needle = merchantQuery.trim().toLowerCase();
  const exact = receipts.filter(
    (r) => (r.merchant ?? '').trim().toLowerCase() === needle
  );
  if (exact.length > 0) return exact;
  return receipts.filter((r) =>
    (r.merchant ?? '').trim().toLowerCase().includes(needle)
  );
}

export interface AssistantToolContext {
  receipts: Receipt[];
  policies: Policy[];
  evaluation: WorkspacePolicyEvaluation;
  splitComputation?: BalancesComputation | null;
  targetCurrency: string;
}

export interface AssistantToolExecution {
  toolName: AssistantToolName;
  args: Record<string, unknown>;
  modelPayload: Record<string, unknown>;
  tokenMap: Record<string, string>;
  figures: AssistantFigure[];
  receiptIds: string[];
  interpretedRange: AssistantInterpretedRange;
  excluded: {
    awaitingReview: number;
    conversionFailed: number;
    totalExcluded: number;
  };
  deterministicSummary: string;
  filterQuery: string;
}

function buildFilterQuery(params: {
  startDate?: string | null;
  endDate?: string | null;
  category?: string | null;
  merchant?: string | null;
  currency?: string | null;
  receiptIds?: string[];
  status?: string;
}): string {
  const qs = new URLSearchParams();
  if (params.category) qs.set('category', params.category);
  if (params.merchant) qs.set('merchant', params.merchant);
  if (params.currency) qs.set('currency', params.currency);
  if (params.startDate) qs.set('from_date', params.startDate);
  if (params.endDate) qs.set('to_date', params.endDate);
  if (params.status) qs.set('status', params.status);
  if (
    !params.category &&
    !params.merchant &&
    !params.currency &&
    !params.startDate &&
    !params.endDate &&
    params.receiptIds &&
    params.receiptIds.length > 0 &&
    params.receiptIds.length <= 25
  ) {
    qs.set('ids', params.receiptIds.join(','));
  }
  return qs.toString();
}

export function executeAssistantTool(
  rawName: string,
  rawArgs: unknown,
  ctx: AssistantToolContext
):
  | { ok: true; execution: AssistantToolExecution }
  | { ok: false; error: string } {
  const { receipts, evaluation, targetCurrency } = ctx;

  if (rawName === 'get_spending_summary') {
    const parsed = getSpendingSummaryArgsSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message || 'Invalid summary arguments.',
      };
    }
    const { start_date, end_date, currency } = parsed.data;
    const category = normalizeCategoryArg(parsed.data.category);
    const merchantQuery = parsed.data.merchant?.trim() || null;

    const orderCheck = validateOrderedRange(start_date, end_date);
    if (!orderCheck.ok) return orderCheck;

    const scopedReceipts = merchantQuery
      ? filterByMerchantQuery(receipts, merchantQuery)
      : receipts;

    const filters: AnalyticsFilters = {
      dateRange: buildDateRangeFilter(start_date, end_date),
      targetCurrency,
      category,
      originalCurrency: currency?.trim().toUpperCase() || null,
    };

    const summary = getSpendingSummary(scopedReceipts, filters);
    const partitioned = partitionReceipts(scopedReceipts, filters);
    // Excluded counts always come from full workspace receipts so awaiting review items are never hidden
    const workspaceExcluded = partitionReceipts(receipts, {
      dateRange: filters.dateRange,
      targetCurrency,
    }).excludedSummary;

    const totalFormatted = formatCurrency(summary.totalConverted, targetCurrency);
    const avgFormatted = formatCurrency(summary.averagePerReceipt, targetCurrency);
    const topCatTotal = summary.topCategory
      ? formatCurrency(summary.topCategory.amount, targetCurrency)
      : '—';
    const topCatShare = summary.topCategory
      ? `${summary.topCategory.percent}%`
      : '0%';

    const tokenMap: Record<string, string> = {
      'summary.total': totalFormatted,
      'summary.count': String(summary.receiptCount),
      'summary.average': avgFormatted,
      'summary.top_category': summary.topCategory?.category ?? 'None',
      'summary.top_category_total': topCatTotal,
      'summary.top_category_share': topCatShare,
      'excluded.awaiting_review': String(workspaceExcluded.awaitingReviewCount),
      'excluded.conversion_failed': String(workspaceExcluded.conversionFailedCount),
      'excluded.total': String(workspaceExcluded.totalExcluded),
    };

    const rangeLabel = formatRangeLabel(start_date, end_date);
    const receiptIds = partitioned.included.map((r) => r.id);
    const scopeText = [category, merchantQuery, currency?.toUpperCase()]
      .filter(Boolean)
      .join(', ');

    const deterministicSummary =
      summary.receiptCount === 0
        ? `No confirmed receipts found for ${rangeLabel}${scopeText ? ` (${scopeText})` : ''}. Basis: 0 confirmed receipts (${workspaceExcluded.awaitingReviewCount} awaiting review, ${workspaceExcluded.conversionFailedCount} conversion failed not included).`
        : `Total confirmed spending for ${rangeLabel}${scopeText ? ` (${scopeText})` : ''} is ${totalFormatted} across ${summary.receiptCount} receipt${summary.receiptCount === 1 ? '' : 's'} (average ${avgFormatted}${summary.topCategory ? `; top category: ${summary.topCategory.category} at ${topCatTotal}, ${topCatShare}` : ''}).`;

    return {
      ok: true,
      execution: {
        toolName: 'get_spending_summary',
        args: parsed.data,
        modelPayload: {
          interpreted_range: { start_date, end_date, label: rangeLabel },
          filters: { category, merchant: merchantQuery, original_currency: currency ?? null },
          target_currency: targetCurrency,
          has_data: summary.receiptCount > 0,
          top_category: summary.topCategory?.category ?? null,
          receipt_ids: receiptIds,
          placeholder_tokens: {
            total: '{{summary.total}}',
            receipt_count: '{{summary.count}}',
            average: '{{summary.average}}',
            top_category_name: '{{summary.top_category}}',
            top_category_total: '{{summary.top_category_total}}',
            top_category_share: '{{summary.top_category_share}}',
            excluded_awaiting_review: '{{excluded.awaiting_review}}',
            excluded_conversion_failed: '{{excluded.conversion_failed}}',
          },
        },
        tokenMap,
        figures: [
          { label: 'Total Spend', value: totalFormatted },
          { label: 'Confirmed Receipts', value: String(summary.receiptCount) },
          ...(summary.receiptCount > 0
            ? [{ label: 'Average', value: avgFormatted }]
            : []),
        ],
        receiptIds,
        interpretedRange: { start_date, end_date, label: rangeLabel },
        excluded: {
          awaitingReview: workspaceExcluded.awaitingReviewCount,
          conversionFailed: workspaceExcluded.conversionFailedCount,
          totalExcluded: workspaceExcluded.totalExcluded,
        },
        deterministicSummary,
        filterQuery: buildFilterQuery({
          startDate: start_date,
          endDate: end_date,
          category,
          merchant: merchantQuery,
          currency: currency?.trim().toUpperCase() || null,
          status: 'confirmed',
        }),
      },
    };
  }

  if (rawName === 'spending_by_category') {
    const parsed = spendingByCategoryArgsSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message || 'Invalid category arguments.',
      };
    }
    const { start_date, end_date } = parsed.data;
    const orderCheck = validateOrderedRange(start_date, end_date);
    if (!orderCheck.ok) return orderCheck;

    const filters: AnalyticsFilters = {
      dateRange: buildDateRangeFilter(start_date, end_date),
      targetCurrency,
    };
    const summary = getSpendingSummary(receipts, filters);
    const categories = spendingByCategory(receipts, filters);
    const partitioned = partitionReceipts(receipts, filters);

    const tokenMap: Record<string, string> = {
      'summary.total': formatCurrency(summary.totalConverted, targetCurrency),
      'summary.count': String(summary.receiptCount),
      'excluded.awaiting_review': String(summary.excluded.awaitingReviewCount),
      'excluded.conversion_failed': String(summary.excluded.conversionFailedCount),
      'excluded.total': String(summary.excluded.totalExcluded),
    };

    const catHints = categories.map((c, idx) => {
      const totalStr = formatCurrency(c.amount, targetCurrency);
      const shareStr = `${c.percent}%`;
      const countStr = String(c.count);
      tokenMap[`category.${c.category}.total`] = totalStr;
      tokenMap[`category.${c.category}.share`] = shareStr;
      tokenMap[`category.${c.category}.count`] = countStr;
      tokenMap[`category.${idx}.name`] = c.category;
      tokenMap[`category.${idx}.total`] = totalStr;
      tokenMap[`category.${idx}.share`] = shareStr;
      tokenMap[`category.${idx}.count`] = countStr;
      return {
        rank: idx + 1,
        category: c.category,
        placeholders: {
          name: `{{category.${idx}.name}}`,
          total: `{{category.${c.category}.total}}`,
          share: `{{category.${c.category}.share}}`,
          count: `{{category.${c.category}.count}}`,
        },
      };
    });

    const rangeLabel = formatRangeLabel(start_date, end_date);
    const receiptIds = partitioned.included.map((r) => r.id);
    const deterministicSummary =
      categories.length === 0
        ? `No confirmed category spending found for ${rangeLabel}.`
        : `Spending by category for ${rangeLabel} (total ${tokenMap['summary.total']} across ${summary.receiptCount} receipts): ${categories
            .map(
              (c) =>
                `${c.category}: ${formatCurrency(c.amount, targetCurrency)} (${c.percent}%, ${c.count})`
            )
            .join('; ')}.`;

    return {
      ok: true,
      execution: {
        toolName: 'spending_by_category',
        args: parsed.data,
        modelPayload: {
          interpreted_range: { start_date, end_date, label: rangeLabel },
          target_currency: targetCurrency,
          has_data: categories.length > 0,
          total_placeholder: '{{summary.total}}',
          count_placeholder: '{{summary.count}}',
          categories: catHints,
          receipt_ids: receiptIds,
        },
        tokenMap,
        figures: categories.slice(0, 4).map((c) => ({
          label: `${c.category} (${c.percent}%)`,
          value: formatCurrency(c.amount, targetCurrency),
        })),
        receiptIds,
        interpretedRange: { start_date, end_date, label: rangeLabel },
        excluded: {
          awaitingReview: summary.excluded.awaitingReviewCount,
          conversionFailed: summary.excluded.conversionFailedCount,
          totalExcluded: summary.excluded.totalExcluded,
        },
        deterministicSummary,
        filterQuery: buildFilterQuery({
          startDate: start_date,
          endDate: end_date,
          status: 'confirmed',
        }),
      },
    };
  }

  if (rawName === 'spending_by_merchant') {
    const parsed = spendingByMerchantArgsSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message || 'Invalid merchant arguments.',
      };
    }
    const { start_date, end_date, limit } = parsed.data;
    const orderCheck = validateOrderedRange(start_date, end_date);
    if (!orderCheck.ok) return orderCheck;

    const filters: AnalyticsFilters = {
      dateRange: buildDateRangeFilter(start_date, end_date),
      targetCurrency,
    };
    const summary = getSpendingSummary(receipts, filters);
    const merchants = spendingByMerchant(receipts, filters, limit);
    const partitioned = partitionReceipts(receipts, filters);

    const tokenMap: Record<string, string> = {
      'summary.total': formatCurrency(summary.totalConverted, targetCurrency),
      'summary.count': String(summary.receiptCount),
      'excluded.awaiting_review': String(summary.excluded.awaitingReviewCount),
      'excluded.conversion_failed': String(summary.excluded.conversionFailedCount),
      'excluded.total': String(summary.excluded.totalExcluded),
    };

    const merchantHints = merchants.map((m, idx) => {
      const totalStr = formatCurrency(m.amount, targetCurrency);
      const countStr = String(m.count);
      tokenMap[`merchant.${idx}.name`] = m.merchant;
      tokenMap[`merchant.${idx}.total`] = totalStr;
      tokenMap[`merchant.${idx}.count`] = countStr;
      return {
        rank: idx + 1,
        merchant_label: m.merchant,
        placeholders: {
          name: `{{merchant.${idx}.name}}`,
          total: `{{merchant.${idx}.total}}`,
          count: `{{merchant.${idx}.count}}`,
        },
      };
    });

    const rangeLabel = formatRangeLabel(start_date, end_date);
    const receiptIds = partitioned.included.map((r) => r.id);
    const deterministicSummary =
      merchants.length === 0
        ? `No confirmed merchant spending found for ${rangeLabel}.`
        : `Top merchants for ${rangeLabel}: ${merchants
            .slice(0, 5)
            .map(
              (m, i) =>
                `${i + 1}. ${m.merchant}: ${formatCurrency(m.amount, targetCurrency)} (${m.count} receipt${m.count === 1 ? '' : 's'})`
            )
            .join('; ')}.`;

    return {
      ok: true,
      execution: {
        toolName: 'spending_by_merchant',
        args: parsed.data,
        modelPayload: {
          interpreted_range: { start_date, end_date, label: rangeLabel },
          target_currency: targetCurrency,
          has_data: merchants.length > 0,
          total_placeholder: '{{summary.total}}',
          count_placeholder: '{{summary.count}}',
          merchants: merchantHints,
          receipt_ids: receiptIds,
        },
        tokenMap,
        figures: merchants.slice(0, 3).map((m) => ({
          label: m.merchant,
          value: formatCurrency(m.amount, targetCurrency),
        })),
        receiptIds,
        interpretedRange: { start_date, end_date, label: rangeLabel },
        excluded: {
          awaitingReview: summary.excluded.awaitingReviewCount,
          conversionFailed: summary.excluded.conversionFailedCount,
          totalExcluded: summary.excluded.totalExcluded,
        },
        deterministicSummary,
        filterQuery: buildFilterQuery({
          startDate: start_date,
          endDate: end_date,
          status: 'confirmed',
        }),
      },
    };
  }

  if (rawName === 'spending_over_time') {
    const parsed = spendingOverTimeArgsSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message || 'Invalid time-series arguments.',
      };
    }
    const { start_date, end_date, granularity } = parsed.data;
    const orderCheck = validateOrderedRange(start_date, end_date);
    if (!orderCheck.ok) return orderCheck;

    const filters: AnalyticsFilters = {
      dateRange: buildDateRangeFilter(start_date, end_date),
      targetCurrency,
    };
    const summary = getSpendingSummary(receipts, filters);
    const series = spendingOverTime(receipts, filters, granularity);
    const partitioned = partitionReceipts(receipts, filters);

    const tokenMap: Record<string, string> = {
      'summary.total': formatCurrency(summary.totalConverted, targetCurrency),
      'summary.count': String(summary.receiptCount),
      'excluded.awaiting_review': String(summary.excluded.awaitingReviewCount),
      'excluded.conversion_failed': String(summary.excluded.conversionFailedCount),
      'excluded.total': String(summary.excluded.totalExcluded),
    };

    const nonEmptyOrRecent = series.buckets.filter(
      (b) => b.count > 0 || series.buckets.length <= 14
    );
    const bucketHints = nonEmptyOrRecent.slice(-24).map((b, idx) => {
      const totalStr = formatCurrency(b.amount, targetCurrency);
      tokenMap[`series.${idx}.label`] = b.label;
      tokenMap[`series.${idx}.total`] = totalStr;
      tokenMap[`series.${idx}.count`] = String(b.count);
      return {
        start_date: b.startDate,
        end_date: b.endDate,
        placeholders: {
          label: `{{series.${idx}.label}}`,
          total: `{{series.${idx}.total}}`,
          count: `{{series.${idx}.count}}`,
        },
      };
    });

    const rangeLabel = formatRangeLabel(start_date, end_date);
    const receiptIds = partitioned.included.map((r) => r.id);
    const activeBuckets = series.buckets.filter((b) => b.count > 0);
    const deterministicSummary =
      activeBuckets.length === 0
        ? `No confirmed spending found for ${rangeLabel}.`
        : `${series.granularity} spending for ${rangeLabel} (total ${tokenMap['summary.total']}): ${activeBuckets
            .map(
              (b) =>
                `${b.label}: ${formatCurrency(b.amount, targetCurrency)} (${b.count})`
            )
            .join('; ')}.`;

    return {
      ok: true,
      execution: {
        toolName: 'spending_over_time',
        args: parsed.data,
        modelPayload: {
          interpreted_range: { start_date, end_date, label: rangeLabel },
          granularity: series.granularity,
          target_currency: targetCurrency,
          has_data: activeBuckets.length > 0,
          total_placeholder: '{{summary.total}}',
          count_placeholder: '{{summary.count}}',
          buckets: bucketHints,
          receipt_ids: receiptIds,
        },
        tokenMap,
        figures: [
          { label: 'Total Spend', value: tokenMap['summary.total'] },
          { label: 'Confirmed Receipts', value: String(summary.receiptCount) },
        ],
        receiptIds,
        interpretedRange: { start_date, end_date, label: rangeLabel },
        excluded: {
          awaitingReview: summary.excluded.awaitingReviewCount,
          conversionFailed: summary.excluded.conversionFailedCount,
          totalExcluded: summary.excluded.totalExcluded,
        },
        deterministicSummary,
        filterQuery: buildFilterQuery({
          startDate: start_date,
          endDate: end_date,
          status: 'confirmed',
        }),
      },
    };
  }

  if (rawName === 'list_receipts') {
    const parsed = listReceiptsArgsSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message || 'Invalid list arguments.',
      };
    }
    const { start_date, end_date, min_amount, max_amount, limit } = parsed.data;
    const category = normalizeCategoryArg(parsed.data.category);
    const merchantQuery = parsed.data.merchant?.trim() || null;

    const orderCheck = validateOrderedRange(start_date, end_date);
    if (!orderCheck.ok) return orderCheck;

    const scoped = merchantQuery
      ? filterByMerchantQuery(receipts, merchantQuery)
      : receipts;

    const filters: AnalyticsFilters = {
      dateRange: buildDateRangeFilter(start_date, end_date),
      targetCurrency,
      category,
    };

    const partitioned = partitionReceipts(scoped, filters);
    const workspaceExcluded = partitionReceipts(receipts, {
      dateRange: filters.dateRange,
      targetCurrency,
    }).excludedSummary;

    const matching = partitioned.included
      .filter((r) => {
        const amt = Number(r.converted_amount);
        if (min_amount !== null && min_amount !== undefined && amt < min_amount) {
          return false;
        }
        if (max_amount !== null && max_amount !== undefined && amt > max_amount) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const da = a.receipt_date ?? '';
        const db = b.receipt_date ?? '';
        if (da !== db) return db.localeCompare(da);
        return b.created_at.localeCompare(a.created_at);
      });

    const sliced = matching.slice(0, limit);
    const totalSum = matching.reduce(
      (sum, r) => sum + Number(r.converted_amount ?? 0),
      0
    );

    const tokenMap: Record<string, string> = {
      'summary.total': formatCurrency(totalSum, targetCurrency),
      'summary.count': String(matching.length),
      'list.matching_count': String(matching.length),
      'list.returned_count': String(sliced.length),
      'excluded.awaiting_review': String(workspaceExcluded.awaitingReviewCount),
      'excluded.conversion_failed': String(workspaceExcluded.conversionFailedCount),
      'excluded.total': String(workspaceExcluded.totalExcluded),
    };

    const rowHints = sliced.map((r, idx) => {
      const merch = r.merchant?.trim() || r.file_name;
      const amtStr = formatCurrency(Number(r.converted_amount), targetCurrency);
      const dateStr = r.receipt_date ?? '—';
      const catStr = r.category ?? 'Uncategorized';
      tokenMap[`receipt.${idx}.merchant`] = merch;
      tokenMap[`receipt.${idx}.amount`] = amtStr;
      tokenMap[`receipt.${idx}.date`] = dateStr;
      tokenMap[`receipt.${idx}.category`] = catStr;
      return {
        receipt_id: r.id,
        placeholders: {
          merchant: `{{receipt.${idx}.merchant}}`,
          date: `{{receipt.${idx}.date}}`,
          amount: `{{receipt.${idx}.amount}}`,
          category: `{{receipt.${idx}.category}}`,
        },
      };
    });

    const rangeLabel = formatRangeLabel(start_date, end_date);
    const receiptIds = matching.map((r) => r.id);
    const deterministicSummary =
      matching.length === 0
        ? `No matching confirmed receipts found for ${rangeLabel}.`
        : `Found ${matching.length} matching confirmed receipt${matching.length === 1 ? '' : 's'} totaling ${tokenMap['summary.total']} for ${rangeLabel}: ${sliced
            .slice(0, 5)
            .map(
              (r) =>
                `${r.merchant?.trim() || r.file_name} (${r.receipt_date ?? '—'}): ${formatCurrency(Number(r.converted_amount), targetCurrency)}`
            )
            .join('; ')}.`;

    return {
      ok: true,
      execution: {
        toolName: 'list_receipts',
        args: parsed.data,
        modelPayload: {
          interpreted_range: { start_date, end_date, label: rangeLabel },
          has_data: matching.length > 0,
          matching_count_placeholder: '{{list.matching_count}}',
          total_placeholder: '{{summary.total}}',
          receipts: rowHints,
          receipt_ids: receiptIds,
        },
        tokenMap,
        figures: [
          { label: 'Matching Receipts', value: String(matching.length) },
          { label: 'Matching Total', value: tokenMap['summary.total'] },
        ],
        receiptIds,
        interpretedRange: { start_date, end_date, label: rangeLabel },
        excluded: {
          awaitingReview: workspaceExcluded.awaitingReviewCount,
          conversionFailed: workspaceExcluded.conversionFailedCount,
          totalExcluded: workspaceExcluded.totalExcluded,
        },
        deterministicSummary,
        filterQuery: buildFilterQuery({
          startDate: start_date,
          endDate: end_date,
          category,
          merchant: merchantQuery,
          status: 'confirmed',
        }),
      },
    };
  }

  if (rawName === 'get_policy_violations') {
    const parsed = getPolicyViolationsArgsSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return { ok: false, error: 'Invalid arguments for get_policy_violations.' };
    }

    const receiptMap = new Map(receipts.map((r) => [r.id, r]));
    const workspaceExcluded = partitionReceipts(receipts, {
      dateRange: { key: 'all' },
      targetCurrency,
    }).excludedSummary;

    const tokenMap: Record<string, string> = {
      'policy.violation_count': String(evaluation.violations.length),
      'policy.violating_receipt_count': String(
        evaluation.violatingReceiptIds.length
      ),
      'policy.active_count': String(evaluation.activePolicies),
      'policy.unevaluated_count': String(evaluation.unevaluated.length),
      'excluded.awaiting_review': String(workspaceExcluded.awaitingReviewCount),
      'excluded.conversion_failed': String(workspaceExcluded.conversionFailedCount),
      'excluded.total': String(workspaceExcluded.totalExcluded),
    };

    const violationHints = evaluation.violations.map((v, idx) => {
      const rec = receiptMap.get(v.receipt_id);
      const merch = rec?.merchant?.trim() || rec?.file_name || v.receipt_id;
      const dateStr = rec?.receipt_date ?? '—';
      tokenMap[`policy.${idx}.merchant`] = merch;
      tokenMap[`policy.${idx}.date`] = dateStr;
      tokenMap[`policy.${idx}.policy`] = v.policy_name;
      tokenMap[`policy.${idx}.reason`] = v.reason;
      return {
        receipt_id: v.receipt_id,
        placeholders: {
          merchant: `{{policy.${idx}.merchant}}`,
          date: `{{policy.${idx}.date}}`,
          policy_name: `{{policy.${idx}.policy}}`,
          reason: `{{policy.${idx}.reason}}`,
        },
      };
    });

    const receiptIds = evaluation.violatingReceiptIds;
    const deterministicSummary =
      evaluation.totalPolicies === 0
        ? 'No expense policies are configured yet.'
        : evaluation.violations.length === 0
          ? `No policy violations found across ${evaluation.activePolicies} active policy rule${evaluation.activePolicies === 1 ? '' : 's'}.`
          : `Found ${evaluation.violations.length} policy violation${evaluation.violations.length === 1 ? '' : 's'} across ${evaluation.violatingReceiptIds.length} receipt${evaluation.violatingReceiptIds.length === 1 ? '' : 's'}: ${evaluation.violations
              .slice(0, 6)
              .map((v) => {
                const rec = receiptMap.get(v.receipt_id);
                return `${rec?.merchant?.trim() || rec?.file_name || v.receipt_id} (${v.policy_name}: ${v.reason})`;
              })
              .join('; ')}.`;

    return {
      ok: true,
      execution: {
        toolName: 'get_policy_violations',
        args: {},
        modelPayload: {
          total_policies: evaluation.totalPolicies,
          active_policies: evaluation.activePolicies,
          has_violations: evaluation.violations.length > 0,
          placeholders_summary: {
            violation_count: '{{policy.violation_count}}',
            violating_receipt_count: '{{policy.violating_receipt_count}}',
            active_count: '{{policy.active_count}}',
            unevaluated_count: '{{policy.unevaluated_count}}',
          },
          violations: violationHints,
          receipt_ids: receiptIds,
        },
        tokenMap,
        figures: [
          { label: 'Violations', value: String(evaluation.violations.length) },
          {
            label: 'Flagged Receipts',
            value: String(evaluation.violatingReceiptIds.length),
          },
          { label: 'Active Rules', value: String(evaluation.activePolicies) },
        ],
        receiptIds,
        interpretedRange: { start_date: null, end_date: null, label: 'All receipts' },
        excluded: {
          awaitingReview: workspaceExcluded.awaitingReviewCount,
          conversionFailed: workspaceExcluded.conversionFailedCount,
          totalExcluded: workspaceExcluded.totalExcluded,
        },
        deterministicSummary,
        filterQuery: buildFilterQuery({ receiptIds }),
      },
    };
  }

  if (rawName === 'compare_periods') {
    const parsed = comparePeriodsArgsSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message || 'Invalid period comparison arguments.',
      };
    }
    const { start_a, end_a, start_b, end_b } = parsed.data;
    const category = normalizeCategoryArg(parsed.data.category);
    const orderA = validateOrderedRange(start_a, end_a);
    if (!orderA.ok) return orderA;
    const orderB = validateOrderedRange(start_b, end_b);
    if (!orderB.ok) return orderB;

    const filtersA: AnalyticsFilters = {
      dateRange: { key: 'custom', from: start_a, to: end_a },
      targetCurrency,
      category,
    };
    const filtersB: AnalyticsFilters = {
      dateRange: { key: 'custom', from: start_b, to: end_b },
      targetCurrency,
      category,
    };

    const sumA = getSpendingSummary(receipts, filtersA);
    const sumB = getSpendingSummary(receipts, filtersB);
    const partA = partitionReceipts(receipts, filtersA);
    const partB = partitionReceipts(receipts, filtersB);

    const delta = Number((sumA.totalConverted - sumB.totalConverted).toFixed(2));
    const deltaSign = delta > 0 ? '+' : '';
    const deltaFormatted = `${deltaSign}${formatCurrency(delta, targetCurrency)}`;
    const deltaPercent =
      sumB.totalConverted > 0
        ? `${delta > 0 ? '+' : ''}${(((sumA.totalConverted - sumB.totalConverted) / sumB.totalConverted) * 100).toFixed(1)}%`
        : 'N/A';

    const aTotalStr = formatCurrency(sumA.totalConverted, targetCurrency);
    const bTotalStr = formatCurrency(sumB.totalConverted, targetCurrency);

    const tokenMap: Record<string, string> = {
      'compare.a_total': aTotalStr,
      'compare.a_count': String(sumA.receiptCount),
      'compare.b_total': bTotalStr,
      'compare.b_count': String(sumB.receiptCount),
      'compare.delta_amount': deltaFormatted,
      'compare.delta_percent': deltaPercent,
      'excluded.awaiting_review': String(sumA.excluded.awaitingReviewCount),
      'excluded.conversion_failed': String(sumA.excluded.conversionFailedCount),
      'excluded.total': String(sumA.excluded.totalExcluded),
    };

    const receiptIds = Array.from(
      new Set([
        ...partA.included.map((r) => r.id),
        ...partB.included.map((r) => r.id),
      ])
    );

    const rangeLabel = `${start_a} to ${end_a} vs ${start_b} to ${end_b}`;
    const deterministicSummary = `Period A (${start_a} to ${end_a}): ${aTotalStr} (${sumA.receiptCount} receipts). Period B (${start_b} to ${end_b}): ${bTotalStr} (${sumB.receiptCount} receipts). Difference: ${deltaFormatted} (${deltaPercent}).`;

    return {
      ok: true,
      execution: {
        toolName: 'compare_periods',
        args: parsed.data,
        modelPayload: {
          period_a: { start_a, end_a, has_data: sumA.receiptCount > 0 },
          period_b: { start_b, end_b, has_data: sumB.receiptCount > 0 },
          category,
          target_currency: targetCurrency,
          placeholders: {
            a_total: '{{compare.a_total}}',
            a_count: '{{compare.a_count}}',
            b_total: '{{compare.b_total}}',
            b_count: '{{compare.b_count}}',
            delta_amount: '{{compare.delta_amount}}',
            delta_percent: '{{compare.delta_percent}}',
          },
          receipt_ids: receiptIds,
        },
        tokenMap,
        figures: [
          { label: `${start_a}..${end_a}`, value: aTotalStr },
          { label: `${start_b}..${end_b}`, value: bTotalStr },
          { label: 'Change', value: `${deltaFormatted} (${deltaPercent})` },
        ],
        receiptIds,
        interpretedRange: {
          start_date: start_a < start_b ? start_a : start_b,
          end_date: end_a > end_b ? end_a : end_b,
          label: rangeLabel,
        },
        excluded: {
          awaitingReview: sumA.excluded.awaitingReviewCount,
          conversionFailed: sumA.excluded.conversionFailedCount,
          totalExcluded: sumA.excluded.totalExcluded,
        },
        deterministicSummary,
        filterQuery: buildFilterQuery({ category, receiptIds }),
      },
    };
  }

  if (rawName === 'get_split_balances') {
    const parsed = getPolicyViolationsArgsSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return { ok: false, error: 'Invalid arguments for get_split_balances.' };
    }

    const comp = ctx.splitComputation ?? {
      balances: [],
      transfers: [],
      activeSplitCount: 0,
      needsAttentionCount: 0,
      includedReceiptIds: [],
      targetCurrency,
    };

    const workspaceExcluded = partitionReceipts(receipts, {
      dateRange: { key: 'all' },
      targetCurrency,
    }).excludedSummary;

    const tokenMap: Record<string, string> = {
      'split.active_count': String(comp.activeSplitCount),
      'split.needs_attention_count': String(comp.needsAttentionCount),
      'split.transfer_count': String(comp.transfers.length),
      'excluded.awaiting_review': String(workspaceExcluded.awaitingReviewCount),
      'excluded.conversion_failed': String(workspaceExcluded.conversionFailedCount),
      'excluded.total': String(workspaceExcluded.totalExcluded),
    };

    const balanceHints = comp.balances.map((b, idx) => {
      const paidStr = formatCurrency(b.paid_total, b.currency);
      const shareStr = formatCurrency(b.share_total, b.currency);
      const netStr =
        b.net_direction === 'owed'
          ? `+${formatCurrency(b.net_balance, b.currency)} (is owed)`
          : b.net_direction === 'owes'
            ? `-${formatCurrency(Math.abs(b.net_balance), b.currency)} (owes)`
            : formatCurrency(0, b.currency);

      tokenMap[`split.balance.${idx}.name`] = b.name;
      tokenMap[`split.balance.${idx}.paid`] = paidStr;
      tokenMap[`split.balance.${idx}.share`] = shareStr;
      tokenMap[`split.balance.${idx}.net`] = netStr;

      return {
        member_label: b.name,
        placeholders: {
          name: `{{split.balance.${idx}.name}}`,
          paid: `{{split.balance.${idx}.paid}}`,
          share: `{{split.balance.${idx}.share}}`,
          net_balance: `{{split.balance.${idx}.net}}`,
        },
      };
    });

    const transferHints = comp.transfers.map((t, idx) => {
      const amtStr = formatCurrency(t.amount, t.currency);
      tokenMap[`split.transfer.${idx}.from`] = t.from_name;
      tokenMap[`split.transfer.${idx}.to`] = t.to_name;
      tokenMap[`split.transfer.${idx}.amount`] = amtStr;
      return {
        from: t.from_name,
        to: t.to_name,
        placeholders: {
          from: `{{split.transfer.${idx}.from}}`,
          to: `{{split.transfer.${idx}.to}}`,
          amount: `{{split.transfer.${idx}.amount}}`,
        },
      };
    });

    const deterministicSummary =
      comp.activeSplitCount === 0
        ? 'No confirmed split receipts exist yet.'
        : comp.transfers.length === 0
          ? `Across ${comp.activeSplitCount} split receipt${comp.activeSplitCount === 1 ? '' : 's'}, all member balances are settled.`
          : `Across ${comp.activeSplitCount} split receipt${comp.activeSplitCount === 1 ? '' : 's'}: ${comp.transfers
              .map(
                (t) =>
                  `${t.from_name} owes ${t.to_name} ${formatCurrency(t.amount, t.currency)}`
              )
              .join('; ')}.`;

    return {
      ok: true,
      execution: {
        toolName: 'get_split_balances',
        args: {},
        modelPayload: {
          target_currency: comp.targetCurrency,
          has_splits: comp.activeSplitCount > 0,
          has_transfers: comp.transfers.length > 0,
          placeholders_summary: {
            active_split_count: '{{split.active_count}}',
            needs_attention_count: '{{split.needs_attention_count}}',
            transfer_count: '{{split.transfer_count}}',
          },
          balances: balanceHints,
          transfers: transferHints,
          receipt_ids: comp.includedReceiptIds,
        },
        tokenMap,
        figures: comp.transfers.slice(0, 4).map((t) => ({
          label: `${t.from_name} → ${t.to_name}`,
          value: formatCurrency(t.amount, t.currency),
        })),
        receiptIds: comp.includedReceiptIds,
        interpretedRange: {
          start_date: null,
          end_date: null,
          label: 'All split receipts',
        },
        excluded: {
          awaitingReview: workspaceExcluded.awaitingReviewCount,
          conversionFailed: workspaceExcluded.conversionFailedCount,
          totalExcluded: workspaceExcluded.totalExcluded,
        },
        deterministicSummary,
        filterQuery: buildFilterQuery({
          receiptIds: comp.includedReceiptIds,
        }),
      },
    };
  }

  return {
    ok: false,
    error: `Unknown read-only tool "${rawName}".`,
  };
}

export function buildSourcesFromReceiptIds(
  receiptIds: string[],
  receipts: Receipt[],
  targetCurrency: string
): AssistantSource[] {
  const byId = new Map(receipts.map((r) => [r.id, r]));
  const uniqueIds = Array.from(new Set(receiptIds));
  const sources: AssistantSource[] = [];

  for (const id of uniqueIds) {
    const r = byId.get(id);
    if (!r) continue;
    sources.push({
      receipt_id: r.id,
      merchant: r.merchant ?? r.file_name,
      date: r.receipt_date,
      converted_amount:
        r.converted_amount !== null && r.converted_amount !== undefined
          ? Number(r.converted_amount)
          : r.total_amount !== null && r.total_amount !== undefined
            ? Number(r.total_amount)
            : null,
      target_currency: r.target_currency || r.original_currency || targetCurrency,
      category: r.category,
      is_demo: r.is_demo,
    });
  }

  sources.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  return sources;
}
