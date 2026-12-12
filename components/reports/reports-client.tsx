'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  FileSpreadsheet,
  FileText,
  Download,
  AlertTriangle,
  ArrowRight,
  ClipboardCheck,
  RefreshCw,
  Wallet,
  Receipt as ReceiptIcon,
  Calculator,
} from 'lucide-react';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { StatCard } from '@/components/ui/stat-card';
import { Badge } from '@/components/ui/badge';
import { ReceiptStatusBadge } from '@/components/ui/status-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { useToast } from '@/components/ui/toast';
import { DATE_RANGE_OPTIONS } from '@/lib/constants';
import { RECEIPT_CATEGORIES } from '@/lib/validation/schemas';
import {
  getDateRangeLabel,
  getSpendingSummary,
  partitionReceipts,
  spendingByCategory,
  spendingByOriginalCurrency,
  spendingOverTime,
} from '@/lib/analytics';
import { formatCurrency, formatShortDate } from '@/lib/format';
import type { Receipt } from '@/types/database';
import type { DateRangeKey } from '@/types';
import type { ReceiptPolicySummary } from '@/lib/policies';

export interface ReportsClientProps {
  initialReceipts: Receipt[];
  initialPolicyByReceiptId?: Record<string, ReceiptPolicySummary>;
  hasSplits?: boolean;
  initialError?: string | null;
}

type ExportKind = 'detailed-csv' | 'summary-csv' | 'balances-csv' | 'pdf';

