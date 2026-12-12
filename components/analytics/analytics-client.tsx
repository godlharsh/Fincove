'use client';

import * as React from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import {
  Wallet,
  Receipt as ReceiptIcon,
  Calculator,
  Tag,
  AlertCircle,
  ArrowRight,
  ClipboardCheck,
  BarChart3,
} from 'lucide-react';
import { useWorkspace } from '@/components/layout/workspace-provider';
import { PageHeader } from '@/components/ui/page-header';
import { StatCard } from '@/components/ui/stat-card';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';

const SpendingOverTimeChart = dynamic(
  () =>
    import('@/components/dashboard/charts').then(
      (mod) => mod.SpendingOverTimeChart
    ),
  { ssr: false, loading: () => <Skeleton className="h-[340px] w-full" /> }
);

const SpendingByCategoryChart = dynamic(
  () =>
    import('@/components/dashboard/charts').then(
      (mod) => mod.SpendingByCategoryChart
    ),
  { ssr: false, loading: () => <Skeleton className="h-[340px] w-full" /> }
);

const TopMerchantsChart = dynamic(
  () =>
    import('@/components/dashboard/charts').then(
      (mod) => mod.TopMerchantsChart
    ),
  { ssr: false, loading: () => <Skeleton className="h-[320px] w-full" /> }
);
import {
  getDateRangeLabel,
  getSpendingSummary,
  partitionReceipts,
  spendingByCategory,
  spendingByMerchant,
  spendingByOriginalCurrency,
  spendingOverTime,
} from '@/lib/analytics';
import { formatCurrency } from '@/lib/format';
import type { Receipt } from '@/types/database';
import type { CurrencyBreakdown } from '@/types';

export interface AnalyticsClientProps {
  initialReceipts: Receipt[];
  initialError?: string | null;
}

