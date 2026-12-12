import type { Receipt } from '@/types/database';
import type { AnalyticsFilters } from '@/types';
import type { ReceiptPolicySummary } from '@/lib/policies';
import type { BalancesComputation } from '@/lib/splits';
import {
  getDateRangeLabel,
  getSpendingSummary,
  partitionReceipts,
  resolveDateRangeBounds,
  spendingByCategory,
  spendingByOriginalCurrency,
  spendingOverTime,
} from '@/lib/analytics';

const UTF8_BOM = '\uFEFF';
const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;

export function sanitizeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (FORMULA_TRIGGER_RE.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function formatCsvRow(cells: Array<string | number | null | undefined>): string {
  return cells.map(sanitizeCsvCell).join(',');
}

function formatPlainAmount(
  amount: number | null | undefined,
  decimals = 2
): string {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) {
    return '';
  }
  return Number(amount).toFixed(decimals);
}

export interface CsvExportResult {
  csv: string;
  rowCount: number;
  totalConverted: number;
  targetCurrency: string;
}

export function generateDetailedReceiptsCsv(
  receipts: Receipt[],
  filters: AnalyticsFilters,
  policyByReceiptId?: Record<string, ReceiptPolicySummary>
): CsvExportResult {
  const partitioned = partitionReceipts(receipts, filters);
  const summary = getSpendingSummary(receipts, filters);

  const sorted = [...partitioned.included].sort((a, b) => {
    const da = a.receipt_date ?? '';
    const db = b.receipt_date ?? '';
    if (da !== db) return db.localeCompare(da);
    return b.created_at.localeCompare(a.created_at);
  });

  const headers = [
    'receipt_id',
    'merchant',
    'receipt_date',
    'category',
    'original_amount',
    'original_currency',
    'tax_amount',
    'converted_amount',
    'target_currency',
    'exchange_rate',
    'rate_date',
    'status',
    'flags',
    'file_name',
    'policy_violations',
  ];

  const lines: string[] = [formatCsvRow(headers)];

  for (const r of sorted) {
    const flagsText = Array.isArray(r.validation_flags)
      ? r.validation_flags
          .map((f) => `${f.severity.toUpperCase()}: ${f.message}`)
          .join(' | ')
      : '';

    const policyNames = (policyByReceiptId?.[r.id]?.violations ?? [])
      .map((v) => v.policy_name)
      .join('; ');

    lines.push(
      formatCsvRow([
        r.id,
        r.merchant ?? '',
        r.receipt_date ?? '',
        r.category ?? 'Uncategorized',
        formatPlainAmount(r.total_amount),
        r.original_currency ?? '',
        formatPlainAmount(r.tax_amount),
        formatPlainAmount(r.converted_amount),
        r.target_currency ?? summary.targetCurrency,
        r.exchange_rate !== null && r.exchange_rate !== undefined
          ? String(r.exchange_rate)
          : '',
        r.rate_date ?? '',
        r.status,
        flagsText,
        r.file_name,
        policyNames,
      ])
    );
  }

  return {
    csv: `${UTF8_BOM}${lines.join('\r\n')}\r\n`,
    rowCount: sorted.length,
    totalConverted: summary.totalConverted,
    targetCurrency: summary.targetCurrency,
  };
}