export function ReportsClient({
  initialReceipts,
  initialPolicyByReceiptId = {},
  hasSplits = false,
  initialError = null,
}: ReportsClientProps) {
  const { toast } = useToast();
  const {
    currency,
    dateRange,
    customFrom,
    customTo,
    dateRangeFilter,
    setDateRange,
    setCustomDateRange,
  } = useWorkspace();

  const [receipts, setReceipts] = React.useState<Receipt[]>(initialReceipts);
  const [selectedCategory, setSelectedCategory] = React.useState<string>('');
  const [loadError, setLoadError] = React.useState<string | null>(initialError);
  const [downloading, setDownloading] = React.useState<ExportKind | null>(null);
  const [exportError, setExportError] = React.useState<{
    kind: ExportKind;
    message: string;
  } | null>(null);

  const reloadReceipts = React.useCallback(async () => {
    setLoadError(null);
    try {
      const response = await fetch('/api/receipts', { cache: 'no-store' });
      const payload = (await response.json().catch(() => null)) as {
        receipts?: Receipt[];
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(payload?.error || 'Failed to load receipts for reports.');
      }
      setReceipts(payload?.receipts ?? []);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Could not load report data.'
      );
    }
  }, []);

  const filters = React.useMemo(
    () => ({
      dateRange: dateRangeFilter,
      targetCurrency: currency,
      category: selectedCategory || null,
    }),
    [dateRangeFilter, currency, selectedCategory]
  );

  const partitioned = React.useMemo(
    () => partitionReceipts(receipts, filters),
    [receipts, filters]
  );
  const summary = React.useMemo(
    () => getSpendingSummary(receipts, filters),
    [receipts, filters]
  );
  const categories = React.useMemo(
    () => spendingByCategory(receipts, filters),
    [receipts, filters]
  );
  const monthlySeries = React.useMemo(
    () => spendingOverTime(receipts, filters, 'monthly'),
    [receipts, filters]
  );
  const currencies = React.useMemo(
    () => spendingByOriginalCurrency(receipts, filters),
    [receipts, filters]
  );

  const rangeLabel = getDateRangeLabel(dateRangeFilter);

  const excludedReceipts = React.useMemo(
    () => [
      ...partitioned.awaitingReview,
      ...partitioned.conversionFailed,
      ...partitioned.missingDateConfirmed,
    ],
    [
      partitioned.awaitingReview,
      partitioned.conversionFailed,
      partitioned.missingDateConfirmed,
    ]
  );

  const buildExportUrl = React.useCallback(
    (kind: ExportKind) => {
      const params = new URLSearchParams();
      params.set('range', dateRange);
      if (dateRange === 'custom') {
        if (customFrom) params.set('from', customFrom);
        if (customTo) params.set('to', customTo);
      }
      if (selectedCategory) {
        params.set('category', selectedCategory);
      }
      if (kind === 'detailed-csv') {
        params.set('type', 'detailed');
        return `/api/reports/csv?${params.toString()}`;
      }
      if (kind === 'summary-csv') {
        params.set('type', 'summary');
        return `/api/reports/csv?${params.toString()}`;
      }
      if (kind === 'balances-csv') {
        params.set('type', 'balances');
        return `/api/reports/csv?${params.toString()}`;
      }
      return `/api/reports/pdf?${params.toString()}`;
    },
    [dateRange, customFrom, customTo, selectedCategory]
  );

  const handleDownload = React.useCallback(
    async (kind: ExportKind) => {
      setDownloading(kind);
      setExportError(null);
      try {
        const url = buildExportUrl(kind);
        const response = await fetch(url, { cache: 'no-store' });
        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(payload?.error || 'Export generation failed.');
        }

        const blob = await response.blob();
        const disposition = response.headers.get('Content-Disposition') || '';
        const match = disposition.match(/filename="([^"]+)"/);
        const fallbackName =
          kind === 'pdf'
            ? 'fincove-expense-report.pdf'
            : kind === 'summary-csv'
              ? 'fincove-summary.csv'
              : kind === 'balances-csv'
                ? 'fincove-split-balances.csv'
                : 'fincove-receipts.csv';
        const filename = match?.[1] || fallbackName;

        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(objectUrl);

        toast({
          variant: 'success',
          title: 'Report exported',
          description: `Downloaded ${filename}`,
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unable to generate export.';
        setExportError({ kind, message });
        toast({
          variant: 'error',
          title: 'Export failed',
          description: message,
        });
      } finally {
        setDownloading(null);
      }
    },
    [buildExportUrl, toast]
  );

  const canExport = summary.receiptCount > 0 && downloading === null;

  const previewColumns: DataTableColumn<Receipt>[] = [
    {
      key: 'date',
      header: 'Date',
      render: (row) => (
        <span className="tabular-nums text-[var(--color-text-secondary)]">
          {formatShortDate(row.receipt_date)}
        </span>
      ),
    },
    {
      key: 'merchant',
      header: 'Merchant',
      render: (row) => (
        <span className="font-medium text-[var(--color-text-primary)]">
          {row.merchant ?? row.file_name}
        </span>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      render: (row) => (
        <span className="text-[var(--color-text-secondary)]">
          {row.category ?? 'Uncategorized'}
        </span>
      ),
    },
    {
      key: 'original',
      header: 'Original',
      align: 'right',
      render: (row) => (
        <span className="tabular-nums text-[var(--color-text-secondary)]">
          {row.total_amount !== null
            ? formatCurrency(Number(row.total_amount), row.original_currency)
            : '—'}
        </span>
      ),
    },
    {
      key: 'converted',
      header: `Converted (${currency})`,
      align: 'right',
      render: (row) => (
        <span className="tabular-nums font-semibold text-[var(--color-text-primary)]">
          {row.converted_amount !== null
            ? formatCurrency(
                Number(row.converted_amount),
                row.target_currency || currency
              )
            : '—'}
        </span>
      ),
    },
    {
      key: 'rate',
      header: 'FX Rate',
      align: 'right',
      render: (row) => (
        <span className="tabular-nums text-xs text-[var(--color-text-muted)]">
          {row.exchange_rate !== null && row.exchange_rate !== undefined
            ? Number(row.exchange_rate).toFixed(4)
            : '—'}
        </span>
      ),
    },
    {
      key: 'policy',
      header: 'Policy',
      render: (row) => {
        const count = initialPolicyByReceiptId[row.id]?.violations.length ?? 0;
        if (count === 0) {
          return (
            <span className="text-xs text-[var(--color-text-muted)]">—</span>
          );
        }
        return (
          <Badge variant="warning" className="tabular-nums">
            {count} violation{count > 1 ? 's' : ''}
          </Badge>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        description={`Export confirmed, converted expenses for ${rangeLabel.toLowerCase()} in ${currency}.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!canExport}
              isLoading={downloading === 'detailed-csv'}
              onClick={() => void handleDownload('detailed-csv')}
              leftIcon={<FileSpreadsheet className="h-4 w-4" />}
            >
              Receipts CSV
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!canExport}
              isLoading={downloading === 'summary-csv'}
              onClick={() => void handleDownload('summary-csv')}
              leftIcon={<Download className="h-4 w-4" />}
            >
              Summary CSV
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!hasSplits || downloading !== null}
              isLoading={downloading === 'balances-csv'}
              onClick={() => void handleDownload('balances-csv')}
              leftIcon={<FileSpreadsheet className="h-4 w-4" />}
              title={
                hasSplits
                  ? 'Download split member balances CSV'
                  : 'Split a confirmed receipt first'
              }
            >
              Balances CSV
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!canExport}
              isLoading={downloading === 'pdf'}
              onClick={() => void handleDownload('pdf')}
              leftIcon={<FileText className="h-4 w-4" />}
            >
              Export PDF
            </Button>
          </div>
        }
      />

      {/* Filter Controls */}
      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-[180px]">
            <label
              htmlFor="reports-date-range"
              className="block text-xs font-medium text-[var(--color-text-secondary)] mb-1.5"
            >
              Date range (receipt date)
            </label>
            <select
              id="reports-date-range"
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value as DateRangeKey)}
              className="h-10 w-full rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              {DATE_RANGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {dateRange === 'custom' && (
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label
                  htmlFor="reports-from"
                  className="block text-xs font-medium text-[var(--color-text-secondary)] mb-1.5"
                >
                  From
                </label>
                <input
                  id="reports-from"
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomDateRange(e.target.value, customTo)}
                  className="h-10 rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)]"
                />
              </div>
              <div>
                <label
                  htmlFor="reports-to"
                  className="block text-xs font-medium text-[var(--color-text-secondary)] mb-1.5"
                >
                  To
                </label>
                <input
                  id="reports-to"
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomDateRange(customFrom, e.target.value)}
                  className="h-10 rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)]"
                />
              </div>
            </div>
          )}

          <div className="min-w-[180px]">
            <label
              htmlFor="reports-category"
              className="block text-xs font-medium text-[var(--color-text-secondary)] mb-1.5"
            >
              Category filter
            </label>
            <select
              id="reports-category"
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="h-10 w-full rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            >
              <option value="">All categories</option>
              {RECEIPT_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <p className="text-xs text-[var(--color-text-muted)] ml-auto">
            Only confirmed, converted receipts are included. Exchange rates: Frankfurter (frankfurter.dev).
          </p>
        </div>

        {summary.receiptCount === 0 && !loadError && (
          <p className="mt-3 text-xs font-medium text-[var(--color-warning)]">
            Exports are disabled because no confirmed, converted receipts match these filters.
          </p>
        )}
      </Card>

      {exportError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B]"
        >
          <span>{exportError.message}</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleDownload(exportError.kind)}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Retry export
          </Button>
        </div>
      )}

      {loadError ? (
        <ErrorState
          title="Could not load report preview"
          message={loadError}
          onRetry={() => void reloadReceipts()}
        />
      ) : (
        <>
          {/* Excluded warning panel */}
          {excludedReceipts.length > 0 && (
            <Card className="border-[#FDE68A] bg-[#FFFBEB]/60">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-[var(--color-warning)]" />
                    <CardTitle className="text-sm text-[#92400E]">
                      {excludedReceipts.length} receipt
                      {excludedReceipts.length === 1 ? '' : 's'} excluded from exports
                    </CardTitle>
                  </div>
                  <Link
                    href="/review"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#92400E] underline underline-offset-2 hover:text-[#78350F]"
                  >
                    Open Review Queue
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
                <CardDescription className="text-[#92400E]/90">
                  {partitioned.awaitingReview.length} awaiting review ·{' '}
                  {partitioned.conversionFailed.length} conversion failed
                  {partitioned.missingDateConfirmed.length > 0
                    ? ` · ${partitioned.missingDateConfirmed.length} missing receipt date`
                    : ''}
                </CardDescription>
              </CardHeader>
              <CardContent className="pt-0">
                <ul className="divide-y divide-[#FDE68A]/70 rounded-[8px] border border-[#FDE68A] bg-[var(--color-surface)]">
                  {excludedReceipts.slice(0, 8).map((r) => (
                    <li
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ReceiptStatusBadge status={r.status} />
                        <span className="font-medium text-[var(--color-text-primary)] truncate max-w-[220px]">
                          {r.merchant ?? r.file_name}
                        </span>
                        {r.conversion_error && (
                          <span className="text-[var(--color-danger)] truncate max-w-[240px]">
                            ({r.conversion_error})
                          </span>
                        )}
                      </div>
                      <Link
                        href={`/receipts/${r.id}/review`}
                        className="font-medium text-[var(--color-accent)] hover:underline shrink-0"
                      >
                        Review →
                      </Link>
                    </li>
                  ))}
                </ul>
                {excludedReceipts.length > 8 && (
                  <p className="mt-2 text-xs text-[#92400E]">
                    And {excludedReceipts.length - 8} more in Review Queue.
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {summary.receiptCount === 0 ? (
            <Card>
              <EmptyState
                icon={<FileSpreadsheet className="h-5 w-5" />}
                title="Nothing to export for this filter"
                description="Confirm receipts with valid exchange conversions in the Review Queue, or widen the date or category filter."
                action={
                  <Link href="/review">
                    <Button
                      variant="primary"
                      leftIcon={<ClipboardCheck className="h-4 w-4" />}
                    >
                      Go to Review Queue
                    </Button>
                  </Link>
                }
              />
            </Card>
          ) : (
            <>
              {/* Live preview KPIs */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <StatCard
                  label="Export Grand Total"
                  value={formatCurrency(summary.totalConverted, currency)}
                  icon={<Wallet className="h-4 w-4" />}
                  sublabel={`${rangeLabel} · ${selectedCategory || 'All categories'}`}
                />
                <StatCard
                  label="Included Receipts"
                  value={summary.receiptCount}
                  icon={<ReceiptIcon className="h-4 w-4" />}
                  sublabel="Confirmed with valid conversion"
                />
                <StatCard
                  label="Average per Receipt"
                  value={formatCurrency(summary.averagePerReceipt, currency)}
                  icon={<Calculator className="h-4 w-4" />}
                  sublabel={`Across ${summary.receiptCount} receipt${
                    summary.receiptCount === 1 ? '' : 's'
                  }`}
                />
              </div>

              {/* By Category & By Month Summaries */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle>Summary by category</CardTitle>
                    <CardDescription>
                      Totals included in Summary CSV and PDF
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="pt-0">
                    <ul className="divide-y divide-[var(--color-border)] text-sm">
                      {categories.map((cat) => (
                        <li
                          key={cat.category}
                          className="flex items-center justify-between py-2.5"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-[var(--color-text-primary)]">
                              {cat.category}
                            </span>
                            <Badge variant="neutral" className="tabular-nums">
                              {cat.count}
                            </Badge>
                          </div>
                          <span className="tabular-nums font-semibold text-[var(--color-text-primary)]">
                            {formatCurrency(cat.amount, currency)} ({cat.percent}%)
                          </span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>Summary by month &amp; currency</CardTitle>
                    <CardDescription>
                      Monthly buckets and original-currency totals
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="pt-0 space-y-4">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-muted)] mb-2">
                        By month
                      </p>
                      <ul className="divide-y divide-[var(--color-border)] text-sm">
                        {monthlySeries.buckets
                          .filter((b) => b.count > 0)
                          .map((b) => (
                            <li
                              key={b.bucketKey}
                              className="flex items-center justify-between py-2"
                            >
                              <span className="text-[var(--color-text-primary)]">
                                {b.label}{' '}
                                <span className="text-xs text-[var(--color-text-muted)]">
                                  ({b.count})
                                </span>
                              </span>
                              <span className="tabular-nums font-semibold text-[var(--color-text-primary)]">
                                {formatCurrency(b.amount, currency)}
                              </span>
                            </li>
                          ))}
                      </ul>
                    </div>

                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-muted)] mb-2">
                        By original currency
                      </p>
                      <ul className="divide-y divide-[var(--color-border)] text-sm">
                        {currencies.map((cur) => (
                          <li
                            key={cur.originalCurrency}
                            className="flex items-center justify-between py-2"
                          >
                            <span className="text-[var(--color-text-primary)]">
                              {cur.originalCurrency} ({cur.count}) ·{' '}
                              <span className="tabular-nums text-[var(--color-text-secondary)]">
                                {formatCurrency(
                                  cur.originalTotal,
                                  cur.originalCurrency
                                )}
                              </span>
                            </span>
                            <span className="tabular-nums font-semibold text-[var(--color-text-primary)]">
                              {formatCurrency(cur.convertedTotal, cur.targetCurrency)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Receipts Included Table */}
              <Card className="overflow-hidden">
                <CardHeader>
                  <CardTitle>Receipts included in export</CardTitle>
                  <CardDescription>
                    Exact rows exported to Receipts CSV and PDF ({partitioned.included.length} receipts)
                  </CardDescription>
                </CardHeader>
                <DataTable
                  columns={previewColumns}
                  data={partitioned.included}
                  getRowKey={(row) => row.id}
                />
              </Card>
            </>
          )}
        </>
      )}
    </div>
  );
}