export function AnalyticsClient({
  initialReceipts,
  initialError = null,
}: AnalyticsClientProps) {
  const router = useRouter();
  const { currency, dateRangeFilter } = useWorkspace();

  const [receipts, setReceipts] = React.useState<Receipt[]>(initialReceipts);
  const [isLoading, setIsLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(initialError);

  const reloadReceipts = React.useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/receipts', { cache: 'no-store' });
      const payload = (await response.json().catch(() => null)) as {
        receipts?: Receipt[];
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(payload?.error || 'Failed to load analytics data.');
      }
      setReceipts(payload?.receipts ?? []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load analytics.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  const filters = React.useMemo(
    () => ({ dateRange: dateRangeFilter, targetCurrency: currency }),
    [dateRangeFilter, currency]
  );

  const partitioned = React.useMemo(
    () => partitionReceipts(receipts, filters),
    [receipts, filters]
  );
  const demoIncludedCount = React.useMemo(
    () => partitioned.included.filter((r) => r.is_demo).length,
    [partitioned.included]
  );

  const summary = React.useMemo(
    () => getSpendingSummary(receipts, filters),
    [receipts, filters]
  );
  const timeSeries = React.useMemo(
    () => spendingOverTime(receipts, filters),
    [receipts, filters]
  );
  const categories = React.useMemo(
    () => spendingByCategory(receipts, filters),
    [receipts, filters]
  );
  const merchants = React.useMemo(
    () => spendingByMerchant(receipts, filters, 8),
    [receipts, filters]
  );
  const byCurrency = React.useMemo(
    () => spendingByOriginalCurrency(receipts, filters),
    [receipts, filters]
  );

  const rangeLabel = getDateRangeLabel(dateRangeFilter);

  const handleSelectCategory = React.useCallback(
    (category: string) => {
      const params = new URLSearchParams({ category, status: 'confirmed' });
      router.push(`/receipts?${params.toString()}`);
    },
    [router]
  );

  const handleSelectMerchant = React.useCallback(
    (merchant: string) => {
      const params = new URLSearchParams({ merchant, status: 'confirmed' });
      router.push(`/receipts?${params.toString()}`);
    },
    [router]
  );

  const currencyColumns: DataTableColumn<CurrencyBreakdown>[] = [
    {
      key: 'currency',
      header: 'Original Currency',
      render: (row) => (
        <span className="font-semibold text-[var(--color-text-primary)]">
          {row.originalCurrency}
        </span>
      ),
    },
    {
      key: 'count',
      header: 'Receipts',
      align: 'right',
      render: (row) => (
        <span className="tabular-nums text-[var(--color-text-secondary)]">
          {row.count}
        </span>
      ),
    },
    {
      key: 'originalTotal',
      header: 'Original Total',
      align: 'right',
      render: (row) => (
        <span className="tabular-nums font-medium text-[var(--color-text-primary)]">
          {formatCurrency(row.originalTotal, row.originalCurrency)}
        </span>
      ),
    },
    {
      key: 'convertedTotal',
      header: `Converted Total (${currency})`,
      align: 'right',
      render: (row) => (
        <span className="tabular-nums font-semibold text-[var(--color-text-primary)]">
          {formatCurrency(row.convertedTotal, row.targetCurrency)}
        </span>
      ),
    },
  ];

  const excludedNote = `${summary.excluded.totalExcluded} receipt${
    summary.excluded.totalExcluded === 1 ? '' : 's'
  } excluded (${summary.excluded.awaitingReviewCount} awaiting review, ${
    summary.excluded.conversionFailedCount
  } conversion failed)`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description={`Confirmed expense insights for ${rangeLabel.toLowerCase()} in ${currency} (dated by receipt date).`}
        actions={
          <Link href="/reports">
            <Button
              variant="outline"
              rightIcon={<ArrowRight className="h-4 w-4" />}
            >
              Export reports
            </Button>
          </Link>
        }
      />

      {summary.excluded.totalExcluded > 0 && !error && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-xs sm:text-sm text-[#92400E]"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-[var(--color-warning)]" />
            <span>{excludedNote}</span>
          </span>
          <Link
            href="/review"
            className="inline-flex items-center gap-1 font-semibold text-[#92400E] underline underline-offset-2 hover:text-[#78350F]"
          >
            Review Queue
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {error ? (
        <ErrorState
          title="Could not load analytics"
          message={error}
          onRetry={() => void reloadReceipts()}
        />
      ) : isLoading ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Skeleton className="h-80 lg:col-span-7" />
            <Skeleton className="h-80 lg:col-span-5" />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Skeleton className="h-72 lg:col-span-6" />
            <Skeleton className="h-72 lg:col-span-6" />
          </div>
        </div>
      ) : summary.receiptCount === 0 ? (
        <Card>
          <EmptyState
            icon={<BarChart3 className="h-5 w-5" />}
            title="No confirmed analytics data yet"
            description="Confirm receipts in the Review Queue to see analytics"
            action={
              <Link href="/review">
                <Button
                  variant="primary"
                  leftIcon={<ClipboardCheck className="h-4 w-4" />}
                >
                  Open Review Queue
                </Button>
              </Link>
            }
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Total Spend"
              value={formatCurrency(summary.totalConverted, currency)}
              icon={<Wallet className="h-4 w-4" />}
              sublabel={
                demoIncludedCount > 0
                  ? `${rangeLabel} · Includes ${demoIncludedCount} demo receipt${
                      demoIncludedCount === 1 ? '' : 's'
                    }`
                  : `${rangeLabel} · confirmed & converted`
              }
            />
            <StatCard
              label="Receipts Counted"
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
            <StatCard
              label="Top Category"
              value={summary.topCategory?.category ?? '—'}
              icon={<Tag className="h-4 w-4" />}
              sublabel={
                summary.topCategory
                  ? `${formatCurrency(summary.topCategory.amount, currency)} (${summary.topCategory.percent}%)`
                  : 'No category data'
              }
            />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <SpendingOverTimeChart
                data={timeSeries.buckets}
                currency={currency}
                granularity={timeSeries.granularity}
              />
            </div>
            <div className="lg:col-span-5">
              <SpendingByCategoryChart
                data={categories}
                currency={currency}
                onSelectCategory={handleSelectCategory}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <TopMerchantsChart
                data={merchants}
                currency={currency}
                onSelectMerchant={handleSelectMerchant}
              />
            </div>

            <Card className="lg:col-span-6 flex flex-col">
              <CardHeader>
                <CardTitle>Spending by original currency</CardTitle>
                <CardDescription>
                  Original currency totals alongside converted {currency} totals
                </CardDescription>
              </CardHeader>
              <CardContent className="px-0 pb-2 flex-1">
                <DataTable
                  columns={currencyColumns}
                  data={byCurrency}
                  getRowKey={(row) => row.originalCurrency}
                  onRowClick={(row) => {
                    const params = new URLSearchParams({
                      currency: row.originalCurrency,
                      status: 'confirmed',
                    });
                    router.push(`/receipts?${params.toString()}`);
                  }}
                />
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