export function generateSummaryCsv(
  receipts: Receipt[],
  filters: AnalyticsFilters
): CsvExportResult {
  const summary = getSpendingSummary(receipts, filters);
  const timeSeries = spendingOverTime(receipts, filters);
  const categories = spendingByCategory(receipts, filters);
  const currencies = spendingByOriginalCurrency(receipts, filters);
  const bounds = resolveDateRangeBounds(filters.dateRange);
  const periodLabel = getDateRangeLabel(filters.dateRange, bounds);

  const lines: string[] = [];

  lines.push(formatCsvRow(['FINCOVE Expense Summary']));
  lines.push(formatCsvRow(['Period', periodLabel]));
  lines.push(
    formatCsvRow(['Category Filter', filters.category?.trim() || 'All categories'])
  );
  lines.push(formatCsvRow(['Target Currency', summary.targetCurrency]));
  lines.push(
    formatCsvRow(['Grand Total Converted', formatPlainAmount(summary.totalConverted)])
  );
  lines.push(formatCsvRow(['Confirmed Receipts', summary.receiptCount]));
  lines.push(formatCsvRow(['Excluded Receipts', summary.excluded.totalExcluded]));
  lines.push(
    formatCsvRow([
      'Note',
      'Confirmed and converted receipts only. Exchange rates: Frankfurter (frankfurter.dev).',
    ])
  );

  lines.push('');
  lines.push(formatCsvRow(['Spending by Category']));
  lines.push(
    formatCsvRow([
      'category',
      'receipt_count',
      'converted_total',
      'percent',
      'target_currency',
    ])
  );
  for (const c of categories) {
    lines.push(
      formatCsvRow([
        c.category,
        c.count,
        formatPlainAmount(c.amount),
        `${c.percent}%`,
        summary.targetCurrency,
      ])
    );
  }

  lines.push('');
  lines.push(
    formatCsvRow([`Spending Over Time (${timeSeries.granularity})`])
  );
  lines.push(
    formatCsvRow([
      'period_label',
      'start_date',
      'end_date',
      'receipt_count',
      'converted_total',
      'target_currency',
    ])
  );
  for (const b of timeSeries.buckets) {
    lines.push(
      formatCsvRow([
        b.label,
        b.startDate,
        b.endDate,
        b.count,
        formatPlainAmount(b.amount),
        summary.targetCurrency,
      ])
    );
  }

  lines.push('');
  lines.push(formatCsvRow(['Spending by Original Currency']));
  lines.push(
    formatCsvRow([
      'original_currency',
      'receipt_count',
      'original_total',
      'converted_total',
      'target_currency',
    ])
  );
  for (const cur of currencies) {
    lines.push(
      formatCsvRow([
        cur.originalCurrency,
        cur.count,
        formatPlainAmount(cur.originalTotal),
        formatPlainAmount(cur.convertedTotal),
        cur.targetCurrency,
      ])
    );
  }

  return {
    csv: `${UTF8_BOM}${lines.join('\r\n')}\r\n`,
    rowCount: summary.receiptCount,
    totalConverted: summary.totalConverted,
    targetCurrency: summary.targetCurrency,
  };
}

export function generateBalancesCsv(
  computation: BalancesComputation
): CsvExportResult {
  const lines: string[] = [];

  lines.push(formatCsvRow(['FINCOVE Split Balances']));
  lines.push(formatCsvRow(['Target Currency', computation.targetCurrency]));
  lines.push(formatCsvRow(['Active Split Receipts', computation.activeSplitCount]));
  lines.push('');

  lines.push(formatCsvRow(['Member Balances']));
  lines.push(
    formatCsvRow([
      'member_name',
      'email',
      'paid_total',
      'share_total',
      'net_balance',
      'status',
      'currency',
    ])
  );

  for (const b of computation.balances) {
    const status =
      b.net_minor > BigInt(0)
        ? 'owed'
        : b.net_minor < BigInt(0)
          ? 'owes'
          : 'settled';
    lines.push(
      formatCsvRow([
        b.name,
        b.email ?? '',
        formatPlainAmount(b.paid_total),
        formatPlainAmount(b.share_total),
        formatPlainAmount(b.net_balance),
        status,
        b.currency,
      ])
    );
  }

  lines.push('');
  lines.push(formatCsvRow(['Who Owes Whom']));
  lines.push(
    formatCsvRow(['from_member', 'to_member', 'amount', 'currency'])
  );
  for (const t of computation.transfers) {
    lines.push(
      formatCsvRow([
        t.from_name,
        t.to_name,
        formatPlainAmount(t.amount),
        t.currency,
      ])
    );
  }

  return {
    csv: `${UTF8_BOM}${lines.join('\r\n')}\r\n`,
    rowCount: computation.activeSplitCount,
    totalConverted: 0,
    targetCurrency: computation.targetCurrency,
  };
}
